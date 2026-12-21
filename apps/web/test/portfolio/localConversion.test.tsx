// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  erc20Abi,
  type Address,
  type TransactionReceipt,
} from "viem";
import { ConversionAction } from "../../src/contributor/portfolio/ConversionAction";
import { pendingConversion } from "../../src/contributor/portfolio/conversionJournal";
import { conversionDelivery } from "../../src/contributor/portfolio/localConversion";
import {
  conversionCall,
  conversionCompute,
  conversionPermit2,
  conversionPin,
  conversionUsdc,
} from "../../src/network/conversionRoute";
import { conversionKey, encodeAttempt } from "../../src/settlement/journal";
import { config } from "../localFixture";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

test("the older invoice fork does not expose a conversion signing control", () => {
  render(<ConversionAction holder={config.payer} block={conversionPin - 1n} />);
  expect(
    screen.queryByRole("button", { name: "Connect browser wallet" }),
  ).toBeNull();
});

test("Compute approval targets Permit2 and approves exactly the reviewed shares", () => {
  const shares = 40_000_000_000_000_000n;
  const call = conversionCall({ kind: "approve", shares });
  expect(call.to).toBe(conversionCompute);
  expect(decodeFunctionData({ abi: erc20Abi, data: call.data })).toEqual({
    functionName: "approve",
    args: [conversionPermit2, shares],
  });
});

test("malformed storage blocks recovery and rejects a nonzero revocation", () => {
  const key = conversionKey(config, config.payer);
  localStorage.setItem(key, "{");
  expect(() => pendingConversion(config, config.payer)).toThrow(
    "Saved conversion could not be read",
  );
  const origin = {
    block: 11n,
    blockHash: config.deploymentBlockHash,
    nonce: 0,
  };
  localStorage.setItem(
    key,
    encodeAttempt({ ...origin, step: { kind: "revoke", shares: 1n } }),
  );
  expect(() => pendingConversion(config, config.payer)).toThrow(
    "Saved conversion could not be read",
  );
  localStorage.setItem(
    key,
    encodeAttempt({ ...origin, step: { kind: "revoke", shares: 0n } }),
  );
  expect(pendingConversion(config, config.payer)?.step).toEqual({
    kind: "revoke",
    shares: 0n,
  });
});

function transfer(address: Address, from: Address, to: Address, value: bigint) {
  return {
    address,
    topics: encodeEventTopics({
      abi: erc20Abi,
      eventName: "Transfer",
      args: { from, to },
    }),
    data: encodeAbiParameters([{ type: "uint256" }], [value]),
  };
}

test("a receipt requires the exact Compute debit and net USDC credit to the signer", () => {
  const holder = config.payer;
  const pool = config.recipient;
  const logs = [
    transfer(conversionCompute, holder, pool, 10n),
    transfer(conversionUsdc, pool, holder, 110n),
    transfer(conversionUsdc, holder, pool, 10n),
    transfer(conversionUsdc, pool, config.address, 1_000n),
  ];
  const receipt = { logs } as unknown as TransactionReceipt;
  expect(conversionDelivery(receipt, holder, 10n, 100n)).toBe(100n);
  expect(() => conversionDelivery(receipt, holder, 10n, 101n)).toThrow(
    "USDC credit",
  );
  expect(() => conversionDelivery(receipt, holder, 11n, 100n)).toThrow(
    "Compute debit",
  );
});
