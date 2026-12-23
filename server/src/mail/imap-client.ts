import { ImapFlow, type ImapFlowOptions } from "imapflow";
import type {
  FetchedMessage,
  MailboxClient,
  MailboxClientFactory,
  MailConfig,
  MailSecret,
} from "./types.js";

/** How long one IDLE runs before it is restarted, so the connection never goes quiet for long. */
const IDLE_RESTART_MS = 4 * 60 * 1000;
/** How much of one mail is fetched; a mail is rarely bigger than this without its attachments. */
const MAX_MAIL_BYTES = 2 * 1024 * 1024;

/** The connection options for a mailbox. */
export function imapOptions(config: MailConfig, secret: MailSecret): ImapFlowOptions {
  return {
    host: config.host,
    port: config.port,
    secure: config.secure,
    // Not secure from the start: the connection must upgrade with STARTTLS (or fail), so the
    // password never crosses the network in clear text, unless the user allowed exactly that.
    ...(config.secure || config.allowPlaintext ? {} : { doSTARTTLS: true }),
    auth: { user: secret.username, pass: secret.password },
    // imapflow's own logging would print server responses, which can contain personal data.
    logger: false,
    // Restart IDLE every few minutes: a silent IDLE is dropped by routers and NAT after about a
    // quarter of an hour (Gmail inboxes dropped every ~14 minutes, 2026-12).
    maxIdleTime: IDLE_RESTART_MS,
  };
}

/** The real IMAP connection. Folders are opened read-only, so nothing is ever marked as read. */
export const imapClientFactory: MailboxClientFactory = (config, secret) => {
  const client = new ImapFlow(imapOptions(config, secret));
  async function* toMessages(range: string): AsyncIterable<FetchedMessage> {
    // Only the start of a big mail: the text parts come before the attachments.
    const query = { uid: true, source: { maxLength: MAX_MAIL_BYTES }, internalDate: true };
    for await (const message of client.fetch(range, query, { uid: true })) {
      if (message.source !== undefined) {
        const received = message.internalDate;
        yield {
          uid: message.uid,
          source: message.source,
          receivedAt: received instanceof Date ? received : null,
        };
      }
    }
  }
  const wrapper: MailboxClient = {
    connect: () => client.connect(),
    async open(folder) {
      const mailbox = await client.mailboxOpen(folder, { readOnly: true });
      return { uidValidity: String(mailbox.uidValidity), uidNext: mailbox.uidNext };
    },
    async searchSince(since, senders = []) {
      const from = senders.map((domain) => ({ from: domain }));
      const [only] = from;
      const query =
        only === undefined ? { since } : { since, ...(from.length === 1 ? only : { or: from }) };
      const result = await client.search(query, { uid: true });
      return Array.isArray(result) ? result : [];
    },
    fetchAfter: (afterUid) => toMessages(`${afterUid + 1}:*`),
    fetchUids: (uids) => toMessages(uids.join(",")),
    onNewMail(listener) {
      client.on("exists", listener);
    },
    onClose(listener) {
      client.on("close", () => {
        listener(undefined);
      });
      client.on("error", (error: unknown) => {
        listener(error instanceof Error ? error : new Error("IMAP connection failed."));
      });
    },
    close: async () => {
      await client.logout();
    },
  };
  return wrapper;
};
