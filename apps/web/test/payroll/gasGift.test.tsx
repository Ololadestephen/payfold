// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { decodeFunctionData } from "viem";
import { abi } from "../../src/abi";
import { config, openInvoice } from "../localFixture";
import { installDialogShim } from "../dom";
import { compute } from "../../src/network/protocol";
import { TransactionNotices } from "../../src/TransactionNotice";
import {
  isLowNativeBalance,
  parseOptionalGift,
  repeatedDestinations,
  suggestedGasGift,
} from "../../src/payroll/gasGift";
import { batchCall, type BatchAction } from "../../src/settlement/batch";
import { BatchPayments } from "../../src/team/BatchPayments";
import type { ReviewSnapshot } from "../../src/team/review";

const mocks = vi.hoisted(() => ({
  batchAllowance: vi.fn(),
  simulate: vi.fn(),
  getGasPrice: vi.fn(),
  getBalance: vi.fn(),
}));

vi.mock("../../src/settlement/batch", async (actual) => ({
  ...(await actual<typeof import("../../src/settlement/batch")>()),
  batchAllowance: mocks.batchAllowance,
}));
vi.mock("../../src/settlement/transactions", async (actual) => ({
  ...(await actual<typeof import("../../src/settlement/transactions")>()),
  simulate: mocks.simulate,
}));
vi.mock("../../src/network/local", async (actual) => ({
  ...(await actual<typeof import("../../src/network/local")>()),
  client: {
    getGasPrice: mocks.getGasPrice,
    getBalance: mocks.getBalance,
  },
}));

const alice = "0x0000000000000000000000000000000000000a11" as const;
const bob = "0x0000000000000000000000000000000000000b0b" as const;

beforeEach(() => {
  installDialogShim();
  vi.resetAllMocks();
  mocks.batchAllowance.mockResolvedValue(200n);
  mocks.simulate.mockResolvedValue(150_000n);
  mocks.getGasPrice.mockResolvedValue(1_000_000_000n);
  mocks.getBalance.mockResolvedValue(5n * 10n ** 18n);
});

afterEach(cleanup);

it("computes fee-based HYPE suggestions, parses optional inputs and detects repeated recipients", () => {
  expect(suggestedGasGift(0n)).toBe(0n);
  expect(suggestedGasGift(1_000_000_000n)).toBe(250_000_000_000_000n);
  expect(isLowNativeBalance(0n, 1_000_000_000n)).toBe(true);
  expect(isLowNativeBalance(500_000_000_000_000n, 1_000_000_000n)).toBe(false);

  expect(parseOptionalGift("")).toBe(0n);
  expect(parseOptionalGift("0")).toBe(0n);
  expect(parseOptionalGift("0.005")).toBe(5_000_000_000_000_000n);
  expect(() => parseOptionalGift("-1")).toThrow(/valid HYPE/);
  expect(() => parseOptionalGift("abc")).toThrow(/valid HYPE/);

  expect(
    repeatedDestinations([
      { recipient: alice },
      { recipient: bob },
      { recipient: alice },
    ]),
  ).toEqual([alice]);
});

it("encodes payBatch for all-zero batches and payBatchWithGas with exact msg.value for mixed batches", () => {
  const base = openInvoice(compute);
  const items = [
    { id: 1n, recipient: alice, terms: { ...base.terms, shares: 100n } },
    { id: 2n, recipient: bob, terms: { ...base.terms, shares: 100n } },
  ];
  const zeroAction: BatchAction = {
    kind: "batch",
    items,
    total: 200n,
    allowed: 200n,
  };
  const zeroCall = batchCall(config, config.payer, zeroAction);
  expect(zeroCall.value).toBeUndefined();
  expect(
    decodeFunctionData({ abi, data: zeroCall.data }).functionName,
  ).toBe("payBatch");

  const mixedAction: BatchAction = {
    kind: "batch",
    items: [
      { ...items[0], nativeGift: 10n ** 16n },
      { ...items[1], nativeGift: 0n },
    ],
    total: 200n,
    allowed: 200n,
  };
  const mixedCall = batchCall(config, config.payer, mixedAction);
  expect(mixedCall.value).toBe(10n ** 16n);
  const decoded = decodeFunctionData({ abi, data: mixedCall.data });
  expect(decoded.functionName).toBe("payBatchWithGas");
  expect(decoded.args).toEqual([[1n, 2n], 200n, [10n ** 16n, 0n]]);
});

it("supports bulk/per-recipient HYPE gifts, flags repeated recipients, binds by ID and checks HYPE balance", async () => {
  const inv1 = {
    ...openInvoice(compute),
    recipient: alice,
    terms: { ...openInvoice(compute).terms, shares: 100n },
  };
  const inv2 = {
    ...openInvoice(compute),
    recipient: bob,
    terms: { ...openInvoice(compute).terms, shares: 100n },
  };
  const inv3 = {
    ...openInvoice(compute),
    recipient: alice,
    terms: { ...openInvoice(compute).terms, shares: 100n },
  };
  const snapshot: ReviewSnapshot = {
    block: 50n,
    blockHash: config.deploymentBlockHash,
    rows: [
      { id: 3n, status: "Open", invoice: inv3 },
      { id: 1n, status: "Open", invoice: inv1 },
      { id: 2n, status: "Open", invoice: inv2 },
    ],
  };
  const account = {
    address: config.payer,
    provider: { request: vi.fn() },
    local: true as const,
    name: "Test payer",
  };
  const send = vi.fn();
  const session = {
    blocked: false,
    busy: false,
    revision: 0,
    send,
    refresh: vi.fn(),
    setMessage: vi.fn(),
  } as unknown as Parameters<typeof BatchPayments>[0]["session"];

  render(
    <TransactionNotices>
      <BatchPayments
        config={config}
        account={account}
        session={session}
        snapshot={snapshot}
      />
    </TransactionNotices>,
  );

  // Select invoices #3 (alice), #1 (alice), #2 (bob) — out of ID order!
  fireEvent.click(screen.getByLabelText(/Invoice #3/));
  fireEvent.click(screen.getByLabelText(/Invoice #1/));
  fireEvent.click(screen.getByLabelText(/Invoice #2/));

  // Optional gas starts unchecked
  const toggle = screen.getByLabelText(/Include gas for recipients/) as HTMLInputElement;
  expect(toggle.checked).toBe(false);
  fireEvent.click(toggle);

  // Repeated destination warning for Alice
  expect(screen.getByText(/Repeated destination/)).toBeTruthy();

  // Apply bulk 0.01 HYPE to all selected, then opt out invoice #3 (avoid double-gifting Alice)
  fireEvent.change(screen.getByLabelText(/Bulk HYPE/), {
    target: { value: "0.01" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply to selected" }));
  fireEvent.change(screen.getByLabelText(/Invoice #3 .* Extra HYPE/), {
    target: { value: "0" },
  });
  // Unselect invoice #2 (bob), verify #1 keeps 0.01 and #3 stays 0!
  fireEvent.click(screen.getByRole("checkbox", { name: /Invoice #2/ }));

  mocks.batchAllowance.mockResolvedValue(200n);
  fireEvent.click(screen.getByRole("button", { name: "Review batch" }));

  expect(await screen.findByText("Total HYPE gifts")).toBeTruthy();
  expect(screen.getByText("0.01 HYPE")).toBeTruthy();
  expect(screen.getByText("Total estimated HYPE spend")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: /Pay 2 invoices/ }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  const action = send.mock.calls[0][1] as BatchAction;
  expect(action.items.map((i) => [i.id, i.nativeGift ?? 0n])).toEqual([
    [1n, 10n ** 16n],
    [3n, 0n],
  ]);

  // Insufficient HYPE balance blocks review cleanly
  mocks.getBalance.mockResolvedValueOnce(1_000_000_000_000n); // tiny balance < 0.01 HYPE
  fireEvent.click(screen.getByRole("button", { name: "Review batch" }));
  expect(
    (await screen.findByRole("alert")).textContent,
  ).toMatch(/below the estimated/);
});
