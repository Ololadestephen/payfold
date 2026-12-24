import { it, expect, vi, beforeEach } from "vitest";
import { config, openInvoice } from "../localFixture";
import { invoiceHistory, loadLedger } from "../../src/dashboard/loadLedger";
import { compute } from "../../src/network/montra";
import { zeroAddress } from "viem";

const rpc = vi.hoisted(() => ({
  getBlock: vi.fn(),
  getContractEvents: vi.fn(),
  readContract: vi.fn(),
  checkChain: vi.fn(),
  readInvoice: vi.fn(),
  verifyReceipt: vi.fn(),
}));
vi.mock("../../src/network/protocol", async (actual) => ({
  ...(await actual<typeof import("../../src/network/protocol")>()),
  ...rpc,
  client: rpc,
}));
const head = { hash: config.deploymentBlockHash, number: 88n };
const created = {
  address: config.address,
  eventName: "InvoiceCreated",
  transactionHash: config.codeHash,
  logIndex: 1,
  blockNumber: 20n,
  args: { id: 1n, recipient: config.recipient, expectedPayer: config.payer },
};
const paid = {
  ...created,
  eventName: "InvoicePaid",
  blockNumber: 55n,
  args: { id: 1n, payer: config.payer },
};
beforeEach(() => {
  vi.resetAllMocks();
  rpc.getBlock.mockResolvedValue(head);
  rpc.readContract.mockResolvedValue(42n);
  rpc.readInvoice.mockResolvedValue(openInvoice(compute));
  rpc.getContractEvents.mockResolvedValue([created]);
});

it("pins balances, deployment events and invoice reads to one checked block", async () => {
  const result = await loadLedger(config, config.recipient);
  expect(result.rows).toHaveLength(1);
  expect(result.balance).toBe(42n);
  expect(rpc.getContractEvents).toHaveBeenCalledWith(
    expect.objectContaining({
      address: config.address,
      fromBlock: 10n,
      toBlock: 88n,
      strict: true,
    }),
  );
  expect(rpc.readContract).toHaveBeenCalledWith(
    expect.objectContaining({ blockNumber: 88n, args: [config.recipient] }),
  );
  expect(rpc.checkChain).toHaveBeenCalledWith(config, 88n);
  expect(rpc.readInvoice).toHaveBeenCalledWith(config, 1n, 88n);
});

it("omits payment claims without a verified receipt and includes actual payers of unassigned invoices", async () => {
  rpc.getContractEvents.mockResolvedValue([
    { ...created, args: { ...created.args, expectedPayer: zeroAddress } },
    paid,
  ]);
  const invoice = openInvoice(compute);
  rpc.readInvoice.mockResolvedValue({
    ...invoice,
    status: 1,
    terms: { ...invoice.terms, expectedPayer: zeroAddress },
    paidBy: config.payer,
    settlementBlock: 55n,
  });
  rpc.verifyReceipt.mockRejectedValueOnce(Error("Missing evidence"));
  const result = await loadLedger(config, config.payer);
  expect(result.rows[0].status).toBe("Receipt unverified");
  expect(result.activity.map((e) => e.action)).toEqual(["Created"]);
  rpc.verifyReceipt.mockResolvedValue({
    hash: config.deploymentBlockHash,
    logIndex: 2,
  });
  expect(
    (await loadLedger(config, config.payer)).activity.map((e) => e.action),
  ).toEqual(["Verified payment", "Created"]);
});

it("keeps session and wallet results distinct and discards changed blocks", async () => {
  expect((await loadLedger(config, config.address)).rows).toHaveLength(0);
  expect((await loadLedger(config)).balance).toBeUndefined();
  rpc.getBlock
    .mockResolvedValueOnce(head)
    .mockResolvedValueOnce({ ...head, hash: config.codeHash });
  await expect(loadLedger(config)).rejects.toThrow("block changed");
});

it("reads twelve newest ids at a time without losing earlier links", async () => {
  rpc.getContractEvents.mockResolvedValue(
    Array.from({ length: 13 }, (_, i) => ({
      ...created,
      args: { ...created.args, id: BigInt(i + 1) },
    })),
  );
  const result = await loadLedger(config);
  expect(result.rows).toHaveLength(12);
  expect(result.rows[0].id).toBe(13n);
  expect(result.more).toBe(true);
  const older = await loadLedger(config, undefined, 1);
  expect(older.rows[0].id).toBe(1n);
  expect(older.more).toBe(false);
  expect(
    (await invoiceHistory(config, head, config.recipient)).entries,
  ).toHaveLength(13);
});

it("scans InvoiceCreated by indexed composite in 100k-block ranges and skips cancel/replace scans when no invoices match", async () => {
  rpc.getContractEvents.mockResolvedValue([]);
  const farHead = { hash: config.deploymentBlockHash, number: 150000n };
  const result = await invoiceHistory(config, farHead, config.payer);
  expect(result).toEqual({ entries: [], incomplete: false });
  expect(rpc.getContractEvents).toHaveBeenCalledWith(
    expect.objectContaining({
      address: config.address,
      eventName: "InvoiceCreated",
      args: { composite: compute },
      fromBlock: 10n,
      toBlock: 100009n,
    }),
  );
  expect(rpc.getContractEvents).toHaveBeenCalledWith(
    expect.objectContaining({
      address: config.address,
      eventName: "InvoicePaid",
      args: { payer: config.payer },
      fromBlock: 100010n,
      toBlock: 150000n,
    }),
  );
  expect(
    rpc.getContractEvents.mock.calls.some(
      ([args]) =>
        args.eventName === "InvoiceCanceled" ||
        args.eventName === "InvoiceReplaced",
    ),
  ).toBe(false);
});
