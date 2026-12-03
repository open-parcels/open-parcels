import { afterEach, expect, it, vi } from "vitest";
import { chime } from "./chime";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("plays once for several toasts at once", async () => {
  const start = vi.fn();
  const node = {
    frequency: { value: 0 },
    gain: {
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    },
    connect: (next: unknown) => next,
    start,
    stop: vi.fn(),
  };
  vi.stubGlobal(
    "AudioContext",
    class {
      readonly state = "running";
      readonly currentTime = 0;
      readonly destination = node;
      createOscillator = () => node;
      createGain = () => node;
    },
  );
  await Promise.all([chime(false), chime(true)]);
  expect(start).toHaveBeenCalledTimes(2); // the two notes of one chime
});
