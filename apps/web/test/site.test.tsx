// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { Site } from "../src/site/Site";
import { OpenInvoice } from "../src/site/OpenInvoice";
import { Basket, Network } from "../src/site/Network";
import { readQuote } from "../src/invoice/quote";
import { invoiceLink } from "../src/links";
import { config } from "./localFixture";

const rpc = vi.hoisted(() => ({
  checkChain: vi.fn(),
  preview: vi.fn(),
  getBlockNumber: vi.fn(),
  loadConfig: vi.fn(),
}));
vi.mock("../src/network/local", async (actual) => ({
  ...(await actual<typeof import("../src/network/local")>()),
  loadConfig: rpc.loadConfig,
}));
vi.mock("../src/network/protocol", async (actual) => ({
  ...(await actual<typeof import("../src/network/protocol")>()),
  ...rpc,
  client: { getBlockNumber: rpc.getBlockNumber },
}));
beforeEach(() => {
  history.replaceState(null, "", "/");
  vi.resetAllMocks();
  rpc.loadConfig.mockResolvedValue(config);
  rpc.getBlockNumber.mockResolvedValue(123n);
  rpc.preview.mockResolvedValue([999n, 101n, 130n, 1n]);
});
afterEach(cleanup);

it("checks the deployment at the same block as the redemption quote", async () => {
  const quote = await readQuote(config, "1");
  expect(rpc.checkChain).toHaveBeenCalledWith(config, 123n);
  expect(rpc.preview).toHaveBeenCalledWith(10n ** 18n, 123n);
  expect(quote.at).toBe(123n);
  rpc.checkChain.mockRejectedValueOnce(Error("Fork changed"));
  await expect(readQuote(config, "1")).rejects.toThrow("Fork changed");
  expect(rpc.preview).toHaveBeenCalledTimes(1);
});

it("rounds each minimum up and clears stale values when a refresh fails", async () => {
  render(<Basket />);
  await screen.findByText("Local block 123");
  fireEvent.click(screen.getByRole("button", { name: "1%" }));
  expect(screen.getByText("0.000001")).toBeTruthy();
  expect(screen.getByText("0.00000001")).toBeTruthy();
  rpc.checkChain.mockRejectedValueOnce(Error("Wrong deployment"));
  fireEvent.click(screen.getByRole("button", { name: "Refresh estimate" }));
  await screen.findByRole("alert");
  expect(screen.queryByText("0.000001")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Check again" }));
  await screen.findByText("0.000001");
});

it("withholds deployment details when the local fork fails verification", async () => {
  rpc.checkChain.mockRejectedValueOnce(Error("Unknown fork"));
  render(<Network />);
  await screen.findByRole("alert");
  expect(screen.queryByText(config.address)).toBeNull();
});

it.each(["#/guide", "#/faq", "#/missing"])(
  "renders %s without a wallet or local node",
  (hash) => {
    render(<Site hash={hash} />);
    expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
    expect(rpc.loadConfig).not.toHaveBeenCalled();
  },
);

it("opens an invoice number on the matched deployment only", async () => {
  render(<OpenInvoice />);
  const field = screen.getByLabelText("Invoice link or number");
  const button = screen.getByRole("button", { name: "Open invoice" });
  const link = invoiceLink(config, 67n);
  const foreign = new URL(link, location.href);
  foreign.hostname = "other.invalid";
  for (const raw of [
    "0",
    foreign.href,
    location.origin + "/" + link + "/replace",
    location.origin +
      "/" +
      link.replace(config.deploymentBlockHash, config.codeHash),
  ]) {
    fireEvent.change(field, { target: { value: raw } });
    fireEvent.click(button);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBeTruthy(),
    );
    expect(location.hash).toBe("");
  }
  fireEvent.change(field, { target: { value: "#0067" } });
  fireEvent.click(button);
  await waitFor(() => expect(location.hash).toBe(link));
});
