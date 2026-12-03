import type { ReactNode } from "react";
import { useInboxForm, useUpdateConnection } from "../api/queries";
import type { Connection } from "../api/types";
import { ErrorNotice } from "../components/ui";
import { t } from "../i18n";

function mutedProviders(config: unknown): readonly string[] {
  const muted =
    typeof config === "object" && config !== null && "mutedProviders" in config
      ? config.mutedProviders
      : undefined;
  return Array.isArray(muted) ? muted.filter((id) => typeof id === "string") : [];
}

/**
 * The providers an inbox hands emails to, with their sender domains and a switch each. Emails of a
 * provider that is switched off are read by the shared email rules.
 */
export function InboxReaders(props: {
  readonly connection: Connection;
  readonly admin: boolean;
}): ReactNode {
  const { connection } = props;
  const readers = useInboxForm().data?.readers ?? [];
  const update = useUpdateConnection();
  if (readers.length === 0) return null;
  const muted = mutedProviders(connection.config);
  const on = readers.filter((reader) => !muted.includes(reader.id)).length;
  return (
    <details className="inbox-readers">
      <summary>{t.connections.readers({ on, all: readers.length })}</summary>
      <p className="muted">{t.connections.readersHint}</p>
      <ul className="plain-list">
        {readers.map((reader) => (
          <li key={reader.id}>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={!muted.includes(reader.id)}
                disabled={!props.admin || update.isPending}
                onChange={(event) => {
                  const others = muted.filter((id) => id !== reader.id);
                  const config = {
                    ...(connection.config as Readonly<Record<string, unknown>>),
                    mutedProviders: event.target.checked ? others : [...others, reader.id],
                  };
                  update.mutate({ id: connection.id, body: { config } });
                }}
              />
              {reader.name}
              <small className="hint">
                {" "}
                — {reader.domains.map((domain) => domain.replace(/^\./, "")).join(", ")}
              </small>
            </label>
          </li>
        ))}
      </ul>
      <ErrorNotice error={update.error} />
    </details>
  );
}
