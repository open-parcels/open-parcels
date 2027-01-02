import { afterEach, expect, it } from "vitest";
import { setServerSounds, setSounds, soundsOn } from "./sounds";

afterEach(() => {
  setServerSounds(true);
  setSounds(true);
});

it("is on by default, and off when either the browser or the server says so (#44)", () => {
  expect(soundsOn()).toBe(true);
  setSounds(false);
  expect(soundsOn()).toBe(false);
  expect(window.localStorage.getItem("sounds")).toBe("off");
  setSounds(true);
  expect(window.localStorage.getItem("sounds")).toBeNull();
  setServerSounds(false);
  expect(soundsOn()).toBe(false);
});
