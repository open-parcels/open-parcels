import { useLocation } from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { t } from "../i18n";
import { SectionLink } from "./SectionLink";
import { focusSection, setCurrentSection, useCurrentSection, type SectionGroup } from "./sections";

/** Content keeps loading above the section scrolled to for about this long. */
const SETTLE_MS = 2_000;

/**
 * The scrollspy's band: a section is in view while it crosses the top part of the screen, below
 * the sticky section nav.
 */
const SPY_MARGIN = "-72px 0px -65% 0px";

/** Keeps the section the address's hash names (`/admin#status`) in view while the page loads. */
function useHashSection(page: RefObject<HTMLDivElement | null>): void {
  const hash = useLocation({ select: (location) => location.hash });
  useEffect(() => {
    const section = hash === "" ? null : document.getElementById(hash);
    if (section === null || page.current === null) return undefined;
    focusSection(hash);
    // Stays with the section while the ones above it grow, until the user scrolls.
    const observer = new ResizeObserver(() => {
      section.scrollIntoView({ block: "start" });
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
  }, [hash, page]);
}

/** Tells the header and the section nav which section is in view. */
function useScrollspy(group: SectionGroup, end: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const ids = group.sections.map((section) => section.id);
    const crossing = new Set<string>();
    const spy = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) crossing.add(entry.target.id);
          else crossing.delete(entry.target.id);
        }
        const first = ids.find((id) => crossing.has(id));
        if (first !== undefined) setCurrentSection(first);
      },
      { rootMargin: SPY_MARGIN },
    );
    // The last section may be too short to reach the band: the page's end shows it instead.
    const bottom = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && window.scrollY > 0) {
        setCurrentSection(ids[ids.length - 1] ?? null);
      }
    });
    for (const id of ids) {
      const section = document.getElementById(id);
      if (section !== null) spy.observe(section);
    }
    if (end.current !== null) bottom.observe(end.current);
    setCurrentSection(ids[0] ?? null);
    return () => {
      spy.disconnect();
      bottom.disconnect();
      setCurrentSection(null);
    };
  }, [group, end]);
}

/**
 * Several sections on one page, each with an `id` and an `<id>-title` heading, under a sticky nav
 * of the sections that marks the one in view. The header's split control leads here too.
 */
export function SectionsPage(props: {
  readonly group: SectionGroup;
  readonly children: ReactNode;
}): ReactNode {
  const page = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const current = useCurrentSection();
  useHashSection(page);
  useScrollspy(props.group, end);

  return (
    <div className="sections-page" ref={page}>
      <h1 className="visually-hidden">{props.group.label}</h1>
      <nav className="section-nav" aria-label={t.shell.onThisPage}>
        <ul>
          {props.group.sections.map((section) => (
            <li key={section.id}>
              <SectionLink
                group={props.group}
                section={section.id}
                current={current === section.id}
                className="section-nav-item"
              >
                <section.icon size={15} aria-hidden="true" />
                <span>{section.label}</span>
              </SectionLink>
            </li>
          ))}
        </ul>
      </nav>
      {props.children}
      <div ref={end} className="sections-end" aria-hidden="true" />
    </div>
  );
}
