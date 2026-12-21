import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoiceLink } from "../../src/links";
import { compute } from "../../src/network/montra";
import {
  reviewInvoices,
  storedIds,
  summarizeRows,
} from "../../src/team/review";
import { config, openInvoice } from "../localFixture";

const rpc = vi.hoisted(() => ({
  checkChain: vi.fn(),
  readInvoice: vi.fn(),
  preview: vi.fn(),
  verifyReceipt: vi.fn(),
  getBlock: vi.fn(),
}));
vi.mock("../../src/network/protocol", () => ({
  ...rpc,
  client: { getBlock: rpc.getBlock },
}));

beforeEach(() => {
  vi.resetAllMocks();
  rpc.getBlock.mockResolvedValue({ number: 123n, hash: "0xabc" });
});

describe("team review", () => {
  it("revalidates stored links and deduplicates invoice identity", () => {
    const link = invoiceLink(config, 2n);
    expect(
      storedIds(
        config,
        JSON.stringify([
          "#/app",
          link,
          link,
          link + "/replace",
          link.replace(config.deploymentBlockHash, config.codeHash),
        ]),
      ),
    ).toEqual([2n]);
  });

  it("counts blocked invoices and excludes unreadable or unverified payments", async () => {
    const open = openInvoice(compute);
    const paid = { ...open, status: 1, paidBy: config.payer };
    rpc.readInvoice
      .mockResolvedValueOnce({
        ...open,
        terms: { ...open.terms, mode: 1, minimumOut: [5n] },
      })
      .mockResolvedValueOnce(paid)
      .mockResolvedValueOnce(paid)
      .mockRejectedValueOnce(Error("Read failed"))
      .mockResolvedValueOnce({ ...open, status: 4 });
    rpc.preview.mockResolvedValue([4n]);
    rpc.verifyReceipt
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(Error("Missing receipt"));
    const { rows } = await reviewInvoices(config, [1n, 2n, 3n, 4n, 5n]);
    expect(rows.map((row) => row.status)).toEqual([
      "Below minimum",
      "Verified payment",
      "Receipt unverified",
      "Unavailable",
      "Expired",
    ]);
    expect(rpc.preview).toHaveBeenCalledWith(100n, 123n);
    expect(rpc.readInvoice).toHaveBeenLastCalledWith(config, 5n, 123n);
    expect(summarizeRows(rows)).toEqual({
      outstanding: 100n,
      openCount: 1,
      incomplete: true,
      paid: new Map([[config.payer, 100n]]),
    });
  });

  it("discards the complete review if the block hash changes", async () => {
    rpc.readInvoice.mockResolvedValue(openInvoice(compute));
    rpc.getBlock.mockResolvedValueOnce({ number: 123n, hash: "0xdef" });
    await expect(reviewInvoices(config, [1n])).rejects.toThrow(
      "review block changed",
    );
  });
});
