import { afterEach, describe, expect, it, vi } from "vitest";
import { CAPTURE_TIMEOUT_MS, captureSignIn } from "./extension";
import { cancelText } from "./OpenUrlStep";

afterEach(() => {
  vi.useRealTimers();
});

describe("a sign-in capture through the extension (OP-154)", () => {
  it("ends as timed out when the extension never answers", async () => {
    vi.useFakeTimers();
    const run = captureSignIn({
      url: "https://example.test/sign-in",
      redirectPrefix: "https://example.test/done",
      resumeUrl: null,
    });
    await vi.advanceTimersByTimeAsync(CAPTURE_TIMEOUT_MS);
    await expect(run.result).resolves.toEqual({ status: "cancelled", reason: "timeout" });
  });

  it("never hands a non-https address to the extension (AU-2-15)", async () => {
    const posted = vi.spyOn(window, "postMessage");
    for (const request of [
      { url: "http://example.test/sign-in", resumeUrl: null },
      { url: "https://example.test/sign-in", resumeUrl: "javascript:alert(1)" },
    ]) {
      const run = captureSignIn({ ...request, redirectPrefix: "https://example.test/done" });
      await expect(run.result).resolves.toEqual({ status: "cancelled", reason: "invalid" });
    }
    expect(posted).not.toHaveBeenCalled();
    posted.mockRestore();
  });

  it("explains only reasons it knows", () => {
    expect(cancelText("busy")).toMatch(/another sign-in/);
    expect(cancelText("error")).toMatch(/error/);
    expect(cancelText("constructor")).toBe("The extension stopped.");
  });
});
