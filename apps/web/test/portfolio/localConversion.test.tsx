// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  erc20Abi,
  numberToHex,
  type Address,
  type EIP1193Provider,
  type Hex,
  type TransactionReceipt,
} from "viem";
import type { Account } from "../../src/account";
import { ConversionAction } from "../../src/contributor/portfolio/ConversionAction";
import {
  pendingConversion,
  submitConversion,
} from "../../src/contributor/portfolio/conversionJournal";
import * as localConversion from "../../src/contributor/portfolio/localConversion";
import { conversionDelivery } from "../../src/contributor/portfolio/localConversion";
import { client, LOCAL_CHAIN_ID } from "../../src/network/local";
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
  vi.restoreAllMocks();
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

test("submitConversion revalidates across harmless block advancement and rejects changed approvals", async () => {
  const holder = config.payer;
  const oldHash = ("0x" + "11".repeat(32)) as Hex;
  const newHash = ("0x" + "22".repeat(32)) as Hex;
  const txHash = ("0x" + "aa".repeat(32)) as Hex;
  const shares = 40_000_000_000_000_000n;
  const review: localConversion.ConversionReview = {
    step: { kind: "approve", shares },
    state: {
      block: 100n,
      hash: oldHash,
      timestamp: 1000n,
      balance: shares,
      allowed: 0n,
      granted: 0n,
      expiry: 0,
    },
    gas: 50_000n,
  };

  let freshAllowed = 0n;
  vi.spyOn(client, "getBlock").mockImplementation(
    async () =>
      ({
        number: 103n,
        hash: newHash,
        timestamp: 1006n,
      }) as Awaited<ReturnType<typeof client.getBlock>>,
  );
  vi.spyOn(client, "getTransactionCount").mockResolvedValue(3);
  vi.spyOn(localConversion, "conversionStateAt").mockImplementation(async () => ({
    block: 103n,
    hash: newHash,
    timestamp: 1006n,
    balance: shares,
    allowed: freshAllowed,
    granted: 0n,
    expiry: 0,
  }));
  vi.spyOn(localConversion, "simulateConversionStep").mockResolvedValue(55_000n);

  const sendTx = vi.fn(async () => txHash);
  const provider = {
    request: vi.fn(
      async ({
        method,
        params,
      }: {
        method: string;
        params?: readonly unknown[];
      }) => {
        if (method === "eth_chainId") return numberToHex(LOCAL_CHAIN_ID);
        if (method === "eth_accounts") return [holder];
        if (method === "eth_getBlockByNumber") {
          const requested = params?.[0];
          if (requested === numberToHex(BigInt(config.deploymentBlock)))
            return { hash: config.deploymentBlockHash };
          return { hash: newHash };
        }
        if (method === "eth_sendTransaction") return sendTx();
        throw Error("Unexpected method: " + method);
      },
    ),
  } as unknown as EIP1193Provider;
  const account: Account = {
    address: holder,
    name: "Browser wallet",
    local: false,
    provider,
  };

  await submitConversion(config, account, holder, review);
  expect(sendTx).toHaveBeenCalledTimes(1);
  expect(pendingConversion(config, holder)).toMatchObject({
    block: 103n,
    blockHash: newHash,
    hash: txHash,
  });

  localStorage.clear();
  freshAllowed = shares;
  await expect(submitConversion(config, account, holder, review)).rejects.toThrow(
    /Balance, approval, or wallet nonce changed/i,
  );
  expect(sendTx).toHaveBeenCalledTimes(1);
});
