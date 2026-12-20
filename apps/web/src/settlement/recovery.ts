import { isAddress, type Address } from "viem";
import type { Account } from "../account";
import type { Config } from "../network/protocol";
import type { Action, Attempt } from "./actions";
import {
  attemptKey,
  attemptScope,
  decodeAttempt,
  encodeAttempt,
  readAttempt,
} from "./journal";
import {
  reconcile,
  recoverIssuance,
  submit,
  type Outcome,
} from "./transactions";

type OwnedAttempt = { route: string; attempt: Attempt };

type Recovery =
  | { status: "idle" }
  | { status: "pending"; attempt: Attempt }
  | { status: "resolved"; attempt: Attempt; outcome: Outcome; route?: string };

function readOwned(config: Config, key: string): OwnedAttempt | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    const { route, attempt } = JSON.parse(raw);
    if (typeof route === "string" && typeof attempt === "string")
      return { route, attempt: decodeAttempt(config, key, attempt) };
  } catch {
    // Losing this tab's hint cannot authorize a retry or establish confirmation.
  }
}

function ownedFor(config: Config, route: string, account?: Address) {
  if (account) return readOwned(config, attemptKey(config, account));
  const scope = attemptScope(config);
  for (let index = 0; index < sessionStorage.length; index++) {
    const key = sessionStorage.key(index);
    if (!key?.startsWith(scope) || !isAddress(key.slice(scope.length)))
      continue;
    const owned = readOwned(config, key);
    if (owned?.route === route) return owned;
  }
}

export function rememberAttempt(
  config: Config,
  attempt: Attempt,
  route: string,
) {
  try {
    sessionStorage.setItem(
      attemptKey(config, attempt.account),
      JSON.stringify({ route, attempt: encodeAttempt(attempt) }),
    );
  } catch {
    // The independent shared journal still guards the wallet account.
  }
}

export function forgetAttempt(config: Config, attempt: Attempt) {
  const key = attemptKey(config, attempt.account);
  if (readOwned(config, key)?.attempt.requestId !== attempt.requestId) return;
  sessionStorage.removeItem(key);
}

export async function recoverSession(
  config: Config,
  route: string,
  account?: Address,
  onPending?: (attempt: Attempt) => void,
): Promise<Recovery> {
  const owned = ownedFor(config, route, account);
  const activeAccount = account ?? owned?.attempt.account;
  const shared = activeAccount ? readAttempt(config, activeAccount) : undefined;
  if (shared) {
    if (!account && shared.requestId !== owned?.attempt.requestId)
      return { status: "idle" };
    onPending?.(shared);
    const outcome = await reconcile(config, shared);
    if (outcome.status === "checking")
      return { status: "pending", attempt: shared };
    const ownedRoute =
      shared.requestId === owned?.attempt.requestId ? owned.route : undefined;
    forgetAttempt(config, shared);
    return { status: "resolved", attempt: shared, outcome, route: ownedRoute };
  }
  if (owned) {
    const outcome = await recoverIssuance(config, owned.attempt);
    if (outcome) {
      forgetAttempt(config, owned.attempt);
      return {
        status: "resolved",
        attempt: owned.attempt,
        outcome,
        route: owned.route,
      };
    }
    if (!("terms" in owned.attempt.action))
      forgetAttempt(config, owned.attempt);
  }
  return { status: "idle" };
}

export function monitorRecovery(
  config: Config,
  account: Address | undefined,
  busy: () => boolean,
  callbacks: {
    pending: (route: string, attempt: Attempt) => void;
    result: (result: Recovery) => void;
    error: (route: string, error: unknown) => void;
  },
) {
  let disposed = false;
  let timer: number;
  async function check() {
    const route = location.hash;
    const current = () =>
      !disposed &&
      !busy() &&
      (account !== undefined || location.hash === route);
    try {
      if (busy()) return;
      const result = await recoverSession(config, route, account, (attempt) => {
        if (current()) callbacks.pending(route, attempt);
      });
      if (current()) callbacks.result(result);
    } catch (error) {
      if (current()) callbacks.error(route, error);
    } finally {
      if (!disposed) timer = window.setTimeout(check, 1200);
    }
  }
  void check();
  return () => {
    disposed = true;
    window.clearTimeout(timer);
  };
}

export type SessionRecovery = Recovery;

// This tab keeps a separate hint so a reload can recover even if a peer
// clears the account's shared journal first.
export async function submitFromTab(
  config: Config,
  signer: Account,
  action: Action,
  route: string,
  onUpdate: (attempt: Attempt) => void,
) {
  let owned: Attempt | undefined;
  function track(attempt: Attempt) {
    owned = attempt;
    rememberAttempt(config, attempt, route);
    onUpdate(attempt);
  }
  try {
    await submit(config, signer.provider, signer.address, action, track);
  } catch (error) {
    try {
      if (owned && !readAttempt(config, signer.address))
        forgetAttempt(config, owned);
    } catch {
      // Unreadable journal entries must remain blocked.
    }
    throw error;
  }
}
