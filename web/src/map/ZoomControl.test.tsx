import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ZoomControl } from "./ZoomControl";

/** A map at zoom 10 of 2 to 20, enough for the control. */
const map = {
  getZoom: () => 10,
  getMinZoom: () => 2,
  getMaxZoom: () => 20,
  setZoom: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
};
vi.mock("react-leaflet", () => ({ useMap: () => map }));

describe("the map's zoom control", () => {
  it("opens the slider only from the magnifier, and closes it again", () => {
    render(<ZoomControl onZoomed={vi.fn()} onShowAll={vi.fn()} />);
    expect(screen.queryByRole("slider")).toBeNull();
    const magnifier = screen.getAllByRole("button", { name: "Zoom" })[0];
    if (magnifier === undefined) throw new Error("no magnifier");
    fireEvent.click(magnifier);
    expect(screen.getByRole("slider")).toBeInTheDocument();
    fireEvent.click(magnifier);
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("zooms in half steps and says the user zoomed", () => {
    const zoomed = vi.fn();
    render(<ZoomControl onZoomed={zoomed} onShowAll={vi.fn()} />);
    const magnifier = screen.getAllByRole("button", { name: "Zoom" })[0];
    if (magnifier === undefined) throw new Error("no magnifier");
    fireEvent.click(magnifier);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(map.setZoom).toHaveBeenCalledWith(10.5);
    expect(zoomed).toHaveBeenCalled();
  });
});
