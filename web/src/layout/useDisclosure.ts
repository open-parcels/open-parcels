import { useEffect, useRef, useState, type RefObject } from "react";

/** A button that opens a list: it closes with Escape, and when the focus or a click goes elsewhere. */
export function useDisclosure<T extends HTMLElement>(): {
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  /** The element holding the button and the list. */
  readonly root: RefObject<T | null>;
  readonly button: RefObject<HTMLButtonElement | null>;
} {
  const [open, setOpen] = useState(false);
  const root = useRef<T>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: Event): void => {
      if (root.current?.contains(event.target as Node) !== true) setOpen(false);
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return { open, setOpen, root, button };
}
