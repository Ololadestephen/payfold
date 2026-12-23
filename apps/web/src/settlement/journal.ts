import { batchCall } from "./batch";
import {
  isAddress,
  isAddressEqual,
  isHash,
  zeroAddress,
  zeroHash,
  type Address,
} from "viem";
import { LOCAL_CHAIN_ID } from "../network/local";
import type { Config } from "../network/protocol";
import {
  approvalAmount,
  invoiceCall,
  isRevocationCall,
  issueCall,
  positive,
  validTerms,
  type Attempt,
} from "./actions";

export function attemptScope(config: Config) {
  return `payfold:${LOCAL_CHAIN_ID}:${config.deploymentBlockHash}:${config.address}:`;
}

function accountKey(scope: string, account: Address) {
  return scope + account.toLowerCase();
}

export function attemptKey(config: Config, account: Address) {
  return accountKey(attemptScope(config), account);
}

export function redemptionKey(config: Config, account: Address) {
  return "redemption:" + attemptKey(config, account);
}

export function purchaseKey(config: Config, account: Address) {
  return "purchase:" + attemptKey(config, account);
}

export function transferKey(config: Config, account: Address) {
  return "transfer:" + attemptKey(config, account);
}
export function conversionKey(config: Config, account: Address) {
  return "conversion:" + attemptKey(config, account);
}

// Actions retain their exact invoice terms and client reference for recovery.
export function encodeAttempt(attempt: unknown) {
  return JSON.stringify(attempt, (_, value) =>
    typeof value === "bigint" ? `${value}n` : value,
  );
}

export function saveAttempt(attempt: Attempt) {
  localStorage.setItem(
    accountKey(attempt.session, attempt.account),
    encodeAttempt(attempt),
  );
}

function validIdentity(config: Config, attempt: Attempt, key: string) {
  const { account, session, createdAt, requestId, hash } = attempt;
  return (
    isAddress(account) &&
    account !== zeroAddress &&
    session === attemptScope(config) &&
    key === accountKey(session, account) &&
    Number.isSafeInteger(createdAt) &&
    createdAt > 0 &&
    typeof requestId === "string" &&
    /^[a-f0-9-]{36}$/i.test(requestId) &&
    (hash === undefined || (isHash(hash) && hash !== zeroHash)) &&
    !("status" in attempt)
  );
}

function validIssueCall(
  config: Config,
  attempt: Attempt,
  action: Extract<Attempt["action"], { terms: unknown }>,
) {
  return (
    (action.kind !== "create" || !("id" in action)) &&
    validTerms(action.terms) &&
    !isAddressEqual(action.terms.expectedPayer, attempt.account) &&
    isAddressEqual(attempt.call.to, config.address) &&
    issueCall(config, action).data === attempt.call.data
  );
}

function validBatchCall(
  config: Config,
  attempt: Attempt,
  action: Extract<Attempt["action"], { kind: "batch" }>,
) {
  const { call } = attempt;
  const expected = batchCall(config, attempt.account, action);
  return (
    !("terms" in action) &&
    !("id" in action) &&
    isAddressEqual(call.to, expected.to) &&
    call.data === expected.data &&
    (call.value ?? 0n) === (expected.value ?? 0n)
  );
}

function validShape({ action, call }: Attempt) {
  return !(
    "status" in action ||
    "mode" in action ||
    !isAddress(call.to) ||
    typeof call.data !== "string"
  );
}
function validCall(config: Config, attempt: Attempt) {
  if (!validShape(attempt)) return false;
  const { action, call } = attempt;
  if (action.kind === "batch") return validBatchCall(config, attempt, action);
  if (action.kind !== "create" && !positive(action.id)) return false;
  switch (action.kind) {
    case "approve":
      return !("terms" in action) && approvalAmount(config, call) !== undefined;
    case "revoke":
      return !("terms" in action) && isRevocationCall(config, call);
    case "create":
    case "replace":
      return validIssueCall(config, attempt, action);
    case "cancel":
    case "pay": {
      const nativeGift =
        action.kind === "pay" ? (action.nativeGift ?? 0n) : 0n;
      if (typeof nativeGift !== "bigint" || nativeGift < 0n) return false;
      const expected = invoiceCall(config, action.kind, action.id, nativeGift);
      return (
        !("terms" in action) &&
        isAddressEqual(call.to, config.address) &&
        expected.data === call.data &&
        (call.value ?? 0n) === (expected.value ?? 0n)
      );
    }
    default:
      return false;
  }
}

// The saved request is a lookup hint. Only chain evidence can establish an outcome.
export function decodeAttempt(
  config: Config,
  key: string,
  raw: string,
): Attempt {
  try {
    const attempt = JSON.parse(raw, (_, value) =>
      typeof value === "string" && /^\d{1,78}n$/.test(value)
        ? BigInt(value.slice(0, -1))
        : value,
    );
    if (validIdentity(config, attempt, key) && validCall(config, attempt))
      return attempt;
  } catch {
    // Unreadable JSON and inconsistent calldata both prevent retries.
  }
  throw Error(
    "Cannot verify a saved wallet request. Check wallet history before retrying.",
  );
}

function readKey(config: Config, key: string) {
  const raw = localStorage.getItem(key);
  return raw === null ? undefined : decodeAttempt(config, key, raw);
}

export function readAttempt(config: Config, account: Address) {
  return readKey(config, attemptKey(config, account));
}

export function clearAttempt(config: Config, attempt: Attempt) {
  if (readAttempt(config, attempt.account)?.requestId === attempt.requestId)
    localStorage.removeItem(attemptKey(config, attempt.account));
}

// One active request per signer and deployment, across all wallet flows.
export function requireIdleWallet(config: Config, account: Address) {
  if (localStorage.getItem(transferKey(config, account)) !== null)
    throw Error("Check your pending transfer on Team or Portfolio first.");
  if (localStorage.getItem(purchaseKey(config, account)) !== null)
    throw Error("Check your pending purchase in Send or Team first.");
  if (localStorage.getItem(conversionKey(config, account)) !== null)
    throw Error(
      "Check the earlier wallet request for conversion in Wallet portfolio.",
    );
  if (localStorage.getItem(redemptionKey(config, account)) !== null)
    throw Error(
      "Check the earlier wallet request for redemption in Wallet portfolio.",
    );
  if (readAttempt(config, account))
    throw Error("Checking an earlier transaction. Do not retry.");
}
