import { useLayoutEffect, type RefObject } from "react";

/** The menu keeps this far from the screen's edges. */
const MARGIN = 8;

const clamp = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), Math.max(low, high));

/** Where the menu goes and how tall it may be, from its button's rect and its own size. */
function placement(
  button: DOMRect,
  offset: { readonly x: number; readonly y: number },
  size: { readonly width: number; readonly height: number },
): { readonly left: number; readonly top: number; readonly maxHeight: number } {
  const width = document.documentElement.clientWidth;
  const height = window.innerHeight;
  const left = clamp(button.left + offset.x, MARGIN, width - MARGIN - size.width);
  const wanted = button.top + offset.y;
  if (offset.y < button.height - 1) {
    // A menu the page puts beside or over its button: moved inside the screen as a whole.
    const top = clamp(wanted, MARGIN, height - MARGIN - size.height);
    return { left, top, maxHeight: height - 2 * MARGIN };
  }
  // A drop-down: below its button, or above it when it does not fit below and there is more room there.
  const gap = offset.y - button.height;
  const below = height - MARGIN - wanted;
  const above = button.top - gap - MARGIN;
  if (size.height <= below || below >= above) return { left, top: wanted, maxHeight: below };
  return { left, top: Math.max(MARGIN, button.top - gap - size.height), maxHeight: above };
}

/**
 * Lifts an open menu into the top layer (Popover API) at the place the page's CSS, a theme's
 * included, gives it next to its button, so no ancestor's overflow (a theme's scrolling nav row) or
 * stacking context can clip or cover it. It stays inside the screen: moved in from the sides, opened
 * upwards when that has more room, scrolling when taller than the room, and it follows the button
 * while the page scrolls or resizes. The menu stays where it is in the DOM, so focus order, outside
 * clicks and the theme's selectors work as before.
 */
export function useTopLayer(
  open: boolean,
  anchor: RefObject<HTMLElement | null>,
  menu: RefObject<HTMLElement | null>,
): void {
  useLayoutEffect(() => {
    const list = menu.current;
    const button = anchor.current;
    if (!open || list === null || button === null) return undefined;
    const at = list.getBoundingClientRect();
    const from = button.getBoundingClientRect();
    const offset = { x: at.left - from.left, y: at.top - from.top };
    const width = Math.min(at.width, document.documentElement.clientWidth - 2 * MARGIN);
    list.setAttribute("popover", "manual");
    list.showPopover();
    Object.assign(list.style, {
      position: "fixed",
      inset: "auto",
      margin: "0",
      width: `${width}px`,
      overflowY: "auto",
    });

    const place = (): void => {
      list.style.setProperty("max-height", "none");
      const natural = list.getBoundingClientRect();
      const spot = placement(button.getBoundingClientRect(), offset, {
        width,
        height: natural.height,
      });
      list.style.setProperty("left", `${spot.left}px`);
      list.style.setProperty("top", `${spot.top}px`);
      list.style.setProperty("max-height", `${spot.maxHeight}px`);
      // A theme may move the menu with a transform; take that out again.
      const drawn = list.getBoundingClientRect();
      list.style.setProperty("left", `${2 * spot.left - drawn.left}px`);
      list.style.setProperty("top", `${2 * spot.top - drawn.top}px`);
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, { capture: true, passive: true });
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, { capture: true });
      if (list.isConnected) list.hidePopover();
    };
  }, [open, anchor, menu]);
}
