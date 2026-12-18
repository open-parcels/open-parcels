import { Time } from "../components/Time";
import { useRef, useState, type SyntheticEvent, type ReactNode } from "react";
import { useCreateToken, useEndLogin, useLogins, useRevokeToken, useTokens } from "../api/queries";
import type { ApiToken } from "../api/types";
import { useIsAdmin } from "../auth/session";
import { ErrorNotice, Field, ReadOnlyHint, Spinner } from "../components/ui";
import { t } from "../i18n";
import { copyText } from "../lib/clipboard";

type Scope = ApiToken["scopes"][number];
const SCOPES: readonly Scope[] = ["read", "write", "admin"];

function CreateToken(): ReactNode {
  const create = useCreateToken();
  const tokenRef = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [name, setName] = useState("");

  /** Over plain HTTP the token is selected for a manual copy instead; either way the user is told. */
  async function copyToken(token: string): Promise<void> {
    if (await copyText(token)) {
      setCopied(t.admin.tokens.copied);
      return;
    }
    const code = tokenRef.current;
    if (code !== null) {
      window.getSelection()?.selectAllChildren(code);
    }
    setCopied(t.admin.tokens.copyUnavailable);
  }
  const [scopes, setScopes] = useState<Scope[]>(["read"]);
  const [expires, setExpires] = useState("");

  const submit = (event: SyntheticEvent): void => {
    event.preventDefault();
    // The end of the chosen local day, sent in UTC (AU-1-22, AU-2-11); empty: it never expires.
    const expires_at = expires === "" ? null : new Date(`${expires}T23:59:59`).toISOString();
    create.mutate(
      { name: name.trim(), scopes, expires_at },
      {
        onSuccess: () => {
          setName("");
          setExpires("");
        },
      },
    );
  };

  const toggle = (scope: Scope, on: boolean): void => {
    setScopes((current) => (on ? [...current, scope] : current.filter((s) => s !== scope)));
  };

  return (
    <section className="card" aria-labelledby="new-token-title">
      <h2 id="new-token-title">{t.admin.tokens.newToken}</h2>
      <form onSubmit={submit} className="stack">
        <Field label={t.admin.tokens.name} hint={t.admin.tokens.nameHint}>
          {(id, hint) => (
            <input
              id={id}
              aria-describedby={hint}
              required
              maxLength={80}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
          )}
        </Field>
        <fieldset className="inline">
          <legend>{t.admin.tokens.scopes}</legend>
          {SCOPES.map((scope) => (
            <label key={scope} className="checkbox">
              <input
                type="checkbox"
                checked={scopes.includes(scope)}
                // Every route needs read: a token without it could list nothing (AU-2-11).
                disabled={scope === "read"}
                onChange={(e) => {
                  toggle(scope, e.target.checked);
                }}
              />
              {t.admin.tokens.scopeNames[scope]}
            </label>
          ))}
        </fieldset>
        <p className="muted">{t.admin.tokens.readAlways}</p>
        <Field label={t.admin.tokens.tokenExpires} hint={t.admin.tokens.expiresHint}>
          {(id, hint) => (
            <input
              id={id}
              type="date"
              aria-describedby={hint}
              value={expires}
              onChange={(e) => {
                setExpires(e.target.value);
              }}
            />
          )}
        </Field>
        <ErrorNotice error={create.error} />
        <div className="actions">
          <button
            type="submit"
            className="button primary"
            disabled={create.isPending || scopes.length === 0}
          >
            {t.admin.tokens.create}
          </button>
        </div>
      </form>
      {create.data === undefined ? null : (
        <div className="notice token-value" role="status">
          <p>
            {t.admin.tokens.copyNow} <strong>{t.admin.tokens.onlyOnce}</strong>
            {t.admin.tokens.copyNowEnd}
          </p>
          {copied === null ? null : <p>{copied}</p>}
          <code className="mono" ref={tokenRef}>
            {create.data.token}
          </code>
          <div className="actions">
            <button
              type="button"
              className="button"
              onClick={() => {
                void copyToken(create.data.token);
              }}
            >
              {t.admin.tokens.copy}
            </button>
            <button
              type="button"
              className="button"
              onClick={() => {
                create.reset();
                setCopied(null);
              }}
            >
              {t.admin.tokens.done}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** API tokens are the admin's: readers see only a hint, and nothing is fetched. */
export function TokensPage(): ReactNode {
  const admin = useIsAdmin();
  return (
    <section id="tokens" aria-labelledby="tokens-title" className="stack">
      <div className="page-header">
        <h2 id="tokens-title">{t.admin.tokens.title}</h2>
      </div>
      {admin ? (
        <>
          <TokenList />
          <LoginList />
        </>
      ) : (
        <ReadOnlyHint>{t.admin.tokens.adminOnly}</ReadOnlyHint>
      )}
    </section>
  );
}

function TokenList(): ReactNode {
  const tokens = useTokens();
  const revoke = useRevokeToken();

  return (
    <>
      <CreateToken />
      <ErrorNotice error={tokens.error ?? revoke.error} />
      {tokens.data === undefined ? (
        <Spinner />
      ) : (
        <div className="table-scroll card">
          <table>
            <caption className="visually-hidden">{t.admin.tokens.title}</caption>
            <thead>
              <tr>
                <th scope="col">{t.admin.tokens.name}</th>
                <th scope="col">{t.admin.tokens.scopes}</th>
                <th scope="col">{t.admin.tokens.created}</th>
                <th scope="col">{t.admin.tokens.lastUsed}</th>
                <th scope="col">{t.admin.tokens.tokenExpires}</th>
                <th scope="col">
                  <span className="visually-hidden">{t.admin.tokens.actions}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tokens.data.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted empty">
                    {t.admin.tokens.none}
                  </td>
                </tr>
              ) : null}
              {tokens.data.map((token) => (
                <tr key={token.id}>
                  <td>{token.name}</td>
                  <td>
                    {token.scopes.map((scope) => t.admin.tokens.scopeNames[scope]).join(", ")}
                  </td>
                  <td>
                    <Time at={token.created_at} />
                  </td>
                  <td>
                    <Time at={token.last_used_at} />
                  </td>
                  <td>
                    {token.expires_at === null ? (
                      t.admin.tokens.neverExpires
                    ) : (
                      <Time at={token.expires_at} />
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="button danger"
                      onClick={() => {
                        if (window.confirm(t.admin.tokens.revokeConfirm({ name: token.name }))) {
                          revoke.mutate(token.id);
                        }
                      }}
                    >
                      {t.admin.tokens.revoke}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** Token logins of clients without cookies (another web UI, the Android app): ended by hand here. */
function LoginList(): ReactNode {
  const logins = useLogins();
  const end = useEndLogin();
  return (
    <section className="card" aria-labelledby="logins-title">
      <h2 id="logins-title">{t.admin.tokens.logins}</h2>
      <p className="muted">{t.admin.tokens.loginsHint}</p>
      <ErrorNotice error={logins.error ?? end.error} />
      {logins.data === undefined ? (
        <Spinner />
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">{t.admin.tokens.name}</th>
                <th scope="col">{t.admin.tokens.role}</th>
                <th scope="col">{t.admin.tokens.created}</th>
                <th scope="col">{t.admin.tokens.lastUsed}</th>
                <th scope="col">{t.admin.tokens.expires}</th>
                <th scope="col">
                  <span className="visually-hidden">{t.admin.tokens.actions}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {logins.data.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted empty">
                    {t.admin.tokens.noLogins}
                  </td>
                </tr>
              ) : null}
              {logins.data.map((login) => (
                <tr key={login.id}>
                  <td>{login.name}</td>
                  <td>{t.admin.tokens.roleNames[login.role]}</td>
                  <td>
                    <Time at={login.created_at} />
                  </td>
                  <td>
                    <Time at={login.last_used_at} />
                  </td>
                  <td>
                    <Time at={login.expires_at} />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="button danger"
                      onClick={() => {
                        if (window.confirm(t.admin.tokens.endConfirm({ name: login.name }))) {
                          end.mutate(login.id);
                        }
                      }}
                    >
                      {t.admin.tokens.end}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
