import { batchStep } from "./batch";
import { useTransactionNotice } from "../TransactionNotice";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import type { Config } from "../network/protocol";
import type { Account } from "../account";
import type { Action, Attempt } from "./actions";
import { invoiceLink } from "../links";
import { explain } from "../network/errors";
import {
  monitorRecovery,
  submitFromTab,
  type SessionRecovery,
} from "./recovery";

type Notice = {
  scope: string;
  attempt?: Attempt;
  warning?: string;
};

export function recoveryFeedback(
  config: Config,
  result: Extract<SessionRecovery, { status: "resolved" }>,
  route: string,
) {
  const { attempt, outcome } = result;
  if (outcome.status === "reverted")
    return { message: "Transaction reverted. Check your remaining allowance." };
  if ("terms" in attempt.action && outcome.status === "confirmed") {
    const link = invoiceLink(config, outcome.invoiceId);
    if (result.route === route) return { navigate: link };
    return { message: "Invoice recovered.", link };
  }
  if (attempt.action.kind === "approve")
    return {
      message:
        outcome.status === "allowance-observed"
          ? "Exact allowance found on chain. Review the invoice again before paying."
          : "Approval confirmed. Check the terms again before paying.",
    };
  if (attempt.action.kind === "revoke")
    return {
      message:
        outcome.status === "allowance-observed"
          ? "Previous approval cleared on chain. Review the invoice to approve the exact amount."
          : "Previous approval cleared. Review the invoice to approve the exact amount.",
    };
  return {};
}

function notifyInvoice(
  result: Extract<SessionRecovery, { status: "resolved" }>,
  notify: ReturnType<typeof useTransactionNotice>,
) {
  const { outcome, attempt } = result;
  if (attempt.action.kind === "batch") {
    if (outcome.status === "batch-confirmed") {
      const messages = {
        pay: attempt.action.items.length + " invoices paid and verified.",
        approve: "Compute approved. Review the batch to pay.",
        revoke: "Previous approval cleared. Review the batch again.",
      };
      notify(messages[batchStep(attempt.action)], "success", outcome.hash);
    } else if (outcome.status === "reverted")
      notify(
        "The batch transaction reverted. Check your allowance before continuing.",
        "attention",
        attempt.hash,
      );
    else if (outcome.status === "allowance-observed")
      notify("Allowance updated. Review your batch again.");
    return;
  }
  if (outcome.status === "confirmed") {
    const number = "#" + outcome.invoiceId;
    const messages: Record<Exclude<Action["kind"], "batch">, string> = {
      create: "Invoice " + number + " is ready to share.",
      replace: "Your replacement invoice " + number + " is ready.",
      approve: "Compute approved. Review the invoice before paying.",
      revoke:
        "Previous Compute approval cleared. Review the invoice to approve the exact amount.",
      cancel: "Invoice " + number + " was cancelled.",
      pay: "Payment verified for invoice " + number + ".",
    };
    notify(messages[attempt.action.kind], "success", attempt.hash);
  } else if (outcome.status === "reverted")
    notify(
      "This transaction didn’t go through. Check your approval before trying again.",
      "attention",
      attempt.hash,
    );
}

function useRecovery(
  config: Config,
  account: Address | undefined,
  locked: { current: boolean },
  onResolve: (result: Extract<SessionRecovery, { status: "resolved" }>) => void,
) {
  const [notice, setNotice] = useState<Notice>();
  useEffect(() => {
    const onResult = (result: SessionRecovery) => {
      if (result.status === "pending") return;
      setNotice(undefined);
      if (result.status === "resolved") onResolve(result);
    };
    return monitorRecovery(config, account, () => locked.current, {
      pending: (route, attempt) =>
        setNotice({ scope: account ?? route, attempt }),
      result: onResult,
      error: (route, error) =>
        setNotice({ scope: account ?? route, warning: explain(error) }),
    });
  }, [config, account, locked, onResolve]);
  return { notice, setNotice };
}

type Feedback = { message: string; link?: string };

function reportResolution(
  config: Config,
  result: Extract<SessionRecovery, { status: "resolved" }>,
  notify: ReturnType<typeof useTransactionNotice>,
  setFeedback: (feedback: Feedback) => void,
) {
  const { message, link, navigate } = recoveryFeedback(
    config,
    result,
    location.hash,
  );
  notifyInvoice(result, notify);
  const inlineNotice =
    result.attempt.action.kind !== "approve" &&
    result.attempt.action.kind !== "revoke";
  if (navigate) location.hash = navigate;
  else if (message && inlineNotice) setFeedback({ message, link });
}

export function useTransactions(config: Config, account?: Address) {
  const notify = useTransactionNotice();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>({
    message: "",
  });
  const lock = useRef(false);
  const scope = account ?? location.hash;
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  const setMessage = useCallback(
    (message: string) => setFeedback({ message }),
    [],
  );
  const onResolve = useCallback(
    (result: Extract<SessionRecovery, { status: "resolved" }>) => {
      reportResolution(config, result, notify, setFeedback);
      refresh();
    },
    [config, refresh, notify],
  );
  const { notice, setNotice } = useRecovery(config, account, lock, onResolve);
  const { attempt, warning } = notice?.scope === scope ? notice : {};

  const unresolved = !!(warning || attempt);

  async function send(signer: Account, action: Action) {
    if (lock.current || unresolved) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      await submitFromTab(config, signer, action, location.hash, (attempt) => {
        setNotice({ scope, attempt });
        if (attempt.hash)
          notify(
            "Transaction signed. Waiting for Elysium confirmation…",
            "success",
            attempt.hash,
          );
      });
    } catch (error) {
      const message = explain(error);
      setNotice(undefined);
      notify(message, "attention");
      if (action.kind !== "batch") setMessage(message);
      refresh();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return {
    send,
    attempt,
    blocked: busy || unresolved,
    warning,
    message: feedback.message,
    recoveredInvoice: feedback.link,
    setMessage,
    busy,
    revision,
    refresh,
  };
}
export type Session = ReturnType<typeof useTransactions>;
