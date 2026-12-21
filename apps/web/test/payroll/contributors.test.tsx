// @vitest-environment jsdom
import {
  act,
  renderHook,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { config, openInvoice } from "../localFixture";
import { loadConfig } from "../../src/network/local";
import { compute } from "../../src/network/montra";
import { reviewInvoices, serializeIds } from "../../src/team/review";
import {
  Contributors,
  useContributorLabels,
} from "../../src/team/Contributors";
import { TeamReview } from "../../src/team/TeamReview";
import { invoiceLink } from "../../src/links";

vi.mock("../../src/network/local", async (actual) => ({
  ...(await actual<typeof import("../../src/network/local")>()),
  loadConfig: vi.fn(),
}));
vi.mock("../../src/team/review", async (actual) => ({
  ...(await actual<typeof import("../../src/team/review")>()),
  reviewInvoices: vi.fn(),
}));
const snapshot = {
  block: 28n,
  blockHash: config.deploymentBlockHash,
  rows: [1n, 2n].map((id) => ({
    id,
    status: "Open" as const,
    invoice: openInvoice(compute),
  })),
};
const links = "payfold-team-invoices";
const preferences = "payfold-contributor-labels";
beforeEach(() => {
  vi.mocked(loadConfig).mockResolvedValue(config);
  vi.mocked(reviewInvoices).mockResolvedValue(snapshot);
  localStorage.setItem(links, serializeIds(config, [1n, 2n]));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});
async function open() {
  render(<TeamReview />);
  fireEvent.click(await screen.findByText("Contributors"));
}
function edit(label: string) {
  fireEvent.change(screen.getByLabelText("Label for " + config.recipient), {
    target: { value: label },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save labels" }));
}
it("edits one local label per recipient and preserves exact addresses and invoice links", async () => {
  await open();
  edit("  Ana  ");
  const rows = within(screen.getByRole("list", { name: "Team invoices" }));
  expect(rows.getAllByText("Ana")).toHaveLength(2);
  expect(rows.getAllByText(config.recipient)).toHaveLength(2);
  expect(
    rows.getByRole("link", { name: "Review invoice 1" }).getAttribute("href"),
  ).toBe(invoiceLink(config, 1n));
  expect(localStorage.getItem(links)).toBe(serializeIds(config, [1n, 2n]));
  cleanup();
  await open();
  expect(screen.getAllByText("Ana")).toHaveLength(2);
  edit("A. Smith");
  expect(screen.queryByText("Ana")).toBeNull();
  edit("");
  expect(localStorage.getItem(preferences)).toBeNull();
  edit("New label");
  fireEvent.click(screen.getByRole("button", { name: "Clear list" }));
  expect(localStorage.getItem(preferences)).toBeNull();
});

it("isolates labels by deployment and hides invalid stored values", async () => {
  await open();
  edit("Ana");
  cleanup();
  const next = { ...config, deploymentBlockHash: config.codeHash };
  vi.mocked(loadConfig).mockResolvedValueOnce(next);
  localStorage.setItem(links, serializeIds(next, [1n, 2n]));
  await open();
  expect(screen.queryByText("Ana")).toBeNull();
  cleanup();
  localStorage.setItem(links, serializeIds(config, [1n, 2n]));
  localStorage.setItem(
    preferences,
    localStorage.getItem(preferences)!.replace("Ana", "Ana\u202e"),
  );
  await open();
  expect(screen.queryByText(/Ana/)).toBeNull();
});

it("withholds edits when recipient evidence is incomplete", async () => {
  vi.mocked(reviewInvoices).mockResolvedValueOnce({
    ...snapshot,
    rows: [snapshot.rows[0], { id: 2n, status: "Unavailable" }],
  });
  await open();
  expect(
    screen.getByText(/Refresh invoices to check every recipient/),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save labels" })).toBeNull();
});

it("warns about blocked storage without changing payment targets", async () => {
  await open();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw Error("Unavailable");
  });
  edit("Ana");
  expect(
    screen.getByText(/Label changes apply to this page only/),
  ).toBeTruthy();
  expect(screen.queryByText("Contributor labels updated.")).toBeNull();
  expect(screen.getAllByText("Ana")).toHaveLength(2);
  expect(localStorage.getItem(preferences)).toBeNull();
});

it("rejects invisible controls and oversized labels before saving", () => {
  const save = vi.fn(() => true);
  render(<Contributors snapshot={snapshot} labels={new Map()} save={save} />);
  fireEvent.click(screen.getByText("Contributors"));
  for (const label of ["Ana\u0007", "Ana\u202e", "x".repeat(41)]) {
    edit(label);
    expect(screen.getByRole("status").textContent).toContain(
      "40 visible characters",
    );
  }
  expect(save).not.toHaveBeenCalled();
  edit("  Ana  ");
  expect(save).toHaveBeenCalledExactlyOnceWith(
    new Map([[config.recipient, "Ana"]]),
  );
});

it("recovers from malformed preferences and reports a failed write until a retry succeeds", () => {
  localStorage.setItem(preferences, "{");
  const { result } = renderHook(() => useContributorLabels(config));
  expect(result.current.labels.size).toBe(0);
  expect(result.current.notice).toMatch(/Couldn’t read/);
  const labels = new Map([[config.recipient, "Ana"]]);
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw new DOMException("Storage blocked", "SecurityError");
  });
  act(() => {
    expect(result.current.save(labels)).toBe(false);
  });
  expect(result.current.notice).toMatch(/page only/);
  expect(result.current.labels.get(config.recipient)).toBe("Ana");
  expect(localStorage.getItem(preferences)).toBe("{");
  act(() => {
    expect(result.current.save(labels)).toBe(true);
  });
  expect(result.current.notice).toBeUndefined();
  expect(JSON.parse(localStorage.getItem(preferences)!).labels).toEqual([
    ...labels,
  ]);
});
