import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// The gate runs with one worker on a shared NAS; under load the first render of a page can take
// longer than testing-library's 1 s default for findBy*/waitFor, which made tests flaky.
configure({ asyncUtilTimeout: 5000 });

// jsdom has no layout; the router restores scroll positions on navigation.
window.scrollTo = (): void => undefined;
Element.prototype.scrollIntoView = (): void => undefined;

// jsdom has no ResizeObserver; the resizable split panels need one.
class NoopResizeObserver {
  observe(): void {
    return undefined;
  }
  unobserve(): void {
    return undefined;
  }
  disconnect(): void {
    return undefined;
  }
}
if (!("ResizeObserver" in window)) {
  Object.assign(window, { ResizeObserver: NoopResizeObserver });
}
// Nor IntersectionObserver, which the sections pages' scrollspy uses.
if (!("IntersectionObserver" in window)) {
  Object.assign(window, { IntersectionObserver: NoopResizeObserver });
}

// jsdom hides [popover] elements but has no Popover API to show them; menus open in the top layer
// with it. An open menu is in the DOM only while open, so it can simply stay visible.
const popoverStyle = document.createElement("style");
popoverStyle.textContent = "[popover] { display: block; }";
document.head.append(popoverStyle);
if (!("showPopover" in HTMLElement.prototype)) {
  Object.assign(HTMLElement.prototype, {
    showPopover(): void {
      return undefined;
    },
    hidePopover(): void {
      return undefined;
    },
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
