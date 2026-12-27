import { sql, type Kysely } from "kysely";

/**
 * Inboxes still called what older versions named them by default ("Mailbox", "Mailbox <host>") get
 * the current wording, once, instead of at every connect (AU-1-100). The account name is in the
 * encrypted sign-in, which a migration cannot read, so the name says the server alone. Any other
 * label is the owner's and stays.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`update connections
    set label = 'Inbox (' || json_extract(config, '$.host') || ')'
    where kind = 'mail'
      and json_valid(config)
      and json_extract(config, '$.host') is not null
      and (label = 'Mailbox' or label = 'Mailbox ' || json_extract(config, '$.host'))`.execute(db);
}
