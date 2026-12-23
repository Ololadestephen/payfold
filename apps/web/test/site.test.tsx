// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { CommonQuestions, FAQ } from "../src/site/Questions";
import { Confidence, ForTeams } from "../src/site/Confidence";
import { MarketPrice } from "../src/MarketPrice";
import { continuePayout, payoutDraft } from "../src/invoice/payoutDraft";
import { openConversionMarket } from "../src/network/conversionQuote";
import { InvoiceRow } from "../src/team/ReviewSummary";
import { TeamReview } from "../src/team/TeamReview";
import { InvoiceFolder } from "../src/site/InvoiceFolder";
import { Site } from "../src/site/Site";
import { OpenInvoice } from "../src/site/OpenInvoice";
import { Basket, Network } from "../src/site/Network";
import { readQuote } from "../src/invoice/quote";
import { invoiceLink } from "../src/links";
import { compute } from "../src/network/montra";
import { config, openInvoice } from "./localFixture";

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

it("recovers from unreadable team storage and clears it on request", async () => {
  const key = "payfold-team-invoices";
  localStorage.setItem(key, "{");
  try {
    render(<TeamReview />);
    await screen.findByText("The saved list could not be read.");
    fireEvent.click(screen.getByRole("button", { name: "Clear list" }));
    expect(localStorage.getItem(key)).toBeNull();
    expect(screen.queryByRole("list", { name: "Team invoices" })).toBeNull();
  } finally {
    localStorage.removeItem(key);
  }
});

it("withholds the review link for an unreadable row and shows the payer once read", () => {
  const remove = vi.fn();
  const props = { config, id: 2n, current: true, remove };
  const { rerender } = render(
    <ul>
      <InvoiceRow {...props} row={{ id: 2n, status: "Unavailable" }} />
    </ul>,
  );
  expect(screen.queryByRole("link")).toBeNull();
  rerender(
    <ul>
      <InvoiceRow
        {...props}
        row={{ id: 2n, status: "Open", invoice: openInvoice(compute) }}
      />
    </ul>,
  );
  expect(screen.getByText(config.payer)).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Review invoice 2" }).getAttribute("href"),
  ).toBe(invoiceLink(config, 2n));
  fireEvent.click(screen.getByRole("button", { name: "Remove invoice 2" }));
  expect(remove).toHaveBeenCalledWith(2n);
});

it("reveals the portfolio inside the example invoice without starting a payment", async () => {
  render(<Site hash="#/" />);
  await screen.findByText("Local block 123");
  expect(
    screen.getByRole("heading", {
      name: "Send Compute by email or wallet.",
    }),
  ).toBeTruthy();
  expect(screen.getByRole("region", { name: "About Payfold" })).toBeTruthy();
  expect(
    screen
      .getByRole("link", { name: "Read all questions" })
      .getAttribute("href"),
  ).toBe("/#/faq");
  expect(screen.queryByText("For teams")).toBeNull();
  expect(document.querySelector('a[href$="#/create"]')).toBeNull();
  expect(screen.queryByText(/Check a receipt/)).toBeNull();
  for (const name of [
    "Choose a recipient",
    "Send Compute",
    "Choose what to keep",
    "See what your payment is worth",
  ])
    expect(screen.getByRole("heading", { name })).toBeTruthy();
  expect(screen.getByText(/You can also lend USDC/)).toBeTruthy();
  const choices = screen.getByText(/borrow USDC against Compute or lend USDC/);
  expect(choices.closest("li")?.textContent).toContain("Choose what to keep");
  expect(
    choices
      .closest("section")
      ?.querySelector('a[href$="#/borrow"], a[href$="#/earn"]'),
  ).toBeNull();
  expect(
    screen.queryByRole("heading", { name: "Borrow or lend USDC" }),
  ).toBeNull();
  expect(screen.getByText("Powered by Montra · Built on Elysium")).toBeTruthy();
  const folder = screen.getByRole("button", {
    name: "View assets in the example invoice",
  });
  fireEvent.click(folder);
  for (const symbol of ["wNVDAx", "EQANT", "EQSPCX", "EQMU"])
    expect(screen.getByRole("status").textContent).toContain(symbol);
  fireEvent.click(screen.getByRole("button", { name: "View example invoice" }));
  expect(folder.getAttribute("aria-expanded")).toBe("false");
  expect(screen.getByRole("status").textContent).toContain("Example invoice");
  expect(location.hash).toBe("");
});

it("marks the FAQ as current and returns focus when the menu closes", () => {
  render(<Site hash="#/faq" />);
  const menu = screen.getByRole("button", { name: "Open menu" });
  fireEvent.click(menu);
  const current = screen.getByRole("link", {
    name: "FAQ",
    current: "page",
  });
  expect(current.getAttribute("href")).toBe("/#/faq");
  current.focus();
  fireEvent.keyDown(current, { key: "Escape" });
  expect(document.activeElement).toBe(menu);
  expect(menu.getAttribute("aria-expanded")).toBe("false");
});

it("announces the active folder view without loading quotes or a session", () => {
  render(<InvoiceFolder />);
  const status = screen.getByRole("status");
  expect(status.textContent).toContain("Example invoice");
  fireEvent.click(screen.getByRole("button", { name: /View assets/ }));
  expect(status.textContent).toMatch(/wNVDAx, EQANT, EQSPCX, EQMU/);
  expect(rpc.loadConfig).not.toHaveBeenCalled();
});

vi.mock("../src/network/conversionQuote", () => ({
  openConversionMarket: vi.fn(),
  usdcDecimals: 6,
}));
afterEach(() => vi.unstubAllGlobals());

function pricedHome() {
  const at = Date.now();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        address: compute,
        value: {
          usd: 50,
          at,
          inputsAt: at,
          trusted: true,
          stale: [],
          unpriced: [],
          asOfBlock: 99,
        },
      }),
    ),
  );
  render(
    <MarketPrice>
      <Site hash="#/" />
    </MarketPrice>,
  );
}

it("carries precise shares and asset delivery after clearing an obsolete estimate", async () => {
  pricedHome();
  await screen.findByText("2 Compute");
  fireEvent.click(screen.getByRole("button", { name: "Receive assets" }));
  await screen.findByText("Minimum 0.000001");
  const target = screen.getByLabelText("Payment amount");
  fireEvent.change(target, { target: { value: "0.001" } });
  expect(screen.queryByText("Minimum 0.000001")).toBeNull();
  fireEvent.change(target, { target: { value: "2.50" } });
  await screen.findByText("Minimum 0.000001");
  fireEvent.click(screen.getByRole("button", { name: "Use in Invoices" }));
  expect(location.hash).toBe("#/invoices");
  continuePayout();
  expect(payoutDraft()).toEqual({ shares: "0.05", mode: 1, convert: false });
  expect(openConversionMarket).not.toHaveBeenCalled();
});

it("only quotes a separate swap on request and starts a share invoice", async () => {
  const confirmBlock = vi.fn();
  vi.mocked(openConversionMarket).mockResolvedValue({
    quote: async () => ({ usdcOut: 100000001n }),
    block: 45n,
    timestamp: 1n,
    confirmBlock,
  } as unknown as Awaited<ReturnType<typeof openConversionMarket>>);
  pricedHome();
  await screen.findByText("2 Compute");
  fireEvent.click(screen.getByRole("button", { name: "Convert to USDC" }));
  await screen.findByText("100.000001 USDC estimated");
  expect(confirmBlock).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Use in Invoices" }));
  expect(location.hash).toBe("#/invoices");
  continuePayout();
  expect(payoutDraft()).toEqual({ shares: "2", mode: 0, convert: true });
  history.replaceState(
    { payout: { shares: "-5", choice: "Keep portfolio" } },
    "",
    "/#/create",
  );
  expect(payoutDraft()).toBeUndefined();
});

it("explains payment safeguards and sends teams to the working review tool", () => {
  render(
    <>
      <ForTeams page />
      <Confidence />
    </>,
  );
  expect(
    screen
      .getByRole("link", { name: "Review team invoices" })
      .getAttribute("href"),
  ).toBe("/#/team");
  expect(screen.getByText(/simulates payment/)).toBeTruthy();
  expect(screen.getByText(/entire payment reverts/)).toBeTruthy();
  expect(screen.getByText(/verify the receipt without a wallet/)).toBeTruthy();
});

it("shows lending links only while a verified local session has a market", async () => {
  rpc.loadConfig.mockResolvedValueOnce({
    ...config,
    lendingOracle: config.address,
  });
  render(<Basket />);
  const link = await screen.findByRole("link", { name: "Borrow USDC" });
  expect(link.getAttribute("href")).toBe("#/borrow");
  expect(
    screen.getByRole("link", { name: "Earn on USDC" }).getAttribute("href"),
  ).toBe("#/earn");
  fireEvent.click(screen.getByRole("button", { name: "Refresh estimate" }));
  await screen.findByText("Local block 123");
  expect(screen.queryByRole("link", { name: "Borrow USDC" })).toBeNull();
});

it("searches the FAQ across topics and answers without loading a wallet", () => {
  render(<Site hash="#/faq" />);
  const search = screen.getByRole("searchbox", {
    name: "Search questions and answers",
  });
  const topics = screen.getAllByRole("heading", { level: 2 });
  expect(topics).toHaveLength(6);
  fireEvent.change(search, { target: { value: "USDC deadline 14" } });
  expect(screen.getByRole("status").textContent).toBe("1 question found");
  const question = screen.getByText("What if USDC transfers are paused?");
  fireEvent.click(question);
  expect(question.closest("details")?.open).toBe(true);
  expect(screen.getByText(/Some transfer restrictions/)).toBeTruthy();
  fireEvent.change(search, { target: { value: "unknownsearchterm" } });
  expect(screen.getByRole("status").textContent).toContain("No matches");
  fireEvent.change(search, { target: { value: "" } });
  expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(
    topics.length,
  );
  expect(rpc.loadConfig).not.toHaveBeenCalled();
});

it("keeps the homepage answers consistent with the complete FAQ", () => {
  const featured = render(<CommonQuestions />);
  const answers = Array.from(
    featured.container.querySelectorAll("details"),
    (element) => element.textContent,
  );
  expect(answers).toHaveLength(4);
  featured.unmount();
  const full = render(<FAQ />);
  const all = Array.from(
    full.container.querySelectorAll("details"),
    (element) => element.textContent,
  );
  expect(all).toEqual(expect.arrayContaining(answers));
  expect(new Set(all).size).toBe(all.length);
});

it("waits to request offscreen basket data and starts on keyboard focus", async () => {
  const disconnect = vi.fn();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect = disconnect;
    },
  );
  render(<Basket />);
  expect(rpc.loadConfig).not.toHaveBeenCalled();
  fireEvent.focus(screen.getByRole("button", { name: "Estimate" }));
  await screen.findByText("Local block 123");
  expect(rpc.loadConfig).toHaveBeenCalledTimes(1);
  expect(disconnect).toHaveBeenCalled();
});
