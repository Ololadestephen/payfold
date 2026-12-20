import {
  isAddress,
  isAddressEqual,
  isHash,
  zeroAddress,
  zeroHash,
  type Address,
} from "viem";
import { LOCAL_CHAIN_ID } from "./localChain";
import type { Config } from "./protocol";
import {
  approvalAmount,
  invoiceCall,
  issueCall,
  positive,
  validTerms,
  type Attempt,
} from "./transactionAction";

export function attemptScope(config: Config) {
  return `payfold:${LOCAL_CHAIN_ID}:${config.genesisHash}:${config.address}:`;
}

function accountKey(scope: string, account: Address) {
  return scope + account.toLowerCase();
}

export function attemptKey(config: Config, account: Address) {
  return accountKey(attemptScope(config), account);
}

// Actions retain their exact invoice terms and client reference for recovery.
export function encodeAttempt(attempt: Attempt) {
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

function validCall(config: Config, attempt: Attempt) {
  const { account, action, call } = attempt;
  if (
    "status" in action ||
    "mode" in action ||
    !isAddress(call.to) ||
    typeof call.data !== "string"
  )
    return false;
  if (action.kind !== "create" && !positive(action.id)) return false;
  switch (action.kind) {
    case "approve":
      return !("terms" in action) && approvalAmount(config, call) !== undefined;
    case "create":
    case "replace":
      return (
        (action.kind !== "create" || !("id" in action)) &&
        validTerms(action.terms) &&
        !isAddressEqual(action.terms.expectedPayer, account) &&
        isAddressEqual(call.to, config.address) &&
        issueCall(config, action).data === call.data
      );
    case "cancel":
    case "pay":
      return (
        !("terms" in action) &&
        isAddressEqual(call.to, config.address) &&
        invoiceCall(config, action.kind, action.id).data === call.data
      );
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

export function pending(config: Config): Attempt[] {
  const result: Attempt[] = [];
  const scope = attemptScope(config);
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(scope)) continue;
    const attempt = readKey(config, key);
    if (attempt) result.push(attempt);
  }
  return result;
}
