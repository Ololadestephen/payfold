import { checkSwapDependencies, transferDelta } from "../../network/swapChecks";
import {
  decodeFunctionResult,
  erc20Abi,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { minimum } from "../../amounts";
import {
  conversionCall,
  conversionCompute,
  conversionPath,
  conversionPermit2,
  conversionPermitAbi,
  conversionPin,
  conversionPinHash,
  conversionQuoteAbi,
  conversionQuoter,
  conversionRouter,
  conversionUsdc,
  maxConversionShares,
  type ConversionStep,
} from "../../network/conversionRoute";
import {
  checkLocalChain,
  checkLocalDeployment,
  client,
  requireCheck,
  type Config,
} from "../../network/local";
import { assertSufficientGas, checkNativeFeeFunds } from "../../network/gas";

async function checkConversionAnchor() {
  const { hash } = await client.getBlock({ blockNumber: conversionPin });
  requireCheck(
    hash === conversionPinHash,
    "Couldn’t verify the Elysium block for this swap.",
  );
}

export async function checkConversionFork(config: Config, block: bigint) {
  requireCheck(
    BigInt(config.deploymentBlock) > conversionPin,
    "This deployment does not support swaps.",
  );
  await Promise.all([
    checkLocalChain(config, block),
    checkLocalDeployment(config, block),
    checkSwapDependencies(block),
    checkConversionAnchor(),
  ]);
}

export async function conversionStateAt(
  config: Config,
  holder: Address,
  head: { number: bigint; hash: Hex; timestamp: bigint },
) {
  const { number: block, hash, timestamp } = head;
  const [balance, allowed, [granted, expiry]] = await Promise.all([
    client.readContract({
      address: conversionCompute,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [holder],
      blockNumber: block,
    }),
    client.readContract({
      address: conversionCompute,
      abi: erc20Abi,
      functionName: "allowance",
      args: [holder, conversionPermit2],
      blockNumber: block,
    }),
    client.readContract({
      address: conversionPermit2,
      abi: conversionPermitAbi,
      functionName: "allowance",
      args: [holder, conversionCompute, conversionRouter],
      blockNumber: block,
    }),
    checkConversionFork(config, block),
  ]);
  return { block, hash, timestamp, balance, allowed, granted, expiry };
}

export async function conversionState(config: Config, holder: Address) {
  return conversionStateAt(config, holder, await client.getBlock());
}

export type ConversionState = Awaited<ReturnType<typeof conversionState>>;
export type ConversionReview = {
  step: ConversionStep;
  state: ConversionState;
  quote?: bigint;
  gas: bigint;
};

export async function simulateConversionStep(
  holder: Address,
  state: ConversionState,
  step: ConversionStep,
) {
  const call = conversionCall(step);
  const request = { ...call, account: holder, blockNumber: state.block };
  const { data } = await client.call(request);
  if (step.kind === "approve" || step.kind === "revoke") {
    requireCheck(
      data &&
        decodeFunctionResult({ abi: erc20Abi, functionName: "approve", data }),
      "Compute approval simulation failed.",
    );
  }
  const gas = await client.estimateGas(request);
  const feeCheck = await checkNativeFeeFunds(holder, gas, 0n, state.block);
  assertSufficientGas(feeCheck.status);
  return gas;
}

export async function reviewConversion(
  config: Config,
  holder: Address,
  shares: bigint,
  options: { revoke?: "token" | "router" } = {},
): Promise<ConversionReview> {
  const state = await conversionState(config, holder);
  const { allowed, granted, expiry, timestamp, block, balance } = state;
  let step: ConversionStep;
  let quote: bigint | undefined;
  if (options.revoke) {
    step =
      options.revoke === "token"
        ? { kind: "revoke", shares: 0n }
        : { kind: "revokeGrant", shares: 0n, expires: 0 };
  } else {
    requireCheck(
      shares > 0n && shares <= maxConversionShares && shares <= balance,
      "Enter a positive amount within the checked Compute balance.",
    );
    requireCheck(
      allowed === 0n || allowed === shares,
      "Revoke the existing Compute approval before changing the amount.",
    );
    requireCheck(
      granted === 0n || BigInt(expiry) <= timestamp || granted === shares,
      "Revoke the existing router allowance before changing the amount.",
    );
    if (allowed === 0n) step = { kind: "approve", shares };
    else if (granted === 0n || BigInt(expiry) <= timestamp + 30n)
      step = { kind: "grant", shares, expires: Number(timestamp + 300n) };
    else {
      const {
        result: [output],
      } = await client.simulateContract({
        address: conversionQuoter,
        abi: conversionQuoteAbi,
        functionName: "quoteExactInput",
        args: [
          {
            exactCurrency: conversionCompute,
            path: conversionPath,
            exactAmount: shares,
          },
        ],
        blockNumber: block,
      });
      quote = output;
      step = {
        kind: "swap",
        shares,
        floor: minimum(output, 100n),
        expires: expiry,
      };
    }
  }
  return {
    step,
    state,
    quote,
    gas: await simulateConversionStep(holder, state, step),
  };
}

export function conversionDelivery(
  receipt: TransactionReceipt,
  holder: Address,
  shares: bigint,
  floor: bigint,
) {
  requireCheck(
    transferDelta(receipt.logs, holder, conversionCompute) === -shares,
    "Compute debit did not match the reviewed amount.",
  );
  const usdc = transferDelta(receipt.logs, holder, conversionUsdc);
  requireCheck(usdc >= floor, "USDC credit did not meet the reviewed minimum.");
  return usdc;
}
