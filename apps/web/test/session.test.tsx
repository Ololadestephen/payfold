// @vitest-environment jsdom

import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { numberToHex, zeroAddress, type Address } from "viem";
import type { Config } from "../src/network/protocol";
import { compute } from "../src/network/protocol";
import { invoiceLink } from "../src/links";
import { useTransactions } from "../src/settlement/session";
import { rememberAttempt } from "../src/settlement/recovery";
import { issueCall, type Action } from "../src/settlement/actions";
import {
  attemptKey,
  attemptScope,
  clearAttempt,
  saveAttempt,
} from "../src/settlement/journal";

const tx = vi.hoisted(() => ({
  reconcile: vi.fn(),
  recoverIssuance: vi.fn(),
  submit: vi.fn(),
}));
vi.mock("../src/settlement/transactions", () => tx);

const config: Required<Omit<Config, "lendingOracle" | "fixedTerm">> = {
  computePurchases: true,
  address: "0x2222222222222222222222222222222222222222",
  recipient: "0x3333333333333333333333333333333333333333",
  payer: "0x4444444444444444444444444444444444444444",
  codeHash: numberToHex(1, { size: 32 }),
  deploymentBlockHash: numberToHex(2, { size: 32 }),
  invoiceId: "10",
  deploymentBlock: "2",
};

const creation = "#/create";
const viewing = invoiceLink(config, 10n);
const issued = invoiceLink(config, 11n);
const action: Extract<Action, { kind: "create" }> = {
  kind: "create",
  terms: {
    composite: compute,
    clientRef: numberToHex(777, { size: 32 }),
    expiresAt: 42n,
    expectedPayer: zeroAddress,
    minimumOut: [],
    mode: 0,
    shares: 100n,
  },
};
const attempt = {
  account: config.recipient,
  action,
  call: issueCall(config, action),
  createdAt: 100,
  requestId: "abcdef00-abcd-ef00-abcd-ef0000000001",
  session: attemptScope(config),
};

function view(account?: Address) {
  return renderHook(
    ({ account }: { account?: Address }) => useTransactions(config, account),
    {
      initialProps: { account },
    },
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  location.hash = viewing;
});
afterEach(cleanup);

it("checks the active account and allows a different account with its own journal", async () => {
  saveAttempt(attempt);
  tx.reconcile.mockResolvedValue({ status: "checking" });
  const hook = view(config.recipient);
  await waitFor(() => expect(hook.result.current.attempt).toEqual(attempt));
  expect(hook.result.current.blocked).toBe(true);
  expect(tx.reconcile).toHaveBeenCalledExactlyOnceWith(config, attempt);

  hook.rerender({ account: config.payer });
  await waitFor(() => expect(hook.result.current.blocked).toBe(false));
  expect(hook.result.current.attempt).toBeUndefined();
  expect(tx.reconcile).toHaveBeenCalledTimes(1);
  expect(
    localStorage.getItem(attemptKey(config, config.recipient)),
  ).not.toBeNull();
});

it("keeps a malformed journal scoped to its account", async () => {
  localStorage.setItem(attemptKey(config, config.recipient), "{}");
  const hook = view(config.recipient);
  await waitFor(() =>
    expect(hook.result.current.warning).toContain("saved wallet request"),
  );
  expect(hook.result.current.blocked).toBe(true);
  hook.rerender({ account: config.payer });
  await waitFor(() => expect(hook.result.current.blocked).toBe(false));
  expect(tx.reconcile).not.toHaveBeenCalled();
});

it("leaves a walletless peer tab on its invoice when another tab opens a prompt", () => {
  saveAttempt(attempt);
  const hook = view();
  expect(hook.result.current.blocked).toBe(false);
  expect(tx.reconcile).not.toHaveBeenCalled();
  expect(location.hash).toBe(viewing);
});

it("offers a recovered link to a connected peer without navigating", async () => {
  saveAttempt(attempt);
  tx.reconcile.mockImplementation(async () => {
    clearAttempt(config, attempt);
    return { status: "confirmed", invoiceId: 11n };
  });
  const hook = view(config.recipient);
  await waitFor(() =>
    expect(hook.result.current.recoveredInvoice).toBe(issued),
  );
  expect(hook.result.current.blocked).toBe(false);
  expect(location.hash).toBe(viewing);
});

it("recovers on the originating tab after a reload and peer reconciliation", async () => {
  location.hash = creation;
  rememberAttempt(config, attempt, creation);
  tx.recoverIssuance.mockResolvedValue({ status: "confirmed", invoiceId: 11n });
  view();
  await waitFor(() => expect(location.hash).toBe(issued));
  expect(tx.recoverIssuance).toHaveBeenCalledExactlyOnceWith(config, attempt);
  expect(
    sessionStorage.getItem(attemptKey(config, config.recipient)),
  ).toBeNull();
});

it("keeps the originating tab on the current invoice after manual navigation", async () => {
  saveAttempt(attempt);
  rememberAttempt(config, attempt, creation);
  tx.reconcile.mockResolvedValue({ status: "confirmed", invoiceId: 11n });
  const hook = view(config.recipient);
  await waitFor(() =>
    expect(hook.result.current.recoveredInvoice).toBe(issued),
  );
  expect(location.hash).toBe(viewing);
});

it("clears a verified reverted issue after another tab cleared the shared journal", async () => {
  location.hash = creation;
  rememberAttempt(config, attempt, creation);
  tx.recoverIssuance.mockResolvedValue({ status: "reverted" });
  const hook = view();
  await waitFor(() =>
    expect(hook.result.current.message).toMatch(/Transaction reverted/),
  );
  expect(location.hash).toBe(creation);
  expect(
    sessionStorage.getItem(attemptKey(config, config.recipient)),
  ).toBeNull();
});
