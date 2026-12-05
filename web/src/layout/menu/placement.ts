import { useEffectEvent, useLayoutEffect, type RefObject } from "react";

/** The menu keeps this far from the screen's edges, and this far from its anchor. */
const MARGIN = 8;
const GAP = 4;

interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Placement {
  readonly left: number;
  readonly top: number;
  readonly maxHeight: number;
}

/**
 * Below the anchor with their left edges aligned; flipped to end at the anchor's right edge when
 * it would run off the screen, and opened upwards when below has too little room and above has
 * more. Taller than the room, it scrolls.
 */
export function placeMenu(anchor: Box, menu: Size, view: Size): Placement {
  let left = anchor.left;
  if (left + menu.width > view.width - MARGIN) left = anchor.right - menu.width;
  left = Math.max(MARGIN, Math.min(left, view.width - MARGIN - menu.width));
  const below = view.height - MARGIN - (anchor.bottom + GAP);
  const above = anchor.top - GAP - MARGIN;
  if (menu.height <= below || below >= above) {
    return { left, top: anchor.bottom + GAP, maxHeight: below };
  }
  return { left, top: Math.max(MARGIN, anchor.top - GAP - menu.height), maxHeight: above };
}

/**
 * Beside the anchor, for a theme whose nav is a vertical rail: right of it with the tops aligned,
 * flipped to its left when it would run off the screen, and moved up as far as needed to fit.
 * Taller than the screen, it scrolls.
 */
export function placeMenuBeside(anchor: Box, menu: Size, view: Size): Placement {
  let left = anchor.right + GAP;
  if (left + menu.width > view.width - MARGIN) left = anchor.left - GAP - menu.width;
  left = Math.max(MARGIN, Math.min(left, view.width - MARGIN - menu.width));
  const top = Math.max(MARGIN, Math.min(anchor.top, view.height - MARGIN - menu.height));
  return { left, top, maxHeight: view.height - MARGIN - top };
}

/**
 * Where a theme wants its menus: `side` when it sets the CSS custom property
 * `--menu-placement: side` on the nav (or any ancestor of the anchor), else below.
 */
export function menuPlacement(anchor: HTMLElement): "below" | "side" {
  const value = getComputedStyle(anchor).getPropertyValue("--menu-placement").trim();
  return value === "side" ? "side" : "below";
}

/** Scrolled out of sight, or not drawn at all at this width. */
export function anchorGone(anchor: Box, view: Size): boolean {
  return (
    (anchor.width === 0 && anchor.height === 0) ||
    anchor.bottom <= 0 ||
    anchor.top >= view.height ||
    anchor.right <= 0 ||
    anchor.left >= view.width
  );
}

const viewport = (): Size => ({
  width: document.documentElement.clientWidth,
  height: window.innerHeight,
});

/**
 * Shows an open menu in the top layer (Popover API), so no ancestor's overflow (a theme's scrolling
 * nav row) or stacking context can clip or cover it, placed next to its anchor by `placeMenu`. It
 * is placed again from fresh measurements on every scroll and resize (below the anchor, or beside it
 * when the theme says so, `menuPlacement`), and `onGone` runs when the
 * anchor scrolls away or disappears at a new width. It stays where it is in the DOM, so focus
 * order and the themes' selectors work as before.
 */
export function useAnchoredPopover(
  shown: boolean,
  anchor: RefObject<HTMLElement | null>,
  popover: RefObject<HTMLElement | null>,
  onGone: () => void,
): void {
  const gone = useEffectEvent(onGone);
  useLayoutEffect(() => {
    const menu = popover.current;
    const at = anchor.current;
    if (!shown || menu === null || at === null) return undefined;
    menu.setAttribute("popover", "manual");
    menu.showPopover();

    const place = (): void => {
      const view = viewport();
      const box = at.getBoundingClientRect();
      menu.style.setProperty("--menu-anchor-width", `${box.width}px`);
      menu.style.setProperty("max-height", "none");
      const size = menu.getBoundingClientRect();
      const side = menuPlacement(at);
      menu.setAttribute("data-placement", side);
      const spot = side === "side" ? placeMenuBeside(box, size, view) : placeMenu(box, size, view);
      menu.style.setProperty("left", `${spot.left}px`);
      menu.style.setProperty("top", `${spot.top}px`);
      menu.style.setProperty("max-height", `${spot.maxHeight}px`);
    };
    let frame = 0;
    const follow = (): void => {
      frame = 0;
      // Only checked on a move: jsdom, which has no layout, never moves.
      if (anchorGone(at.getBoundingClientRect(), viewport())) gone();
      else place();
    };
    const schedule = (): void => {
      if (frame === 0) frame = requestAnimationFrame(follow);
    };
    place();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, { capture: true });
      if (menu.isConnected) menu.hidePopover();
    };
  }, [shown, anchor, popover]);
}
