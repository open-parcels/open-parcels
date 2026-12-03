import { useLocation } from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";

/** Content keeps loading above the section scrolled to for about this long. */
const SETTLE_MS = 2_000;

/**
 * Several sections on one page, each with an `id`. A `NavMenu` entry leads to one of them by the
 * address's hash (`/admin#status`).
 */
export function SectionsPage(props: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  const page = useRef<HTMLDivElement>(null);
  const hash = useLocation({ select: (location) => location.hash });

  useEffect(() => {
    const section = hash === "" ? null : document.getElementById(hash);
    if (section === null || page.current === null) return undefined;
    section.scrollIntoView();
    // Stays with the section while the ones above it grow, until the user scrolls.
    const observer = new ResizeObserver(() => {
      section.scrollIntoView();
    });
    observer.observe(page.current);
    const stop = (): void => {
      observer.disconnect();
    };
    const timer = setTimeout(stop, SETTLE_MS);
    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const input of inputs) window.addEventListener(input, stop, { passive: true });
    return () => {
      stop();
      clearTimeout(timer);
      for (const input of inputs) window.removeEventListener(input, stop);
    };
  }, [hash]);

  return (
    <div className="sections-page" ref={page}>
      <h1 className="visually-hidden">{props.title}</h1>
      {props.children}
    </div>
  );
}
