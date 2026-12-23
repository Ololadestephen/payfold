// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useInvoice } from "../src/invoice/read";
import { compute } from "../src/network/protocol";
import { config, openInvoice } from "./localFixture";

const rpc = vi.hoisted(() => ({
  getBlock: vi.fn(),
  readContract: vi.fn(),
  checkChain: vi.fn(),
  readInvoice: vi.fn(),
  verifyReceipt: vi.fn(),
  simulate: vi.fn(),
}));
vi.mock("../src/network/protocol", async (actual) => ({
  ...(await actual<typeof import("../src/network/protocol")>()),
  client: { getBlock: rpc.getBlock, readContract: rpc.readContract },
  checkChain: rpc.checkChain,
  readInvoice: rpc.readInvoice,
  verifyReceipt: rpc.verifyReceipt,
}));
vi.mock("../src/settlement/transactions", () => ({ simulate: rpc.simulate }));

const head = { number: 10n, hash: config.deploymentBlockHash };
const open = openInvoice(compute);

beforeEach(() => {
  vi.resetAllMocks();
  rpc.getBlock.mockResolvedValue(head);
  rpc.readInvoice.mockResolvedValue(open);
});
afterEach(cleanup);

it("ignores a response from the previously viewed invoice", async () => {
  let finishFirst!: (value: typeof open) => void;
  const firstRead = new Promise<typeof open>((resolve) => {
    finishFirst = resolve;
  });
  rpc.readInvoice.mockImplementation((_config, id) =>
    id === 1n ? firstRead : Promise.resolve(open),
  );
  const { result, rerender } = renderHook(
    ({ id }) => useInvoice(config, id, undefined, 0),
    { initialProps: { id: 1n } },
  );
  await waitFor(() =>
    expect(rpc.readInvoice).toHaveBeenCalledWith(config, 1n, head.number),
  );
  rerender({ id: 2n });
  await waitFor(() => expect(result.current?.data?.invoice).toEqual(open));
  await act(async () => {
    finishFirst({ ...open, status: 2 });
    await firstRead;
  });
  expect(result.current?.data?.invoice.status).toBe(0);
});

it("withholds a snapshot when the inspected block reorgs while reads are pending", async () => {
  rpc.getBlock.mockResolvedValueOnce(head).mockResolvedValueOnce({
    ...head,
    hash: config.codeHash,
  });
  const { result } = renderHook(() => useInvoice(config, 1n, undefined, 0));
  await waitFor(() => expect(rpc.getBlock).toHaveBeenCalledTimes(2));
  expect(rpc.getBlock).toHaveBeenNthCalledWith(2, { blockNumber: head.number });
  expect(result.current?.data).toBeUndefined();
});

it("keeps a stored paid status unverified when receipt evidence is unavailable", async () => {
  rpc.readInvoice.mockResolvedValue({ ...open, status: 1 });
  rpc.verifyReceipt.mockRejectedValue(new Error("RPC unavailable"));
  const { result } = renderHook(() => useInvoice(config, 1n, undefined, 0));
  await waitFor(() =>
    expect(result.current?.data?.failure).toBe(
      "Verification failed. RPC unavailable",
    ),
  );
  expect(result.current?.data?.receipt).toBeUndefined();
});

it.each([
  ["0 allowance -> approve", 0n, "approve"],
  ["smaller allowance -> revoke", 50n, "revoke"],
  ["larger allowance -> revoke", 250n, "revoke"],
  ["exact allowance -> pay", 100n, "pay"],
] as const)(
  "selects the exact single-invoice action for %s",
  async (_label, allowanceValue, expectedAction) => {
    rpc.readContract.mockImplementation(async ({ functionName }) =>
      functionName === "allowance" ? allowanceValue : 500n,
    );
    rpc.simulate.mockResolvedValue(80_000n);
    const { result } = renderHook(() =>
      useInvoice(config, 1n, config.payer, 0),
    );
    await waitFor(() =>
      expect(result.current?.data?.action).toBe(expectedAction),
    );
    expect(rpc.simulate).toHaveBeenLastCalledWith(config, config.payer, {
      kind: expectedAction,
      id: 1n,
    });
  },
);
