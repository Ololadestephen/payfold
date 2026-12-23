import {
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  maxUint256,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { abi } from "../abi";
import {
  client,
  compute,
  preview,
  readInvoice,
  verifyReceipt,
  type Config,
} from "../network/protocol";
import {
  positive,
  sameTerms,
  validTerms,
  type Terms,
  type Call,
} from "./actions";

export type BatchItem = {
  id: bigint;
  recipient: Address;
  terms: Terms;
  nativeGift?: bigint;
};
export type BatchAction = {
  kind: "batch";
  items: BatchItem[];
  total: bigint;
  allowed: bigint;
};

export function batchTotalGifts(items: readonly BatchItem[]) {
  return items.reduce((sum, item) => sum + (item.nativeGift ?? 0n), 0n);
}

export function batchStep({ total, allowed }: BatchAction) {
  return allowed === total ? "pay" : allowed === 0n ? "approve" : "revoke";
}

function hasInvalidItem(items: BatchItem[], account: Address) {
  return items.some(
    ({ id, recipient, terms, nativeGift }, i) =>
      !positive(id) ||
      (i > 0 && id <= items[i - 1].id) ||
      !validTerms(terms) ||
      (nativeGift !== undefined &&
        (typeof nativeGift !== "bigint" ||
          nativeGift < 0n ||
          nativeGift > maxUint256)) ||
      isAddressEqual(recipient, zeroAddress) ||
      isAddressEqual(recipient, account) ||
      (terms.expectedPayer !== zeroAddress &&
        !isAddressEqual(terms.expectedPayer, account)),
  );
}

export function batchCall(
  config: Config,
  account: Address,
  action: BatchAction,
): Call {
  const { items, total, allowed } = action;
  if (
    !Array.isArray(items) ||
    items.length < 2 ||
    items.length > 12 ||
    !positive(total) ||
    total === maxUint256 ||
    !(allowed === 0n || positive(allowed)) ||
    hasInvalidItem(items, account) ||
    items.reduce((sum, item) => sum + item.terms.shares, 0n) !== total
  )
    throw Error("Check the selected invoices, payer and total again.");
  const step = batchStep(action);
  if (step === "pay") {
    const totalGifts = batchTotalGifts(items);
    if (totalGifts > maxUint256) throw Error("Total HYPE gift is too large.");
    if (totalGifts > 0n) {
      return {
        to: config.address,
        data: encodeFunctionData({
          abi,
          functionName: "payBatchWithGas",
          args: [
            items.map(({ id }) => id),
            total,
            items.map(({ nativeGift }) => nativeGift ?? 0n),
          ],
        }),
        value: totalGifts,
      };
    }
    return {
      to: config.address,
      data: encodeFunctionData({
        abi,
        functionName: "payBatch",
        args: [items.map(({ id }) => id), total],
      }),
    };
  }
  return {
    to: compute,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [config.address, step === "approve" ? total : 0n],
    }),
  };
}

export function batchAllowance(
  config: Config,
  account: Address,
  blockNumber: bigint,
) {
  return client.readContract({
    abi: erc20Abi,
    address: compute,
    functionName: "allowance",
    args: [account, config.address],
    blockNumber,
  });
}

async function checkedItem(config: Config, item: BatchItem, block: bigint) {
  const current = await readInvoice(config, item.id, block);
  if (
    !sameTerms(current.terms, item.terms) ||
    !isAddressEqual(current.recipient, item.recipient)
  )
    throw Error("Invoice details changed. Refresh and review again.");
  return current;
}

export async function prepareBatch(
  config: Config,
  account: Address,
  action: BatchAction,
  blockNumber: bigint,
) {
  const call = batchCall(config, account, action);
  const [balance, allowed] = await Promise.all([
    client.readContract({
      address: compute,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [account],
      blockNumber,
    }),
    batchAllowance(config, account, blockNumber),
    ...action.items.map(async (item) => {
      const { status, terms } = await checkedItem(config, item, blockNumber);
      if (status !== 0)
        throw Error(
          "Invoice #" + item.id + " is no longer open. Refresh the list.",
        );
      if (terms.mode === 1) {
        const amounts = await preview(terms.shares, blockNumber);
        if (
          amounts.length !== terms.minimumOut.length ||
          amounts.some((value, i) => value < terms.minimumOut[i])
        )
          throw Error("Invoice #" + item.id + " is below its minimum.");
      }
    }),
  ]);
  if (allowed !== action.allowed)
    throw Error("Your approval changed. Review the batch again.");
  if (balance < action.total)
    throw Error("You need more Compute for these invoices.");
  return call;
}

export async function verifyBatch(
  config: Config,
  account: Address,
  action: BatchAction,
  block: bigint,
  hash?: Hex,
) {
  const receipts = await Promise.all(
    action.items.map(async (item) => {
      const invoice = await checkedItem(config, item, block);
      if (invoice.status !== 1 || !isAddressEqual(invoice.paidBy, account))
        throw Error("Checking batch payment.");
      return verifyReceipt(config, item.id, invoice);
    }),
  );
  const expected = hash ?? receipts[0].hash;
  if (
    !receipts.every(
      (r) => r.hash === expected && r.blockHash === receipts[0].blockHash,
    ) ||
    new Set(receipts.map((r) => r.logIndex)).size !== receipts.length
  )
    throw Error("Checking batch receipts.");
  return expected;
}
