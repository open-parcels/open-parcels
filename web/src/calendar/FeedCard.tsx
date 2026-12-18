import { useMutation } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import { apiUrl } from "../api/fetcher";
import { deleteApiV1CalendarFeed, postApiV1CalendarFeed } from "../api/generated";
import { useIsAdmin } from "../auth/session";
import { ErrorNotice } from "../components/ui";
import { t } from "../i18n";
import { copyText } from "../lib/clipboard";

/**
 * The secret calendar feed (ICS) for calendar apps: a new address replaces the old one, which stops
 * working; the address is shown once. Admins only (AU-2-5).
 */
export function FeedCard(): ReactNode {
  const admin = useIsAdmin();
  const create = useMutation({ mutationFn: () => postApiV1CalendarFeed() });
  const off = useMutation({ mutationFn: () => deleteApiV1CalendarFeed() });
  const [copied, setCopied] = useState<string | null>(null);
  const addressRef = useRef<HTMLElement>(null);
  if (!admin) return null;
  const address = create.data === undefined ? null : (create.data.url ?? apiUrl(create.data.path));
  return (
    <section className="card stack" aria-labelledby="feed-title">
      <h2 id="feed-title">{t.calendar.feed.title}</h2>
      <p className="muted">{t.calendar.feed.hint}</p>
      <ErrorNotice error={create.error ?? off.error} />
      <div className="actions">
        <button
          type="button"
          className="button"
          disabled={create.isPending}
          onClick={() => {
            if (window.confirm(t.calendar.feed.replaceQuestion)) {
              off.reset();
              setCopied(null);
              create.mutate();
            }
          }}
        >
          {t.calendar.feed.create}
        </button>
        <button
          type="button"
          className="button danger"
          disabled={off.isPending}
          onClick={() => {
            create.reset();
            off.mutate();
          }}
        >
          {t.calendar.feed.off}
        </button>
      </div>
      {off.isSuccess ? <p role="status">{t.calendar.feed.offDone}</p> : null}
      {address === null ? null : (
        <div className="notice token-value" role="status">
          <p>{t.calendar.feed.onlyOnce}</p>
          {copied === null ? null : <p>{copied}</p>}
          <code className="mono" ref={addressRef}>
            {address}
          </code>
          <div className="actions">
            <button
              type="button"
              className="button"
              onClick={() => {
                void copyText(address).then((done) => {
                  if (!done && addressRef.current !== null) {
                    window.getSelection()?.selectAllChildren(addressRef.current);
                  }
                  setCopied(done ? t.calendar.feed.copied : t.calendar.feed.copyByHand);
                });
              }}
            >
              {t.calendar.feed.copy}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
