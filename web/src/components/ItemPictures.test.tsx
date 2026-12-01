import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { gridTiles, ItemPictures } from "./ItemPictures";

/* Every title and address is made up. */
const items = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    title: `Example item ${String(index + 1)}`,
    image_url: `img/example${String(index + 1)}.00000000000000000000000000000000`,
  }));

describe("the item picture thumbnail", () => {
  it("shows every picture that fits, else counts the rest in the last tile", () => {
    expect(gridTiles(1, 4)).toEqual({ shown: 1, more: 0 });
    expect(gridTiles(4, 4)).toEqual({ shown: 4, more: 0 });
    expect(gridTiles(7, 4)).toEqual({ shown: 3, more: 4 });
    expect(gridTiles(9, 9)).toEqual({ shown: 9, more: 0 });
    expect(gridTiles(12, 9)).toEqual({ shown: 8, more: 4 });
  });

  it("lays three pictures out as one tall beside two", () => {
    render(<ItemPictures items={items(3)} size="small" />);
    expect(screen.getByRole("list").getAttribute("data-tiles")).toBe("3");
    expect(screen.getAllByRole("img")).toHaveLength(3);
  });

  it("fills a small 2×2 grid and counts the rest", () => {
    render(<ItemPictures items={items(6)} size="small" />);
    expect(screen.getByRole("list").getAttribute("data-tiles")).toBe("4");
    expect(screen.getAllByRole("img")).toHaveLength(3);
    expect(screen.getByText("+3")).toBeTruthy();
  });

  it("shows up to nine on order cards", () => {
    render(<ItemPictures items={items(12)} size="large" />);
    expect(screen.getByRole("list").getAttribute("data-tiles")).toBe("9");
    expect(screen.getAllByRole("img")).toHaveLength(8);
    expect(screen.getByText("+4")).toBeTruthy();
  });

  it("shows nothing when no item has a picture", () => {
    const { container } = render(
      <ItemPictures items={[{ title: "Example item", image_url: null }]} size="large" />,
    );
    expect(container.innerHTML).toBe("");
  });
});
