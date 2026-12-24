// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { numberToHex } from "viem";
import { config, openInvoice } from "./localFixture";
import { installDialogShim } from "./dom";
import { compute } from "../src/network/protocol";
import { LOCAL_CHAIN_ID } from "../src/network/local";
import { App } from "../src/app";

const mocks = vi.hoisted(() => ({ loadConfig: vi.fn(), useInvoice: vi.fn() }));
vi.mock("../src/network/protocol", async (actual) => ({
  ...(await actual<typeof import("../src/network/protocol")>()),
  loadConfig: mocks.loadConfig,
}));
vi.mock("../src/invoice/read", async (actual) => ({
  ...(await actual<typeof import("../src/invoice/read")>()),
  useInvoice: mocks.useInvoice,
}));

beforeAll(installDialogShim);
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Error("Offline")));
  history.replaceState(null, "", "/#/app");
  mocks.loadConfig.mockReset().mockResolvedValue(config);
  mocks.useInvoice.mockReset().mockReturnValue({
    data: { invoice: openInvoice(compute), block: 10n },
  });
});
afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllEnvs();
  cleanup();
  vi.unstubAllGlobals();
});

it("shows a recoverable startup error when the local deployment is unavailable", async () => {
  mocks.loadConfig.mockRejectedValueOnce(
    new Error("Local configuration unavailable."),
  );
  render(<App />);
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /Start the local fork and reload/,
  );
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
    "Session unavailable",
  );
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
});

it("keeps the invoice available walletless and passes the selected account to its view", async () => {
  vi.stubEnv("MODE", "e2e");
  render(<App />);
  await screen.findByRole("heading", { name: "Invoice #0001" });
  expect(mocks.useInvoice).toHaveBeenLastCalledWith(config, 1n, undefined, 0);
  expect(screen.queryByRole("dialog")).toBeNull();
  const trigger = screen.getByRole("navigation").querySelector("button")!;
  expect(trigger.textContent).toBe("Sign in");
  fireEvent.click(trigger);
  expect(screen.getByRole("dialog", { name: "Sign in" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("heading", { name: "Invoice #0001" })).toBeTruthy();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("button", { name: /Test payer/ }));
  expect(mocks.useInvoice).toHaveBeenLastCalledWith(
    config,
    1n,
    config.payer,
    0,
  );
});

it("never presents payment controls for an invalid fork URL", async () => {
  history.replaceState(null, "", "/#/invoice/1/invalid");
  render(<App />);
  await screen.findByRole("heading", { level: 1, name: "Invoice unavailable" });
  expect(screen.queryByRole("button", { name: "Pay invoice" })).toBeNull();
  expect(mocks.useInvoice).toHaveBeenLastCalledWith(
    config,
    undefined,
    undefined,
    0,
  );
});
it("identifies a receipt tab even when the hash is invalid", async () => {
  history.replaceState(null, "", "/#/transaction/invalid");
  render(<App />);
  await screen.findByRole("alert");
  expect(document.title).toBe("Transaction details | Payfold");
  expect(
    screen.getByRole("link", { name: "View activity" }).getAttribute("href"),
  ).toBe("#/activity");
});

it("keeps a connected browser wallet signed in after leaving to the landing page and returning", async () => {
  const request = vi.fn(async ({ method }: { method: string }) => {
    if (method === "eth_requestAccounts" || method === "eth_accounts")
      return [config.payer];
    if (method === "eth_chainId") return numberToHex(LOCAL_CHAIN_ID);
    if (method === "eth_getBlockByNumber")
      return { hash: config.deploymentBlockHash };
    throw Error("Unexpected method: " + method);
  });
  vi.stubGlobal("ethereum", { request, on: vi.fn(), removeListener: vi.fn() });

  render(<App />);
  await screen.findByRole("heading", { name: "Invoice #0001" });
  fireEvent.click(screen.getByRole("navigation").querySelector("button")!);
  fireEvent.click(screen.getByRole("button", { name: /Continue with wallet/ }));
  fireEvent.click(screen.getByRole("button", { name: "Browser wallet" }));
  await screen.findByRole("button", {
    name: new RegExp(config.payer.slice(0, 6)),
  });
  expect(mocks.useInvoice).toHaveBeenLastCalledWith(
    config,
    1n,
    config.payer,
    0,
  );

  // Leave to the landing page and re-enter the app
  act(() => {
    history.replaceState(null, "", "/#/");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(
    await screen.findByRole("link", { name: /Launch app/i }),
  ).toBeTruthy();

  act(() => {
    history.replaceState(null, "", "/#/app");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await screen.findByRole("heading", { name: "Invoice #0001" });
  expect(
    screen.getByRole("button", {
      name: new RegExp(config.payer.slice(0, 6)),
    }),
  ).toBeTruthy();
  expect(mocks.useInvoice).toHaveBeenLastCalledWith(
    config,
    1n,
    config.payer,
    0,
  );
  // Only connected once — no re-prompt after navigating back from landing page
  expect(
    request.mock.calls.filter(([c]) => c.method === "eth_requestAccounts"),
  ).toHaveLength(1);
});
