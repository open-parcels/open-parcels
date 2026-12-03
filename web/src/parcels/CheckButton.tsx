import { useMutation } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { postApiV1ParcelsIdCheck } from "../api/generated";
import { ErrorNotice } from "../components/ui";
import { t } from "../i18n";

/** Asks everything that knows about the parcel again; what is new arrives by itself. */
export function CheckButton({ parcelId }: { readonly parcelId: string }): ReactNode {
  const check = useMutation({ mutationFn: () => postApiV1ParcelsIdCheck(parcelId) });
  const words = t.parcels.check;
  const { checking = [], recent = [], waiting = [] } = check.data ?? {};
  const notices = [
    checking.length === 0 ? null : words.checking({ names: checking.join(", ") }),
    recent.length === 0 ? null : words.recent({ names: recent.join(", ") }),
    waiting.length === 0 ? null : words.waiting({ names: waiting.join(", ") }),
  ].filter((notice) => notice !== null);
  return (
    <>
      <button
        type="button"
        className="button small"
        disabled={check.isPending}
        title={words.hint}
        onClick={() => {
          check.mutate();
        }}
      >
        <RefreshCw size={14} aria-hidden="true" /> {words.button}
      </button>
      {check.isSuccess ? (
        <p className="notice" role="status">
          {notices.length === 0 ? words.nothing : notices.join(" ")}
        </p>
      ) : null}
      <ErrorNotice error={check.error} />
    </>
  );
}
