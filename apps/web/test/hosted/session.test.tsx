// @vitest-environment jsdom
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, it, vi, expect } from "vitest";
import Session from "../../src/hosted/session";
import { config } from "../localFixture";
import type { ReactNode } from "react";
import pilot from "../../src/hosted/pilot.json";

const auth = vi.hoisted(() => ({
  login: vi.fn(),
  authenticated: false,
  ready: true,
  user: { linkedAccounts: [] },
}));
vi.mock("@privy-io/react-auth", () => ({
  PrivyProvider: ({ children }: { children: ReactNode }) => children,
  usePrivy: () => auth,
  useWallets: () => ({ ready: true, wallets: [] }),
  useSignMessage: () => ({}),
  getIdentityToken: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("waits for a deliberate sign-in and offers wallet creation separately", () => {
  const view = render(
    <Session appId="test" scope={config.deploymentBlockHash} />,
  );
  expect(auth.login).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Sign in with email or Google"));
  expect(auth.login).toHaveBeenCalledOnce();
  auth.authenticated = true;
  view.rerender(<Session appId="test" scope={config.deploymentBlockHash} />);
  expect(screen.getByText("Create embedded wallet")).toBeTruthy();
});
it("limits alternate hostnames to the canonical pilot link", async () => {
  document.body.innerHTML = '<div id="root"></div>';
  vi.stubGlobal("fetch", async () =>
    Response.json({
      ...pilot,
      scope: config.deploymentBlockHash,
      appId: "test",
    }),
  );
  await import("../../src/hosted/main");
  const link = await screen.findByText(/Open Payfold at/);
  expect(link.getAttribute("href")).toBe(pilot.origin);
  expect(screen.queryByText("Continue with Privy")).toBeNull();
});
