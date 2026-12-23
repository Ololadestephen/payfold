// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { parseEther, zeroAddress } from "viem";
import { installDialogShim } from "../dom";
import { config, openInvoice } from "../localFixture";
import { compute } from "../../src/network/protocol";
import type { Session } from "../../src/settlement/session";
import { batchAllowance } from "../../src/settlement/batch";
import { BatchPayments } from "../../src/team/BatchPayments";
vi.mock("../../src/settlement/transactions", () => ({
  simulate: vi.fn(async () => 555n),
}));
vi.mock("../../src/settlement/batch", async (load) => ({
  ...(await load<typeof import("../../src/settlement/batch")>()),
  batchAllowance: vi.fn(),
}));
afterEach(cleanup);
it("requires two eligible selections and separate explicit approvals and payments", async () => {
  installDialogShim();
  const account = {
    address: config.payer,
    provider: { request: vi.fn() },
    local: true as const,
    name: "Test",
  };
  const invoice = openInvoice(compute);
  invoice.terms.shares = parseEther("0.01");
  const snapshot = {
    block: 3n,
    blockHash: config.codeHash,
    rows: [
      { id: 5n, status: "Open" as const, invoice },
      {
        id: 2n,
        status: "Open" as const,
        invoice: {
          ...invoice,
          terms: { ...invoice.terms, expectedPayer: zeroAddress },
        },
      },
      { id: 3n, status: "Below minimum" as const, invoice },
      {
        id: 4n,
        status: "Open" as const,
        invoice: { ...invoice, recipient: config.payer },
      },
    ],
  };
  const send = vi.fn();
  const session = { send, blocked: false } as unknown as Session;
  const props = { snapshot, config, account, session };
  const { rerender } = render(<BatchPayments {...props} />);
  const boxes = screen.getAllByRole("checkbox");
  expect(boxes).toHaveLength(2);
  const review = screen.getByRole("button", { name: "Review batch" });
  fireEvent.click(boxes[0]);
  expect(review.hasAttribute("disabled")).toBe(true);
  fireEvent.click(boxes[1]);
  vi.mocked(batchAllowance).mockResolvedValueOnce(0n);
  fireEvent.click(review);
  const approve = await screen.findByRole("button", {
    name: "Approve 0.02 Compute",
  });
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(approve);
  expect(send).toHaveBeenCalledOnce();
  const total = parseEther("0.02");
  expect(send.mock.calls[0][1]).toMatchObject({
    total,
    allowed: 0n,
    items: [{ id: 2n }, { id: 5n }],
  });
  vi.mocked(batchAllowance).mockResolvedValue(total);
  fireEvent.click(review);
  await screen.findByRole("button", { name: "Pay 2 invoices" });
  rerender(<BatchPayments {...props} snapshot={{ ...snapshot, block: 4n }} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(send).toHaveBeenCalledOnce();
  fireEvent.click(review);
  fireEvent.click(
    await screen.findByRole("button", { name: "Pay 2 invoices" }),
  );
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][1]).toMatchObject({
    kind: "batch",
    total,
    allowed: total,
  });
});
