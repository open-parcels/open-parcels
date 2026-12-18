import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockApi, renderApp, SIGNED_IN } from "../test/helpers";

describe("API tokens", () => {
  const token = {
    id: "00000000-0000-4000-8000-0000000000c1",
    name: "Made-up client",
    scopes: ["read"],
    created_at: "2026-11-18T09:00:00.000Z",
    expires_at: null,
  };

  it("re-reads 'last used' once when the tab comes back into view and shows it (OP-161)", async () => {
    let used: string | null = null;
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/tokens": () => ({ body: [{ ...token, last_used_at: used }] }),
      "GET /api/v1/logins": () => ({ body: [] }),
    });
    renderApp("/tokens");
    const row = (await screen.findByText("Made-up client")).closest("tr");
    expect(row).not.toBeNull();
    // Columns: name, scopes, created, last used, expires (AU-2-11).
    const cell = (tr: Element, index: number): HTMLElement =>
      tr.querySelectorAll("td")[index] as HTMLElement;
    expect(within(cell(row as HTMLElement, 3)).getByText("never")).toBeInTheDocument();
    expect(cell(row as HTMLElement, 4)).toHaveTextContent("never");
    const before = calls.filter((call) => call.path === "/api/v1/tokens").length;

    used = new Date(Date.now() - 60_000).toISOString();
    window.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => {
      expect(calls.filter((call) => call.path === "/api/v1/tokens").length).toBe(before + 1);
    });
    const updated = (await screen.findByText("Made-up client")).closest("tr") as HTMLElement;
    await waitFor(() => {
      expect(within(cell(updated, 3)).queryByText("never")).not.toBeInTheDocument();
    });
    expect(within(cell(updated, 3)).getByText("1 minute ago")).toBeInTheDocument();
  });

  it("says whether Copy worked, and selects the token where the clipboard is missing (OP-146)", async () => {
    mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/tokens": () => ({ body: [] }),
      "GET /api/v1/logins": () => ({ body: [] }),
      "POST /api/v1/tokens": () => ({
        status: 201,
        body: { ...token, last_used_at: null, token: "opt_made_up_value" },
      }),
    });
    // Plain HTTP on the LAN: no secure context, so no clipboard.
    Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
    const user = userEvent.setup();
    renderApp("/tokens");
    await user.type(await screen.findByLabelText("Name"), "Made-up client");
    await user.click(screen.getByRole("button", { name: "Create token" }));
    await user.click(await screen.findByRole("button", { name: "Copy" }));
    expect(await screen.findByText(/copy it by hand/)).toBeInTheDocument();
    expect(window.getSelection()?.toString()).toBe("opt_made_up_value");
    Reflect.deleteProperty(window, "isSecureContext");
  });

  it("sends an expiry as the end of the chosen day in UTC, and always asks for read (AU-2-11)", async () => {
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/tokens": () => ({ body: [] }),
      "GET /api/v1/logins": () => ({ body: [] }),
      "POST /api/v1/tokens": () => ({
        status: 201,
        body: { ...token, last_used_at: null, token: "opt_made_up_value" },
      }),
    });
    const user = userEvent.setup();
    renderApp("/tokens");
    await user.type(await screen.findByLabelText("Name"), "Made-up client");
    expect(screen.getByRole("checkbox", { name: "read" })).toBeDisabled();
    await user.type(screen.getByLabelText("Expires"), "2030-01-31");
    await user.click(screen.getByRole("button", { name: "Create token" }));
    await waitFor(() => {
      expect(calls.some((call) => call.path === "/api/v1/tokens" && call.method === "POST")).toBe(
        true,
      );
    });
    const sent = calls.find((call) => call.path === "/api/v1/tokens" && call.method === "POST")
      ?.body as { scopes: string[]; expires_at: string };
    expect(sent.scopes).toContain("read");
    expect(sent.expires_at).toBe(new Date("2030-01-31T23:59:59").toISOString());
  });

  it("lists token logins and logs one out", async () => {
    const login = {
      id: "00000000-0000-4000-8000-0000000000d1",
      name: "Made-up phone",
      role: "reader",
      created_at: "2026-11-18T09:00:00.000Z",
      last_used_at: "2026-11-18T09:00:00.000Z",
      expires_at: "2026-12-18T09:00:00.000Z",
    };
    let logins = [login];
    const calls = mockApi({
      "GET /api/v1/session": () => ({ body: SIGNED_IN }),
      "GET /api/v1/tokens": () => ({ body: [] }),
      "GET /api/v1/logins": () => ({ body: logins }),
      [`DELETE /api/v1/logins/${login.id}`]: () => {
        logins = [];
        return { status: 204 };
      },
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderApp("/tokens");
    const row = (await screen.findByText("Made-up phone")).closest("tr") as HTMLElement;
    expect(within(row).getByText("reader")).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Log out" }));
    expect(await screen.findByText("No logins.")).toBeInTheDocument();
    expect(calls.some((call) => call.method === "DELETE")).toBe(true);
    confirm.mockRestore();
  });
});
