import {
  MAINNET,
  boundedGas,
  confirmPublicInclusion,
  feeLimits,
  receiptWait,
} from "../network/release";
import {
  decodeFunctionResult,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  isAddressEqual,
  isHash,
  numberToHex,
  parseEventLogs,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { abi } from "../abi";
import type { Account } from "../account";
import { amount, display } from "../amounts";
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
export type TransferStep = "approve" | "revoke" | "send";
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
  nativeGift?: bigint;
};

export function exactDelivery(
  receipt: TransactionReceipt,
  order: Transfer,
  payfoldAddress?: Address,
) {
  const token = tokenFor[order.currency];
  const gift = order.nativeGift ?? 0n;
  const baseTokens =
    receipt.status === "success" &&
    !!receipt.to &&
    isAddressEqual(receipt.from, order.from) &&
    transferDelta(receipt.logs, order.from, token) === -order.value &&
    transferDelta(receipt.logs, order.to, token) === order.value;
  if (!baseTokens) return false;
  if (gift === 0n && isAddressEqual(receipt.to!, token)) return true;
  if (
    order.currency === "Compute" &&
    payfoldAddress &&
    isAddressEqual(receipt.to!, payfoldAddress)
  ) {
    const events = parseEventLogs({
      abi,
      eventName: "DirectPayment",
      logs: receipt.logs.filter((log) =>
        isAddressEqual(log.address, payfoldAddress),
      ),
    });
    const ev = events[0]?.args;
    return (
      events.length === 1 &&
      isAddressEqual(ev.sender, order.from) &&
      isAddressEqual(ev.recipient, order.to) &&
      ev.shares === order.value &&
      ev.nativeGift === gift
    );
  }
  return false;
}

function transferCall(
  config: Config,
  order: Transfer,
  step: TransferStep,
): { to: Address; data: Hex; value: bigint } {
  const gift = order.nativeGift ?? 0n;
  if (order.currency === "Compute" && gift > 0n) {
    if (step === "approve" || step === "revoke") {
      return {
        to: compute,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: "approve",
          args: [config.address, step === "approve" ? order.value : 0n],
        }),
        value: 0n,
      };
    }
    return {
      to: config.address,
      data: encodeFunctionData({
        abi,
        functionName: "sendCompute",
        args: [order.to, order.value, gift],
      }),
      value: gift,
    };
  }
  return {
    to: tokenFor[order.currency],
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [order.to, order.value],
    }),
    value: 0n,
  };
}

export async function walletFunds(
  config: Config,
  from: Address,
  currency: Currency,
  to?: Address,
) {
  const head = await client.getBlock();
  requireCheck(
    !SANDBOX && (config.fixedTerm || config.lendingOracle),
    MAINNET
      ? "Direct transfers are unavailable on this deployment."
      : "Open the local lending fork to make a payment.",
  );
  const [, balance, recipientBalance, gasPrice] = await Promise.all([
    verifyFork(config, config.lendingOracle, head.number),
    client.readContract({
      address: tokenFor[currency],
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [from],
      blockNumber: head.number,
    }),
    to
      ? client
          .getBalance({ address: to, blockNumber: head.number })
          .catch(() => undefined)
      : Promise.resolve(undefined),
    to ? client.getGasPrice().catch(() => undefined) : Promise.resolve(undefined),
  ]);
  return { head, balance, recipientBalance, gasPrice };
}

async function evaluateTransfer(
  config: Config,
  order: Transfer,
  head: { number: bigint; hash: Hex },
) {
  requireCheck(
    isHash(head.hash) && head.hash !== zeroHash,
    "Invalid block. Review again.",
  );
  const { currency, from, to, value } = order;
  const gift = order.nativeGift ?? 0n;
  const [, balance, allowance, code, gasPrice, nativeBalance, nonce] =
    await Promise.all([
      verifyFork(config, config.lendingOracle, head.number),
      client.readContract({
        address: tokenFor[currency],
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [from],
        blockNumber: head.number,
      }),
      currency === "Compute" && gift > 0n
        ? client.readContract({
            address: compute,
            abi: erc20Abi,
            functionName: "allowance",
            args: [from, config.address],
            blockNumber: head.number,
          })
        : Promise.resolve(0n),
      client.getCode({ address: to, blockNumber: head.number }),
      client.getGasPrice().catch(() => undefined),
      client
        .getBalance({ address: from, blockNumber: head.number })
        .catch(() => undefined),
      client.getTransactionCount({ address: from, blockNumber: head.number }),
    ]);
  requireCheck(
    value <= balance,
    "Enter an amount within your available " + currency + " balance.",
  );
  const step: TransferStep =
    currency === "Compute" && gift > 0n
      ? allowance === value
        ? "send"
        : allowance === 0n
          ? "approve"
          : "revoke"
      : "send";
  const txCall = transferCall(config, order, step);
  requireCheck(
    !code || code === "0x",
    "Use a personal receiving address. Contract destinations are unsupported in this pilot.",
  );
  if (step === "send" && gift > 0n) {
    requireCheck(
      nativeBalance === undefined || nativeBalance >= gift,
      `You need at least ${display(gift)} HYPE plus network fees to include this gas gift.`,
    );
  }
  const simRequest = {
    account: from,
    to: txCall.to,
    data: txCall.data,
    ...(txCall.value > 0n ? { value: txCall.value } : {}),
    blockNumber: head.number,
  };
  const [{ data: simData }, gasOutcome] = await Promise.all([
    client.call(simRequest),
    client.estimateGas(simRequest).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    ),
  ]);
  if (step === "approve" || step === "revoke") {
    requireCheck(
      simData &&
        decodeFunctionResult({
          abi: erc20Abi,
          functionName: "approve",
          data: simData,
        }),
      "Compute approval simulation failed.",
    );
  } else if (gift === 0n) {
    requireCheck(
      simData &&
        decodeFunctionResult({
          abi: erc20Abi,
          functionName: "transfer",
          data: simData,
        }),
      "The token refused this transfer.",
    );
  }
  if (!gasOutcome.ok) throw gasOutcome.error;
  const gas = gasOutcome.value;
  const gasLimit = gas + gas / 5n;
  const estimatedFee =
    gasPrice !== undefined ? gasLimit * gasPrice : undefined;
  const totalNativeNeeded =
    estimatedFee !== undefined ? gift + estimatedFee : undefined;
  if (
    nativeBalance !== undefined &&
    estimatedFee !== undefined &&
    nativeBalance < (step === "send" ? gift + estimatedFee : estimatedFee)
  ) {
    throw Error(
      nativeBalance === 0n
        ? "You need HYPE on Elysium to cover network fees for this transaction."
        : `Your wallet has ${display(nativeBalance)} HYPE, which is below the estimated ${display(step === "send" ? gift + estimatedFee : estimatedFee)} HYPE needed.`,
    );
  }
  if (
    step !== "send" &&
    gift > 0n &&
    nativeBalance !== undefined &&
    totalNativeNeeded !== undefined &&
    nativeBalance < totalNativeNeeded
  ) {
    throw Error(
      `Your wallet has ${display(nativeBalance)} HYPE, which won’t cover the ${display(gift)} HYPE gift plus network fees. Lower or remove the gift before approving.`,
    );
  }
  if (MAINNET && gasPrice !== undefined) {
    boundedGas(gas, gasPrice, feeLimits());
  }
  return {
    step,
    allowance,
    gas,
    gasPrice,
    estimatedFee,
    nativeBalance,
    nonce,
  };
}

export async function reviewTransfer(
  config: Config,
  from: Address,
  currency: Currency,
  destination: string,
  text: string,
  nativeGift = 0n,
) {
  const to = recipient(destination, from);
  requireCheck(
    !isAddressEqual(to, config.address),
    "Choose another receiving wallet.",
  );
  requireCheck(
    nativeGift >= 0n && (currency === "Compute" || nativeGift === 0n),
    "Optional HYPE gas gifts are supported with Compute payments only.",
  );
  const value = amount(text, decimals[currency]);
  const order: Transfer = {
    currency,
    from,
    to,
    value,
    ...(nativeGift > 0n ? { nativeGift } : {}),
  };
  requireIdleWallet(config, from);
  requireCheck(
    !SANDBOX && (config.fixedTerm || config.lendingOracle),
    MAINNET
      ? "Direct transfers are unavailable on this deployment."
      : "Open the local lending fork to make a payment.",
  );
  const head = await client.getBlock();
  const checked = await evaluateTransfer(config, order, head);
  return {
    order,
    ...checked,
    block: head.number.toString(),
    anchor: head.hash,
  };
}

type Review = Awaited<ReturnType<typeof reviewTransfer>>;
type Saved = {
  block: string;
  anchor: Hex;
  nonce: number;
  step?: TransferStep;
  order: Omit<Transfer, "value" | "nativeGift"> & {
    value: string;
    nativeGift?: string;
  };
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
      (order.nativeGift === undefined ||
        /^(?:0|[1-9]\d{0,77})$/.test(order.nativeGift)) &&
      (data.step === undefined ||
        data.step === "approve" ||
        data.step === "revoke" ||
        data.step === "send") &&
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
  const { order, step, ...context } = review;
  const from = account.address;
  const key = transferKey(config, from);
  const txCall = transferCall(config, order, step);
  async function send() {
    requireIdleWallet(config, from);
    requireCheck(
      isAddressEqual(from, order.from) &&
        !SANDBOX &&
        (config.fixedTerm || config.lendingOracle),
      "Check your wallet and network.",
    );
    await checkWallet(config, account.provider, from);
    const [head, pendingNonce] = await Promise.all([
      client.getBlock(),
      client.getTransactionCount({ address: from, blockTag: "pending" }),
    ]);
    requireCheck(
      isHash(head.hash) &&
        head.hash !== zeroHash &&
        head.number >= BigInt(context.block) &&
        pendingNonce === context.nonce,
      "The block or account changed. Review again.",
    );
    let activeGas = context.gas;
    let activeBlock = context.block;
    let activeAnchor = context.anchor;
    if (head.hash !== context.anchor) {
      const latest = await evaluateTransfer(config, order, head);
      requireCheck(
        latest.nonce === context.nonce &&
          latest.step === step &&
          latest.allowance === context.allowance,
        "Your balance, approval, or account activity changed. Review again.",
      );
      if (
        context.estimatedFee !== undefined &&
        latest.estimatedFee !== undefined &&
        latest.estimatedFee > (context.estimatedFee * 3n) / 2n
      ) {
        throw Error("Estimated network fees increased. Review again.");
      }
      activeGas = latest.gas;
      activeBlock = head.number.toString();
      activeAnchor = head.hash;
    }
    const saved: Saved = {
      block: activeBlock,
      anchor: activeAnchor,
      nonce: context.nonce,
      step,
      order: {
        currency: order.currency,
        from: order.from,
        to: order.to,
        value: order.value.toString(),
        ...(order.nativeGift && order.nativeGift > 0n
          ? { nativeGift: order.nativeGift.toString() }
          : {}),
      },
    };
    localStorage.setItem(key, JSON.stringify(saved));
    let hash;
    try {
      hash = await account.provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from,
            to: txCall.to,
            data: txCall.data,
            ...(txCall.value > 0n ? { value: numberToHex(txCall.value) } : {}),
            nonce: numberToHex(pendingNonce),
            gas: numberToHex(activeGas + activeGas / 5n),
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
  const step: TransferStep = saved.step ?? "send";
  const order: Transfer = {
    currency: saved.order.currency,
    from: saved.order.from,
    to: saved.order.to,
    value: BigInt(saved.order.value),
    ...(saved.order.nativeGift
      ? { nativeGift: BigInt(saved.order.nativeGift) }
      : {}),
  };
  const expected = transferCall(config, order, step);
  const receipt = await client.waitForTransactionReceipt({
    hash,
    timeout: 12000,
    ...receiptWait(),
    checkReplacement: false,
  });
  const [tx, block, start, inclusion] = await Promise.all([
    client.getTransaction({ hash }),
    client.getBlock({ blockNumber: receipt.blockNumber }),
    client.getBlock({ blockNumber: BigInt(saved.block) }),
    MAINNET
      ? confirmPublicInclusion(receipt.blockNumber, receipt.blockHash)
      : Promise.resolve({ finalized: true }),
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
      tx.value === expected.value &&
      isAddressEqual(tx.from, from) &&
      tx.to &&
      isAddressEqual(tx.to, expected.to) &&
      tx.input === expected.data,
    "The transaction doesn’t match this reviewed transfer.",
  );
  if (step === "send") {
    requireCheck(
      receipt.status === "reverted" ||
        exactDelivery(receipt, order, config.address),
      "We couldn’t verify the exact token delivery.",
    );
  }
  if (pendingTransfer(config, from)?.anchor === saved.anchor)
    localStorage.removeItem(transferKey(config, from));
  return {
    order,
    step,
    hash,
    status: receipt.status,
    finalized: inclusion.finalized,
  };
}
