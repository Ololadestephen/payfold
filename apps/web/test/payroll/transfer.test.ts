// @vitest-environment jsdom
import { it, expect, afterEach } from "vitest";
import {
  encodeEventTopics,
  encodeFunctionData,
  erc20Abi,
  toHex,
  zeroAddress,
  type TransactionReceipt,
} from "viem";
import { config } from "../localFixture";
import { compute, usdc } from "../../src/lending/market";
import { lendingCall, settledAmount } from "../../src/lending/history";
import { exactDelivery, recipient } from "../../src/payroll/transfer";
import { requireIdleWallet, transferKey } from "../../src/settlement/journal";
const { payer: from, recipient: to } = config;
afterEach(() => localStorage.clear());
it("checks destinations and prevents retries across payment tools", () => {
  for (const target of [
    zeroAddress,
    compute,
    usdc,
    from,
    "test@example.test",
    "0x",
  ])
    expect(() => recipient(target, from)).toThrow();
  expect(recipient(" " + to, from)).toBe(to);
  localStorage.setItem(transferKey(config, from), "pending");
  expect(() => requireIdleWallet(config, from)).toThrow(/pending transfer/);
});
it.each(["Compute", "USDC"] as const)(
  "checks the exact %s debit and credit",
  (currency) => {
    const token = currency === "Compute" ? compute : usdc;
    const value = 10n ** (currency === "Compute" ? 18n : 6n);
    const order = { from, to, currency, value };
    const log = {
      address: token,
      topics: encodeEventTopics({
        abi: erc20Abi,
        eventName: "Transfer",
        args: { from, to },
      }),
      data: toHex(value, { size: 32 }),
    };
    const receipt = {
      to: token,
      from,
      status: "success",
      logs: [log],
    } as unknown as TransactionReceipt;
    expect(exactDelivery(receipt, order)).toBe(true);
    expect(exactDelivery(receipt, { ...order, to: config.address })).toBe(
      false,
    );
    expect(exactDelivery(receipt, { ...order, value: value + 1n })).toBe(false);
    expect(exactDelivery({ ...receipt, status: "reverted" }, order)).toBe(
      false,
    );
    const input = encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [to, value],
    });
    const op = lendingCall({ from, to: token, input }, config.address)!;
    expect(op.category).toBe("Transfers");
    expect(settledAmount(op, receipt)).toBe("1 " + currency);
    expect(() => settledAmount(op, { ...receipt, logs: [] })).toThrow();
  },
);

it("keeps malformed saved transfers blocked without submitting another request", async () => {
  const { pendingTransfer } = await import("../../src/payroll/transfer");
  for (const raw of ["{", "null", '{"order":{}}']) {
    localStorage.setItem(transferKey(config, from), raw);
    expect(() => pendingTransfer(config, from)).toThrow(/unreadable/);
    expect(() => requireIdleWallet(config, from)).toThrow(/pending transfer/);
  }
});
