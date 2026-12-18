import { useState, type ReactNode, type SyntheticEvent } from "react";
import { ErrorNotice, Spinner } from "../components/ui";
import { t } from "../i18n";
import { safeHref } from "../lib/links";
import {
  changedFields,
  listText,
  textList,
  useResetTailscale,
  useSaveTailscale,
  useTailscale,
  useTailscaleSignIn,
  useTailscaleSignOut,
  type TailscaleSettings,
  type TailscaleView,
} from "./tailscale";

type Status = NonNullable<TailscaleView["status"]>;
type Update = <K extends keyof TailscaleSettings>(key: K, value: TailscaleSettings[K]) => void;

/** Protocol names, the same in every language. */
const PROTOCOLS = [
  "https",
  "http",
  "tcp",
] as const satisfies readonly TailscaleSettings["serve_protocol"][];

const tx = (): typeof t.settings.tailscale => t.settings.tailscale;

function stateText(state: string): string {
  const texts: Readonly<Record<string, string>> = {
    Running: tx().stateRunning,
    Stopped: tx().stateStopped,
    NeedsLogin: tx().stateNeedsLogin,
    NoState: tx().stateStarting,
    Starting: tx().stateStarting,
    NeedsMachineAuth: tx().stateNeedsMachineAuth,
  };
  return texts[state] ?? state;
}

const PUBLISHED_TEXT = {
  off: () => tx().publishedOff,
  tailnet: () => tx().publishedTailnet,
  public: () => tx().publishedPublic,
} as const;

/** The address visitors use: only for HTTPS on 443 is it a plain link. */
function publicAddress(view: TailscaleView, status: Status): string | null {
  const { settings } = view;
  if (status.dns_name === null || view.published === "off" || view.published === null) return null;
  if (settings.serve_protocol !== "https" || settings.serve_protocol_port !== 443) return null;
  return safeHref(`https://${status.dns_name}${settings.serve_path}`, ["https:"]);
}

function StatusBlock({ view }: { readonly view: TailscaleView }): ReactNode {
  const { status } = view;
  if (status === null) {
    return view.error === null ? null : (
      <p role="alert" className="notice notice-error">
        {tx().unreachable({ error: view.error })}
      </p>
    );
  }
  const link = publicAddress(view, status);
  const running = status.backend_state === "Running";
  return (
    <dl className="tailscale-status">
      <dt>{tx().status}</dt>
      <dd>
        <span className={`badge ${running ? "check-ok" : "check-unavailable"}`}>
          {stateText(status.backend_state)}
        </span>
      </dd>
      {status.tailnet === null ? null : (
        <>
          <dt>{tx().tailnet}</dt>
          <dd>{status.tailnet}</dd>
        </>
      )}
      {status.dns_name === null ? null : (
        <>
          <dt>{tx().name}</dt>
          <dd>
            <code>{status.dns_name}</code>
          </dd>
        </>
      )}
      {status.ips.length === 0 ? null : (
        <>
          <dt>{tx().addresses}</dt>
          <dd>
            <code>{status.ips.join(", ")}</code>
          </dd>
        </>
      )}
      {link === null || !running ? null : (
        <>
          <dt>{tx().address}</dt>
          <dd>
            <a href={link} target="_blank" rel="noreferrer noopener">
              {link}
            </a>
          </dd>
        </>
      )}
      {view.published === null ? null : (
        <>
          <dt>{tx().published}</dt>
          <dd>{PUBLISHED_TEXT[view.published]()}</dd>
        </>
      )}
      {status.health.length === 0 ? null : (
        <>
          <dt>{tx().health}</dt>
          <dd>
            <ul className="plain-list">
              {status.health.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </dd>
        </>
      )}
    </dl>
  );
}

function SignInBlock({ view }: { readonly view: TailscaleView }): ReactNode {
  const signIn = useTailscaleSignIn();
  const signOut = useTailscaleSignOut();
  const [key, setKey] = useState("");
  const status = view.status;
  if (status === null) return null;
  const signedOut = status.backend_state === "NeedsLogin" || status.backend_state === "NoState";
  if (!signedOut) {
    return (
      <div className="actions">
        <button
          type="button"
          className="button danger"
          disabled={signOut.isPending}
          onClick={() => {
            if (window.confirm(tx().signOutConfirm)) signOut.mutate(undefined);
          }}
        >
          {tx().signOut}
        </button>
        <ErrorNotice error={signOut.error} />
      </div>
    );
  }
  const link = safeHref(signIn.data?.login_url ?? status.auth_url, ["https:"]);
  const submit = (event: SyntheticEvent): void => {
    event.preventDefault();
    const trimmed = key.trim();
    signIn.mutate(trimmed === "" ? null : trimmed, {
      onSuccess: () => {
        setKey("");
      },
    });
  };
  return (
    <form className="stack" onSubmit={submit}>
      <h3>{tx().signInTitle}</h3>
      <label className="field">
        <span>{tx().authKey}</span>
        <input
          type="password"
          value={key}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setKey(e.target.value);
          }}
        />
        <small className="hint">{tx().authKeyHelp}</small>
      </label>
      {view.auth_key_in_env ? <p className="muted">{tx().authKeyInEnv}</p> : null}
      <div className="actions">
        <button type="submit" className="button primary" disabled={signIn.isPending}>
          {key.trim() === "" ? tx().getLink : tx().signInWithKey}
        </button>
      </div>
      {link === null ? null : (
        <p role="status">
          <a href={link} target="_blank" rel="noreferrer noopener">
            {tx().openLink}
          </a>{" "}
          {view.login_pending ? <span className="muted">{tx().loginPending}</span> : null}
        </p>
      )}
      <ErrorNotice error={signIn.error} />
    </form>
  );
}

function Check(props: {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly hint?: string;
}): ReactNode {
  return (
    <div className="field">
      <label className="checkbox">
        <input
          type="checkbox"
          checked={props.checked}
          onChange={(e) => {
            props.onChange(e.target.checked);
          }}
        />{" "}
        {props.label}
      </label>
      {props.hint === undefined ? null : <small className="hint">{props.hint}</small>}
    </div>
  );
}

function TextInput(props: {
  readonly label: string;
  readonly value: string | number;
  readonly onChange: (value: string) => void;
  readonly type?: "text" | "number";
}): ReactNode {
  return (
    <label className="field">
      <span>{props.label}</span>
      <input
        type={props.type ?? "text"}
        value={props.value}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          props.onChange(e.target.value);
        }}
      />
    </label>
  );
}

function ListInput(props: {
  readonly label: string;
  readonly hint: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}): ReactNode {
  return (
    <label className="field">
      <span>{props.label}</span>
      <textarea
        rows={3}
        value={props.value}
        spellCheck={false}
        onChange={(e) => {
          props.onChange(e.target.value);
        }}
      />
      <small className="hint">{props.hint}</small>
    </label>
  );
}

function PublishFields(props: {
  readonly form: TailscaleSettings;
  readonly set: Update;
  readonly funnelAllowed: boolean;
}): ReactNode {
  const { form, set } = props;
  return (
    <>
      <label className="field">
        <span>{tx().publish}</span>
        <select
          value={form.publish}
          onChange={(e) => {
            set("publish", e.target.value as TailscaleSettings["publish"]);
          }}
        >
          <option value="off">{tx().publishOff}</option>
          <option value="tailnet">{tx().publishTailnet}</option>
          <option value="public">{tx().publishPublic}</option>
        </select>
      </label>
      {form.publish === "public" ? (
        <p role="alert" className="notice notice-warning">
          {tx().publicWarning}
          {props.funnelAllowed ? null : ` ${tx().funnelNotAllowed}`}
        </p>
      ) : null}
      <Check
        label={tx().serveHttp}
        checked={form.serve_http}
        onChange={(checked) => {
          set("serve_http", checked);
        }}
      />
    </>
  );
}

function NetworkFields(props: {
  readonly form: TailscaleSettings;
  readonly set: Update;
  readonly status: Status | null;
  readonly routes: string;
  readonly onRoutes: (text: string) => void;
}): ReactNode {
  const { form, set } = props;
  const offers = props.status?.exit_nodes ?? [];
  const known = form.exit_node === "" || offers.some((node) => node.ip === form.exit_node);
  return (
    <>
      <Check
        label={tx().ssh}
        hint={tx().sshHelp}
        checked={form.ssh}
        onChange={(checked) => {
          set("ssh", checked);
        }}
      />
      <Check
        label={tx().advertiseExitNode}
        checked={form.advertise_exit_node}
        onChange={(checked) => {
          set("advertise_exit_node", checked);
        }}
      />
      <ListInput
        label={tx().advertiseRoutes}
        hint={tx().advertiseRoutesHelp}
        value={props.routes}
        onChange={props.onRoutes}
      />
      <p className="muted">{tx().userspaceHint}</p>
      <Check
        label={tx().acceptRoutes}
        checked={form.accept_routes}
        onChange={(checked) => {
          set("accept_routes", checked);
        }}
      />
      <label className="field">
        <span>{tx().exitNode}</span>
        <select
          value={form.exit_node}
          onChange={(e) => {
            set("exit_node", e.target.value);
          }}
        >
          <option value="">{tx().exitNodeNone}</option>
          {known ? null : <option value={form.exit_node}>{form.exit_node}</option>}
          {offers.map((node) => (
            <option key={node.ip} value={node.ip}>
              {node.online ? node.name : tx().exitNodeOffline({ name: node.name })}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

interface ArgsText {
  readonly extra: string;
  readonly daemon: string;
}

function AdvancedFields(props: {
  readonly form: TailscaleSettings;
  readonly set: Update;
  readonly args: ArgsText;
  readonly onArgs: (args: ArgsText) => void;
}): ReactNode {
  const { form, set, args } = props;
  const port = (value: string): number => Number.parseInt(value, 10) || 0;
  return (
    <details>
      <summary>{tx().advanced}</summary>
      <div className="stack">
        <TextInput
          label={tx().servePort}
          type="number"
          value={form.serve_port}
          onChange={(value) => {
            set("serve_port", port(value));
          }}
        />
        <label className="field">
          <span>{tx().serveProtocol}</span>
          <select
            value={form.serve_protocol}
            onChange={(e) => {
              set("serve_protocol", e.target.value as TailscaleSettings["serve_protocol"]);
            }}
          >
            {PROTOCOLS.map((protocol) => (
              <option key={protocol} value={protocol}>
                {protocol}
              </option>
            ))}
          </select>
        </label>
        <TextInput
          label={tx().serveProtocolPort}
          type="number"
          value={form.serve_protocol_port}
          onChange={(value) => {
            set("serve_protocol_port", port(value));
          }}
        />
        <TextInput
          label={tx().servePath}
          value={form.serve_path}
          onChange={(value) => {
            set("serve_path", value);
          }}
        />
        <ListInput
          label={tx().extraArgs}
          hint={tx().extraArgsHelp}
          value={args.extra}
          onChange={(extra) => {
            props.onArgs({ ...args, extra });
          }}
        />
        <ListInput
          label={tx().tailscaledArgs}
          hint={tx().tailscaledArgsHelp}
          value={args.daemon}
          onChange={(daemon) => {
            props.onArgs({ ...args, daemon });
          }}
        />
      </div>
    </details>
  );
}

function SettingsForm({ view }: { readonly view: TailscaleView }): ReactNode {
  const save = useSaveTailscale();
  const reset = useResetTailscale();
  const [form, setForm] = useState<TailscaleSettings>(view.settings);
  const [routes, setRoutes] = useState(listText(view.settings.advertise_routes));
  const [args, setArgs] = useState<ArgsText>({
    extra: listText(view.settings.extra_args),
    daemon: listText(view.settings.tailscaled_args),
  });
  const set: Update = (key, value) => {
    setForm((previous) => ({ ...previous, [key]: value }));
  };
  const wanted: TailscaleSettings = {
    ...form,
    hostname: form.hostname.trim().toLowerCase(),
    advertise_routes: textList(routes, true),
    extra_args: textList(args.extra),
    tailscaled_args: textList(args.daemon),
  };
  const change = changedFields(view.settings, wanted);
  const busy = save.isPending || reset.isPending;
  const submit = (event: SyntheticEvent): void => {
    event.preventDefault();
    save.mutate(change);
  };
  return (
    <form className="stack" onSubmit={submit}>
      <Check
        label={tx().enabled}
        hint={tx().enabledHelp}
        checked={form.enabled}
        onChange={(checked) => {
          set("enabled", checked);
        }}
      />
      <TextInput
        label={tx().hostname}
        value={form.hostname}
        onChange={(value) => {
          set("hostname", value);
        }}
      />
      <PublishFields form={form} set={set} funnelAllowed={view.status?.funnel_allowed ?? false} />
      <p className="muted">{tx().tailnetNote}</p>
      <NetworkFields
        form={form}
        set={set}
        status={view.status}
        routes={routes}
        onRoutes={setRoutes}
      />
      <AdvancedFields form={form} set={set} args={args} onArgs={setArgs} />
      {view.overridden.length === 0 ? null : (
        <p className="muted">{tx().overridden({ fields: view.overridden.join(", ") })}</p>
      )}
      <div className="actions">
        <button
          type="submit"
          className="button primary"
          disabled={busy || Object.keys(change).length === 0}
        >
          {save.isPending ? tx().saving : tx().save}
        </button>
        {view.overridden.length === 0 ? null : (
          <button
            type="button"
            className="button"
            title={tx().resetHelp}
            disabled={busy}
            onClick={() => {
              reset.mutate(undefined);
            }}
          >
            {tx().reset}
          </button>
        )}
      </div>
      <ErrorNotice error={save.error ?? reset.error} />
    </form>
  );
}

/** The container's built-in Tailscale, changed live; admin only. */
export function TailscaleCard(): ReactNode {
  const query = useTailscale();
  const view = query.data;
  return (
    <section className="card stack" aria-labelledby="settings-tailscale">
      <h2 id="settings-tailscale">{tx().title}</h2>
      <p className="muted">{tx().intro}</p>
      <ErrorNotice error={query.error} />
      {view === undefined ? (
        query.isPending ? (
          <Spinner />
        ) : null
      ) : !view.available ? (
        <p className="notice">{view.state_dir_set ? tx().notInstalled : tx().notSetUp}</p>
      ) : (
        <>
          <StatusBlock view={view} />
          <SignInBlock view={view} />
          {/* Rebuilt when what applies changes (a save, a reset, another admin). */}
          <SettingsForm key={JSON.stringify(view.settings)} view={view} />
        </>
      )}
    </section>
  );
}
