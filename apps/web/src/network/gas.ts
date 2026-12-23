import type { Address } from "viem";
import { display } from "../amounts";
import { client } from "./local";

export type GasStatus =
  | { kind: "ok"; balance: bigint; required?: bigint }
  | { kind: "zero"; balance: 0n; required?: bigint }
  | { kind: "insufficient"; balance: bigint; required: bigint }
  | { kind: "unavailable" };

export function evaluateGas(
  balance: bigint | undefined,
  required?: bigint,
): GasStatus {
  if (balance === undefined) return { kind: "unavailable" };
  if (balance === 0n) return { kind: "zero", balance: 0n, required };
  if (required !== undefined && balance < required) {
    return { kind: "insufficient", balance, required };
  }
  return { kind: "ok", balance, required };
}

export function estimatedTxFee(gas: bigint, gasPrice: bigint): bigint {
  return ((gas * 12n + 9n) / 10n) * gasPrice;
}

export async function readNativeBalance(
  address: Address,
  blockNumber?: bigint,
): Promise<bigint | undefined> {
  if (typeof client.getBalance !== "function") return undefined;
  try {
    return await client.getBalance(
      blockNumber !== undefined ? { address, blockNumber } : { address },
    );
  } catch {
    return undefined;
  }
}

export async function readGasPrice(): Promise<bigint | undefined> {
  if (typeof client.getGasPrice !== "function") return undefined;
  try {
    return await client.getGasPrice();
  } catch {
    return undefined;
  }
}

export async function checkNativeFeeFunds(
  account: Address,
  gas: bigint,
  value = 0n,
  blockNumber?: bigint,
): Promise<{
  balance?: bigint;
  gasPrice?: bigint;
  estimatedFee?: bigint;
  required?: bigint;
  status: GasStatus;
}> {
  const [balance, gasPrice] = await Promise.all([
    readNativeBalance(account, blockNumber),
    readGasPrice(),
  ]);
  const estimatedFee =
    gasPrice !== undefined && gas > 0n
      ? estimatedTxFee(gas, gasPrice)
      : undefined;
  const required =
    estimatedFee !== undefined ? value + estimatedFee : value > 0n ? value : undefined;
  return {
    balance,
    gasPrice,
    estimatedFee,
    required,
    status: evaluateGas(balance, required),
  };
}

export function assertSufficientGas(status: GasStatus) {
  if (status.kind === "zero") {
    throw Error(
      "You need a little HYPE on Elysium to cover network fees for this transaction.",
    );
  }
  if (status.kind === "insufficient") {
    throw Error(
      `Your wallet has ${display(status.balance)} HYPE, which is below the estimated ${display(status.required)} HYPE needed for this transaction.`,
    );
  }
}
