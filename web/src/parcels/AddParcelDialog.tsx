import { useNavigate } from "@tanstack/react-router";
import { useState, type SyntheticEvent, type ReactNode } from "react";
import { useAddParcel, useCarriers } from "../api/queries";
import { Dialog, ErrorNotice, Field } from "../components/ui";
import { t } from "../i18n";

export function AddParcelDialog(props: {
  readonly open: boolean;
  readonly onClose: () => void;
}): ReactNode {
  // Mounted with the shell: loads the providers' display names every page shows, early.
  useCarriers();
  const add = useAddParcel();
  const navigate = useNavigate();
  const [trackingNumber, setTrackingNumber] = useState("");
  const [label, setLabel] = useState("");

  const close = (): void => {
    add.reset();
    props.onClose();
  };

  const submit = (event: SyntheticEvent): void => {
    event.preventDefault();
    add.mutate(
      {
        // No carrier to choose: the server asks every provider that takes the number.
        tracking_number: trackingNumber.trim(),
        label: label.trim() === "" ? null : label.trim(),
      },
      {
        onSuccess: (parcel) => {
          setTrackingNumber("");
          setLabel("");
          props.onClose();
          void navigate({ to: "/parcels/$parcelId", params: { parcelId: parcel.id } });
        },
      },
    );
  };

  return (
    <Dialog title={t.parcels.track} open={props.open} onClose={close}>
      <form onSubmit={submit} className="stack">
        <Field label={t.parcels.trackingNumber}>
          {(id) => (
            <input
              id={id}
              required
              minLength={4}
              maxLength={64}
              autoFocus
              className="mono"
              value={trackingNumber}
              onChange={(e) => {
                setTrackingNumber(e.target.value);
              }}
            />
          )}
        </Field>
        <Field label={t.parcels.labelOptional}>
          {(id) => (
            <input
              id={id}
              maxLength={120}
              value={label}
              onChange={(e) => {
                setLabel(e.target.value);
              }}
            />
          )}
        </Field>
        <ErrorNotice error={add.error} />
        <div className="actions">
          <button type="button" className="button" onClick={close}>
            {t.common.cancel}
          </button>
          <button type="submit" className="button primary" disabled={add.isPending}>
            {add.isPending ? t.parcels.adding : t.parcels.trackButton}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
