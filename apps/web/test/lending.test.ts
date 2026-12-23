import {
  decodeFunctionData,
  erc20Abi,
  parseEther,
  encodeFunctionData,
  encodeEventTopics,
  toHex,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { lendingCall, settledAmount } from "../src/lending/history";
import { expect, it } from "vitest";
import { position, maximum, validate, ceiling } from "../src/lending/position";
import { buildCall, nextStep } from "../src/lending/trade";
import { blue, core, usdc } from "../src/lending/market";
import { config } from "./localFixture";

const market = [
  100000000n,
  100000000000000n,
  15000000n,
  15000000000000n,
  100n,
  0n,
] as const;
const shares = [100000000000000n, 15000000000000n, parseEther("1")] as const;
const state = {
  ...position(market, shares, 0n, 100n),
  cash: 25000000n,
  tokens: parseEther("1"),
  cashApproval: 0n,
  tokenApproval: 0n,
  block: 1n,
  timestamp: 100n,
};
it("leaves headroom at the liquidation threshold and limits withdrawals to free cash", () => {
  expect(state.limit).toBe(19250000n);
  expect(maximum(state, "Borrow")).toBe(4249999n);
  expect(maximum(state, "Withdraw")).toBe(85000000n);
  expect(() => validate(state, "Borrow", 4250000n)).toThrow();
  expect(() => validate(state, "Release", state.collateral)).toThrow();
  const free = maximum(state, "Release");
  expect(ceiling(state.collateral - free)).toBeGreaterThan(state.debt);
  expect(ceiling(state.collateral - free - 1n)).toBeLessThanOrEqual(state.debt);
});
it("accrues loans and rounds lender and borrower shares in opposite directions", () => {
  const later = position(market, shares, 500000000n, 86500n);
  expect(later.debt).toBeGreaterThan(state.debt);
  expect(later.supply).toBeGreaterThan(state.supply);
  expect(later.liquidity).toBe(state.liquidity);
  expect(later.total - later.supply).toBe(1n);
  expect(() => position(market, shares, 0n, 99n)).toThrow();
});
it("requires exact approval to the core and can revoke a mismatched amount", () => {
  const call = buildCall(
    config.address,
    config.payer,
    state,
    "Supply",
    5000000n,
    "Approve",
  );
  expect(call.to).toBe(usdc);
  expect(decodeFunctionData({ abi: erc20Abi, data: call.data }).args).toEqual([
    core,
    5000000n,
  ]);
  const approved = { ...state, cashApproval: 5000000n };
  expect(nextStep(approved, "Supply", 4000000n)).toBe("Revoke");
  expect(() =>
    buildCall(
      config.address,
      config.payer,
      approved,
      "Supply",
      4000000n,
      "Confirm",
    ),
  ).toThrow();
  const revoke = buildCall(
    config.address,
    config.payer,
    approved,
    "Supply",
    0n,
    "Revoke",
  );
  expect(decodeFunctionData({ abi: erc20Abi, data: revoke.data }).args).toEqual(
    [core, 0n],
  );
});
it("uses shares for full repayment and assets for partial repayment", () => {
  for (const n of [state.debt, 5000000n]) {
    const call = buildCall(
      config.address,
      config.recipient,
      { ...state, cashApproval: n },
      "Repay",
      n,
      "Confirm",
    );
    const { args } = decodeFunctionData({ abi: blue, data: call.data });
    expect(args.slice(1, 4)).toEqual(
      n === state.debt
        ? [0n, state.borrowShares, config.recipient]
        : [n, 0n, config.recipient],
    );
  }
});

it("recognizes only the configured market and its own approval spender", () => {
  const tx = (to: Address, input: Hex) => ({ from: config.payer, to, input });
  const supply = buildCall(
    config.address,
    config.payer,
    { ...state, cashApproval: 5000000n },
    "Supply",
    5000000n,
    "Confirm",
  );
  expect(lendingCall(tx(core, supply.data), config.address)?.category).toBe(
    "Earn",
  );
  expect(lendingCall(tx(core, supply.data), config.recipient)).toBeUndefined();
  for (const spender of [core, config.recipient] as const) {
    const input = encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [spender, 5000000n],
    });
    expect(lendingCall(tx(usdc, input), config.address)?.category).toBe(
      spender === core ? "Approvals" : undefined,
    );
  }
});
it("reads the settled repayment from the transfer and ignores allowance changes", () => {
  const operation = {
    category: "Borrow",
    action: "Repay loan",
    token: usdc,
    incoming: false,
  } as const;
  const transfer = {
    address: usdc,
    topics: encodeEventTopics({
      abi: erc20Abi,
      eventName: "Transfer",
      args: { from: config.payer, to: core },
    }),
    data: toHex(12000353n, { size: 32 }),
  };
  const approval = {
    address: usdc,
    topics: encodeEventTopics({
      abi: erc20Abi,
      eventName: "Approval",
      args: { owner: config.payer, spender: core },
    }),
    data: toHex(0n, { size: 32 }),
  };
  const receipt = {
    status: "success",
    from: config.payer,
    logs: [approval, transfer],
  } as TransactionReceipt;
  expect(settledAmount(operation, receipt)).toBe("12.000353 USDC");
  expect(
    settledAmount(operation, { ...receipt, status: "reverted" }),
  ).toBeUndefined();
  expect(() =>
    settledAmount(operation, { ...receipt, from: config.recipient }),
  ).toThrow();
});

it("checks the exact Payfold approval without a Morpho oracle", () => {
  const tx = {
    from: config.payer,
    to: usdc,
    input: encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [config.address, 1000000n],
    }),
  } as const;
  const op = lendingCall(tx, undefined, config.address);
  expect(op?.category).toBe("Approvals");
  expect(lendingCall(tx, undefined, config.recipient)).toBeUndefined();
  const receipt = (spender: Address) =>
    ({
      from: config.payer,
      status: "success",
      logs: [
        {
          address: usdc,
          topics: encodeEventTopics({
            abi: erc20Abi,
            eventName: "Approval",
            args: { owner: config.payer, spender },
          }),
          data: toHex(1000000n, { size: 32 }),
        },
      ],
    }) as unknown as TransactionReceipt;
  expect(settledAmount(op!, receipt(config.address))).toBe("1 USDC");
  expect(() => settledAmount(op!, receipt(core))).toThrow(/matching/);
});
