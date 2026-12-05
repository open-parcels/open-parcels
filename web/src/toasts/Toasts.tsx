import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { t } from "../i18n";
import { currentToasts, dismissToast, subscribeToasts, type Toast } from "./store";

export const TOAST_MS = 8_000;

function subscribeVisibility(listener: () => void): () => void {
  document.addEventListener("visibilitychange", listener);
  return () => {
    document.removeEventListener("visibilitychange", listener);
  };
}

function ToastCard({ toast }: { readonly toast: Toast }): ReactNode {
  const [held, setHeld] = useState(false);
  const hidden = useSyncExternalStore(subscribeVisibility, () => document.hidden);
  // The time runs only while someone can see it and is not pointing at it.
  useEffect(() => {
    if (held || hidden) return undefined;
    const timer = setTimeout(() => {
      dismissToast(toast.key);
    }, TOAST_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [held, hidden, toast.key]);
  const close = (): void => {
    dismissToast(toast.key);
  };
  const body = (
    <>
      <strong>{toast.title}</strong>
      <span>{toast.text}</span>
    </>
  );
  const { kind, id } = toast.subject;
  return (
    <li
      className={toast.error === true ? "toast toast-error" : "toast"}
      onPointerEnter={() => {
        setHeld(true);
      }}
      onPointerLeave={() => {
        setHeld(false);
      }}
      onFocus={() => {
        setHeld(true);
      }}
      onBlur={() => {
        setHeld(false);
      }}
    >
      {kind === "parcel" ? (
        <Link to="/parcels/$parcelId" params={{ parcelId: id }} onClick={close}>
          {body}
        </Link>
      ) : kind === "order" ? (
        <Link to="/orders/$orderId" params={{ orderId: id }} onClick={close}>
          {body}
        </Link>
      ) : kind === "app" ? (
        <div className="toast-body">{body}</div>
      ) : kind === "connection" ? (
        <Link to="/integrations" hash="sources" onClick={close}>
          {body}
        </Link>
      ) : (
        <Link to="/admin" hash="status" onClick={close}>
          {body}
        </Link>
      )}
      <button type="button" className="icon-button" aria-label={t.shell.dismiss} onClick={close}>
        <X size={16} aria-hidden="true" />
      </button>
    </li>
  );
}

/** News that came in while the page is open, each for a few seconds. */
export function Toasts(): ReactNode {
  const toasts = useSyncExternalStore(subscribeToasts, currentToasts);
  return (
    <div className="toasts" role="log" aria-label={t.shell.toasts.label}>
      {toasts.length === 0 ? null : (
        <ul>
          {toasts.map((toast) => (
            <ToastCard key={toast.key} toast={toast} />
          ))}
        </ul>
      )}
    </div>
  );
}
