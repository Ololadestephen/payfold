// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  encodeAbiParameters,
  encodeEventTopics,
  erc20Abi,
  zeroAddress,
  type Address,
  type EIP1193Provider,
  type TransactionReceipt,
} from "viem";
import { installDialogShim } from "../dom";
import { config } from "../localFixture";
import { BuyCompute } from "../../src/team/BuyCompute";
import { WalletContext } from "../../src/contributor/portfolio/WalletContext";
import { budgetInHype } from "../../src/team/purchase";
import {
  pendingPurchase,
  submitPurchase,
} from "../../src/team/purchaseJournal";
import {
  conversionCompute,
  conversionUsdc,
} from "../../src/network/conversionRoute";
import { transferDelta } from "../../src/network/swapChecks";
import {
  encodeAttempt,
  purchaseKey,
  requireIdleWallet,
} from "../../src/settlement/journal";

afterEach(() => {
  cleanup();
  localStorage.clear();
});
const account = {
  address: config.payer,
  name: "Browser wallet",
  local: false as const,
  provider: { request: vi.fn() } as unknown as EIP1193Provider,
};
const entry = {
  blockHash: config.deploymentBlockHash,
  blockNumber: 11n,
  nonce: 2,
  value: 1000n,
  floor: 99n,
  deadline: 123n,
};
const sampleUsdc = 660254n;
const key = purchaseKey(config, account.address);

it("rounds HYPE down to the last wei and rejects unavailable rates", () => {
  const spend = budgetInHype(10000n, sampleUsdc);
  const limit = 100_000_000n * 10n ** 16n;
  expect(spend * sampleUsdc).toBeLessThanOrEqual(limit);
  expect((spend + 1n) * sampleUsdc).toBeGreaterThan(limit);
  expect(() => budgetInHype(1n, 0n)).toThrow("unavailable");
  expect(() => budgetInHype(0n, sampleUsdc)).toThrow();
});

it("counts only the signer's net Compute credit", () => {
  function transfer(
    address: Address,
    from: Address,
    to: Address,
    value: bigint,
  ) {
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
  const logs = [
    transfer(conversionCompute, zeroAddress, config.payer, 110n),
    transfer(conversionCompute, config.payer, config.recipient, 10n),
    transfer(conversionUsdc, zeroAddress, config.payer, 150n),
    transfer(conversionCompute, zeroAddress, config.recipient, 20n),
  ] as TransactionReceipt["logs"];
  expect(transferDelta(logs, config.payer, conversionCompute)).toBe(100n);
});

it("blocks corrupted requests and rejects a second purchase or a disabled gateway before signing", async () => {
  localStorage.setItem(key, encodeAttempt({ ...entry, floor: 0n }));
  expect(() => pendingPurchase(config, account.address)).toThrow(
    "saved purchase",
  );
  expect(() => requireIdleWallet(config, account.address)).toThrow(
    "pending purchase",
  );
  localStorage.setItem(key, encodeAttempt(entry));
  expect(pendingPurchase(config, account.address)).toEqual(entry);
  expect(pendingPurchase(config, config.recipient)).toBeUndefined();
  const quote = {
    ...entry,
    buyer: account.address,
    estimated: 100n,
    sampleUsdc,
    balance: 2000n,
  };
  await expect(submitPurchase(config, account, quote)).rejects.toThrow(
    "pending purchase",
  );
  await expect(
    submitPurchase({ ...config, computePurchases: false }, account, quote),
  ).rejects.toThrow("disabled");
  expect(account.provider.request).not.toHaveBeenCalled();
});

it("reopens a lost broadcast in recovery mode without a new wallet prompt", async () => {
  localStorage.setItem(key, encodeAttempt(entry));
  installDialogShim();
  render(
    <WalletContext.Provider value={{ account, setAccount: vi.fn() }}>
      <BuyCompute config={config} onPurchased={vi.fn()} />
    </WalletContext.Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Buy now" }));
  await screen.findByLabelText("Transaction hash");
  expect(screen.queryByRole("button", { name: "Buy Compute" })).toBeNull();
  expect(account.provider.request).not.toHaveBeenCalled();
});
