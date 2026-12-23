import { MAINNET, receiptWait } from "../network/release";
import {
  encodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  isAddressEqual,
  isHash,
  numberToHex,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import type { Account } from "../account";
import { amount } from "../amounts";
import { compute, usdc, core } from "../lending/market";
import { verifyFork } from "../lending/read";
import { client, SANDBOX, requireCheck, type Config } from "../network/local";
import { transferDelta } from "../network/swapChecks";
import { checkWallet } from "../settlement/transactions";
import {
  attemptKey,
  transferKey,
  requireIdleWallet,
} from "../settlement/journal";

const walletDeclined = 4001;
export type Currency = "Compute" | "USDC";
export const tokenFor = { Compute: compute, USDC: usdc } as const;
export const decimals = { Compute: 18, USDC: 6 };
export function recipient(input: string, owner: Address) {
  const address = input.trim();
  requireCheck(isAddress(address), "Enter a valid Elysium wallet address.");
  const to = getAddress(address);
  requireCheck(
    !([owner, zeroAddress, compute, usdc, core] as Address[]).some((a) =>
      isAddressEqual(a, to),
    ),
    "Choose another receiving wallet.",
  );
  return to;
}
export type Transfer = {
  currency: Currency;
  from: Address;
  to: Address;
  value: bigint;
};
export function exactDelivery(receipt: TransactionReceipt, order: Transfer) {
  const token = tokenFor[order.currency];
  return (
    receipt.status === "success" &&
    !!receipt.to &&
    isAddressEqual(receipt.to, token) &&
    isAddressEqual(receipt.from, order.from) &&
    transferDelta(receipt.logs, order.from, token) === -order.value &&
    transferDelta(receipt.logs, order.to, token) === order.value
  );
}
function call(order: Transfer) {
  return {
    to: tokenFor[order.currency],
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [order.to, order.value],
    }),
  };
}
export async function walletFunds(
  config: Config,
  from: Address,
  currency: Currency,
) {
  const head = await client.getBlock();
  requireCheck(
    !SANDBOX && (config.fixedTerm || config.lendingOracle),
    MAINNET
      ? "Direct transfers are unavailable on this deployment."
      : "Open the local lending fork to make a payment.",
  );
  await verifyFork(config, config.lendingOracle, head.number);
  const balance = await client.readContract({
    address: tokenFor[currency],
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [from],
    blockNumber: head.number,
  });
  return { head, balance };
}
export async function reviewTransfer(
  config: Config,
  from: Address,
  currency: Currency,
  destination: string,
  text: string,
) {
  const to = recipient(destination, from);
  const value = amount(text, decimals[currency]);
  const order = { currency, from, to, value };
  requireIdleWallet(config, from);
  const { head, balance } = await walletFunds(config, from, currency);
  requireCheck(
    value <= balance,
    "Enter an amount within your available " + currency + " balance.",
  );
  const [code, simulation, gas, gasPrice, nativeBalance, nonce] =
    await Promise.all([
      client.getCode({ address: to, blockNumber: head.number }),
      client.simulateContract({
        account: from,
        address: tokenFor[currency],
        abi: erc20Abi,
        functionName: "transfer",
        args: [to, value],
        blockNumber: head.number,
      }),
      client.estimateGas({ account: from, ...call(order) }),
      client.getGasPrice().catch(() => undefined),
      client
        .getBalance({ address: from, blockNumber: head.number })
        .catch(() => undefined),
      client.getTransactionCount({ address: from, blockNumber: head.number }),
    ]);
  requireCheck(
    !code || code === "0x",
    "Use a personal receiving address. Contract destinations are unsupported in this pilot.",
  );
  requireCheck(simulation.result, "The token refused this transfer.");
  const gasLimit = gas + gas / 5n;
  const estimatedFee =
    gasPrice !== undefined ? gasLimit * gasPrice : undefined;
  return {
    order,
    gas,
    gasPrice,
    estimatedFee,
    nativeBalance,
    nonce,
    block: head.number.toString(),
    anchor: head.hash,
  };
}
type Review = Awaited<ReturnType<typeof reviewTransfer>>;
type Saved = {
  block: string;
  anchor: Hex;
  nonce: number;
  order: Omit<Transfer, "value"> & { value: string };
  hash?: Hex;
};
export function pendingTransfer(
  config: Config,
  from: Address,
): Saved | undefined {
  const raw = localStorage.getItem(transferKey(config, from));
  if (!raw) return;
  try {
    const data: Saved = JSON.parse(raw);
    return decodeSaved(data, config, from);
  } catch {
    throw Error(
      "The saved transfer is unreadable. Check your wallet activity before sending again.",
    );
  }
}
function decodeSaved(data: Saved, config: Config, from: Address): Saved {
  const { order } = data;
  requireCheck(
    typeof data.block === "string" &&
      /^\d{1,20}$/.test(data.block) &&
      data.nonce >= 0 &&
      typeof order.value === "string" &&
      isAddress(order.from),
    "Invalid saved transfer.",
  );
  requireCheck(
    (order.currency === "Compute" || order.currency === "USDC") &&
      isAddressEqual(from, order.from) &&
      recipient(order.to, from) === order.to &&
      /^[1-9]\d{0,77}$/.test(order.value) &&
      isHash(data.anchor) &&
      BigInt(data.block) >= BigInt(config.deploymentBlock) &&
      Number.isSafeInteger(data.nonce) &&
      (data.hash === undefined ||
        (isHash(data.hash) && data.hash !== zeroHash)),
    "Check your earlier payment in wallet activity.",
  );
  return data;
}
export async function submitTransfer(
  config: Config,
  account: Account,
  review: Review,
) {
  const { order, gas, ...context } = review;
  const from = account.address;
  const key = transferKey(config, from);
  async function send() {
    requireIdleWallet(config, from);
    requireCheck(
      isAddressEqual(from, order.from) &&
        !SANDBOX &&
        (config.fixedTerm || config.lendingOracle),
      "Check your wallet and network.",
    );
    await checkWallet(config, account.provider, from);
    const [head, nonce] = await Promise.all([
      client.getBlock(),
      client.getTransactionCount({ address: from, blockTag: "pending" }),
    ]);
    requireCheck(
      head.hash === context.anchor && nonce === context.nonce,
      "The block or account changed. Review again.",
    );
    const saved: Saved = {
      block: context.block,
      anchor: context.anchor,
      nonce: context.nonce,
      order: { ...order, value: order.value.toString() },
    };
    localStorage.setItem(key, JSON.stringify(saved));
    let hash;
    try {
      hash = await account.provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from,
            ...call(order),
            nonce: numberToHex(nonce),
            gas: numberToHex(gas + gas / 5n),
          },
        ],
      });
    } catch (e) {
      if (
        e &&
        typeof e === "object" &&
        "code" in e &&
        e.code === walletDeclined
      ) {
        localStorage.removeItem(key);
        throw Error("You canceled the transfer.");
      }
    }
    requireCheck(
      hash && isHash(hash) && hash !== zeroHash,
      "Check your wallet activity for the transfer hash before trying again.",
    );
    localStorage.setItem(key, JSON.stringify({ ...saved, hash }));
    return hash;
  }
  if (!navigator.locks) return send();
  return navigator.locks.request(
    attemptKey(config, from),
    { ifAvailable: true },
    (lock) => {
      requireCheck(lock, "Another wallet request is open.");
      return send();
    },
  );
}
function verificationInput(config: Config, from: Address, supplied?: string) {
  const saved = pendingTransfer(config, from);
  const hash = saved?.hash ?? supplied?.trim();
  requireCheck(
    saved &&
      hash &&
      isHash(hash) &&
      hash !== zeroHash &&
      (config.fixedTerm || config.lendingOracle) &&
      !SANDBOX,
    "Enter the transfer hash from wallet activity.",
  );
  return { saved, hash, oracle: config.lendingOracle };
}
export async function verifyTransfer(
  config: Config,
  from: Address,
  supplied?: string,
) {
  const { saved, hash, oracle } = verificationInput(config, from, supplied);

  const order = { ...saved.order, value: BigInt(saved.order.value) };
  const expected = call(order);
  const receipt = await client.waitForTransactionReceipt({
    hash,
    timeout: 12000,
    ...receiptWait(),
    checkReplacement: false,
  });
  const [tx, block, start] = await Promise.all([
    client.getTransaction({ hash }),
    client.getBlock({ blockNumber: receipt.blockNumber }),
    client.getBlock({ blockNumber: BigInt(saved.block) }),
    verifyFork(config, oracle, receipt.blockNumber),
  ]);
  requireCheck(
    start.hash === saved.anchor &&
      receipt.blockNumber > start.number &&
      block.hash === receipt.blockHash &&
      tx.blockHash === block.hash &&
      tx.hash === hash &&
      receipt.transactionHash === hash &&
      tx.nonce === saved.nonce &&
      tx.value === 0n &&
      isAddressEqual(tx.from, from) &&
      tx.to &&
      isAddressEqual(tx.to, expected.to) &&
      tx.input === expected.data,
    "The transaction doesn’t match this reviewed transfer.",
  );
  requireCheck(
    receipt.status === "reverted" || exactDelivery(receipt, order),
    "We couldn’t verify the exact token delivery.",
  );
  if (pendingTransfer(config, from)?.anchor === saved.anchor)
    localStorage.removeItem(transferKey(config, from));
  return { order, hash, status: receipt.status };
}
