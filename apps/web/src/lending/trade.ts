import { receiptWait } from "../network/release";
import { RevertedTransaction } from "./feedback";
import {
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  isHash,
  numberToHex,
  type Address,
  type Hex,
} from "viem";
import type { Account } from "../account";
import {
  client,
  LOCAL_CHAIN_ID,
  requireCheck,
  type Config,
} from "../network/local";
import { assertSufficientGas, checkNativeFeeFunds } from "../network/gas";
import { core, usdc, compute, marketFor, blue } from "./market";
import {
  inCompute,
  needsApproval,
  validate,
  type Action,
  type Snapshot,
} from "./position";
import { snapshot } from "./read";

const walletRejected = 4001;
export type Step = "Approve" | "Revoke" | "Confirm";
export function allowance(s: Snapshot, a: Action) {
  return inCompute(a) ? s.tokenApproval : s.cashApproval;
}
export function nextStep(s: Snapshot, a: Action, n: bigint): Step {
  const allowed = allowance(s, a);
  if (allowed && (allowed !== n || !needsApproval(a))) return "Revoke";
  if (needsApproval(a) && !allowed) return "Approve";
  return "Confirm";
}

export function buildCall(
  oracle: Address,
  owner: Address,
  s: Snapshot,
  a: Action,
  n: bigint,
  step: Step,
): { to: Address; data: Hex } {
  const token = inCompute(a) ? compute : usdc;
  if (step === "Revoke") {
    requireCheck(allowance(s, a) > 0n, "No approval to clear.");
  } else {
    validate(s, a, n);
    requireCheck(
      nextStep(s, a, n) === step,
      "Approval changed. Refresh before continuing.",
    );
  }
  if (step !== "Confirm")
    return {
      to: token,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [core, step === "Revoke" ? 0n : n],
      }),
    };
  return { to: core, data: marketCall(oracle, owner, s, a, n) };
}
function marketCall(
  oracle: Address,
  owner: Address,
  s: Snapshot,
  a: Action,
  n: bigint,
) {
  const { params } = marketFor(oracle);
  switch (a) {
    case "Deposit":
      return encodeFunctionData({
        abi: blue,
        functionName: "supplyCollateral",
        args: [params, n, owner, "0x"],
      });
    case "Release":
      return encodeFunctionData({
        abi: blue,
        functionName: "withdrawCollateral",
        args: [params, n, owner, owner],
      });
    case "Supply":
      return encodeFunctionData({
        abi: blue,
        functionName: "supply",
        args: [params, n, 0n, owner, "0x"],
      });
    case "Borrow":
      return encodeFunctionData({
        abi: blue,
        functionName: "borrow",
        args: [params, n, 0n, owner, owner],
      });
    case "Repay":
      return encodeFunctionData({
        abi: blue,
        functionName: "repay",
        args: [
          params,
          n === s.debt ? 0n : n,
          n === s.debt ? s.borrowShares : 0n,
          owner,
          "0x",
        ],
      });
    case "Withdraw":
      return encodeFunctionData({
        abi: blue,
        functionName: "withdraw",
        args: [
          params,
          n === s.supply ? 0n : n,
          n === s.supply ? s.supplyShares : 0n,
          owner,
          owner,
        ],
      });
    default:
      throw Error("Unknown market action.");
  }
}

export function pendingKey(config: Config, owner: Address) {
  return (
    "payfold:lending:" + config.deploymentBlockHash + ":" + owner.toLowerCase()
  );
}
function storedCall(raw: string, settlement?: Address) {
  try {
    const call: unknown = JSON.parse(raw);
    if (
      call &&
      typeof call === "object" &&
      "to" in call &&
      typeof call.to === "string" &&
      [settlement ?? core, usdc, compute].some((token) => token === call.to) &&
      "data" in call &&
      typeof call.data === "string"
    ) {
      return {
        to: call.to,
        data: call.data,
        hash: "hash" in call ? call.hash : undefined,
      };
    }
  } catch {
    throw Error(
      "Unreadable pending transaction. Check wallet activity before retrying.",
    );
  }
  throw Error(
    "Invalid pending transaction. Check wallet activity before retrying.",
  );
}
export async function confirm(
  key: string,
  owner: Address,
  settlement?: Address,
) {
  const raw = localStorage.getItem(key);
  if (!raw) return;
  const { hash, to, data } = storedCall(raw, settlement);
  requireCheck(
    typeof hash === "string" && isHash(hash),
    "Broadcast uncertain. Check your transaction history before retrying.",
  );
  const receipt = await client.waitForTransactionReceipt({
    hash,
    timeout: 45000,
    ...receiptWait(400),
  });
  const tx = await client.getTransaction({ hash });
  requireCheck(
    tx.from.toLowerCase() === owner.toLowerCase() &&
      tx.to?.toLowerCase() === to.toLowerCase() &&
      tx.input === data &&
      tx.value === 0n &&
      receipt.blockHash === tx.blockHash &&
      receipt.transactionHash === hash,
    "Transaction mismatch. Check your transaction history.",
  );
  localStorage.removeItem(key);
  if (receipt.status !== "success") throw new RevertedTransaction(hash);
  return hash;
}

export async function checkWallet(config: Config, account: Account) {
  const { address: owner, provider } = account;
  const [address] = await provider.request({ method: "eth_accounts" });
  const block = await provider.request({
    method: "eth_getBlockByNumber",
    params: [numberToHex(BigInt(config.deploymentBlock)), false],
  });
  requireCheck(
    address &&
      isAddressEqual(address, owner) &&
      block?.hash === config.deploymentBlockHash &&
      Number(await provider.request({ method: "eth_chainId" })) ===
        LOCAL_CHAIN_ID,
    import.meta.env.MODE === "mainnet"
      ? "Wallet or network changed. Reconnect."
      : "Wallet or fork changed. Reconnect.",
  );
}
export async function submit(
  config: Config,
  account: Account,
  a: Action,
  n: bigint,
  step: Step,
  reviewed: Snapshot,
): Promise<Hex> {
  const owner = account.address;
  requireCheck(config.lendingOracle, "Lending unavailable.");
  const s = await snapshot(config, owner);
  const call = buildCall(config.lendingOracle, owner, s, a, n, step);
  const expected = buildCall(config.lendingOracle, owner, reviewed, a, n, step);
  requireCheck(
    call.data === expected.data,
    "Position changed. Refresh to review.",
  );
  return sendLendingCall(config, account, call);
}
export function fixedKey(config: Config, owner: Address) {
  return pendingKey(config, owner) + ":fixed";
}
type LendingCall = { to: Address; data: Hex };
export async function sendLendingCall(
  config: Config,
  account: Account,
  call: LendingCall,
  fixed = false,
) {
  const { address: owner, provider } = account;
  const key = fixed ? fixedKey(config, owner) : pendingKey(config, owner);
  await client.call({ account: owner, ...call });
  const estimatedGas =
    typeof client.estimateGas === "function"
      ? await client.estimateGas({ account: owner, ...call })
      : undefined;
  if (estimatedGas !== undefined) {
    const feeCheck = await checkNativeFeeFunds(owner, estimatedGas, 0n);
    assertSufficientGas(feeCheck.status);
  }
  const fields = account.local
    ? {}
    : {
        nonce: numberToHex(
          await client.getTransactionCount({
            address: owner,
            blockTag: "pending",
          }),
        ),
        gas: numberToHex(
          ((estimatedGas ??
            (await client.estimateGas({ account: owner, ...call }))) *
            12n) /
            10n,
        ),
      };
  await checkWallet(config, account);
  requireCheck(
    !localStorage.getItem(key),
    "A previous request is pending. Refresh to check.",
  );
  localStorage.setItem(key, JSON.stringify(call));
  try {
    const hash = await provider.request({
      method: "eth_sendTransaction",
      params: [{ from: owner, ...call, ...fields }],
    });
    localStorage.setItem(key, JSON.stringify({ ...call, hash }));
  } catch (error) {
    if ((error as { code?: number })?.code === walletRejected) {
      localStorage.removeItem(key);
      throw Error("Request declined.");
    }
    throw Error(
      "Broadcast uncertain. Check your transaction history before retrying.",
    );
  }
  const hash = await confirm(key, owner, fixed ? config.address : undefined);
  requireCheck(hash, "Refresh to check your transaction.");
  return hash;
}
