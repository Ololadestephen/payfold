// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { config, openInvoice } from "../localFixture";
import { compute } from "../../src/network/montra";
import { Dashboard, dashboardView } from "../../src/dashboard/Dashboard";
import LocalApp from "../../src/dashboard/LocalApp";
import { Records } from "../../src/dashboard/Records";
import { AnimatedContent, CountUp } from "../../src/dashboard/Motion";
import { loadLedger } from "../../src/dashboard/loadLedger";
import { installDialogShim } from "../dom";
import { invoiceLink } from "../../src/links";

vi.mock("../../src/network/protocol", async (actual) => ({
  ...(await actual<typeof import("../../src/network/protocol")>()),
  loadConfig: async () => config,
}));
vi.mock("../../src/dashboard/loadLedger", () => ({ loadLedger: vi.fn() }));
const ledger = {
  block: 23n,
  rows: [{ id: 1n, status: "Open" as const, invoice: openInvoice(compute) }],
  activity: [],
  more: false,
  balance: undefined,
};
beforeEach(() => {
  vi.mocked(loadLedger).mockResolvedValue(ledger);
});
afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("keeps the account across workspace pages and hides its balance on disconnect", async () => {
  vi.stubEnv("MODE", "e2e");
  installDialogShim();
  const { rerender } = render(<LocalApp hash="#/dashboard" />);
  await screen.findByText(/All wallets on this local fork at block 23/);
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  vi.mocked(loadLedger).mockResolvedValueOnce({
    ...ledger,
    balance: 10n ** 18n,
  });
  fireEvent.click(screen.getByRole("button", { name: /Test payer/ }));
  await screen.findByText("1 Compute");
  expect(loadLedger).toHaveBeenLastCalledWith(config, config.payer, 0);
  rerender(<LocalApp hash="#/settings" />);
  expect(screen.getByText(config.payer)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Test payer" }));
  fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  rerender(<LocalApp hash="#/dashboard" />);
  await screen.findByText(/All wallets on this local fork at block 23/);
  expect(screen.queryByText("1 Compute")).toBeNull();
  expect(loadLedger).toHaveBeenLastCalledWith(config, undefined, 0);
});

it("uses the portfolio section for deep links and persists the density preference", () => {
  expect(dashboardView("#/send")).toBe("Send");
  expect(dashboardView("#/portfolio/" + config.payer)).toBe("Portfolio");
  expect(dashboardView("#/portfolio/bad")).toBeUndefined();
  const settings = (
    <Dashboard
      view="Settings"
      hash="#/settings"
      revision={0}
      config={config}
      connect={() => {}}
    />
  );
  const { unmount } = render(settings);
  fireEvent.click(screen.getByRole("checkbox"));
  unmount();
  render(settings);
  expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(true);
  expect(screen.getByRole("link", { current: "page" }).textContent).toBe(
    "Settings",
  );
});

it("filters the reviewed records and removes old data on a failed refresh", async () => {
  render(<Records config={config} view="Invoices" />);
  const row = await screen.findByRole("link", { name: /Invoice #0001/ });
  expect(row.getAttribute("href")).toBe(invoiceLink(config, 1n));
  fireEvent.change(screen.getByLabelText("Filter this page"), {
    target: { value: "Expired" },
  });
  expect(screen.getByText(/No matching/)).toBeTruthy();
  vi.mocked(loadLedger).mockRejectedValueOnce(Error("Offline"));
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText(/Couldn’t verify this session/);
  expect(screen.queryByLabelText("Filter this page")).toBeNull();
});

it("renders final record counts immediately with reduced motion", () => {
  const frames = vi.fn();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("requestAnimationFrame", frames);
  render(
    <AnimatedContent>
      <CountUp count={9} />
    </AnimatedContent>,
  );
  expect(screen.getAllByText("9")).toHaveLength(2);
  expect(frames).not.toHaveBeenCalled();
});
it("closes More when a workspace destination is selected", () => {
  installDialogShim();
  render(
    <Dashboard
      view="Settings"
      hash="#/settings"
      revision={0}
      config={config}
      connect={() => {}}
    />,
  );
  const more = screen.getByRole("button", { name: "More" });
  fireEvent.click(more);
  const menu = screen.getByRole("dialog", { name: "More pages" });
  const activity = menu.querySelector<HTMLAnchorElement>(
    'a[href="#/activity"]',
  )!;
  expect(activity.textContent).toBe("Activity");
  fireEvent.click(activity);
  expect(screen.queryByRole("dialog")).toBeNull();
});
