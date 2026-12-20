import { useCallback, useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import type { Config } from "./protocol";
import type { Account } from "./account";
import { submit, type Action, type Attempt } from "./transactions";
import { readAttempt } from "./transactionJournal";
import { invoiceLink } from "./links";
import { explain } from "./errors";
import {
  forgetAttempt,
  monitorRecovery,
  rememberAttempt,
  type SessionRecovery,
} from "./sessionRecovery";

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
  return {};
}

export function useTransactions(config: Config, account?: Address) {
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; link?: string }>({
    message: "",
  });
  const lock = useRef(false);
  const scope = account ?? location.hash;
  const refresh = useCallback(() => setRevision((n) => n + 1), []);
  const setMessage = useCallback(
    (message: string) => setFeedback({ message }),
    [],
  );
  useEffect(
    () =>
      monitorRecovery(config, account, () => lock.current, {
        pending: (route, attempt) =>
          setNotice({ scope: account ?? route, attempt }),
        result: (_route, result) => {
          if (result.status === "pending") return;
          setNotice(undefined);
          if (result.status === "idle") return;
          const { message, link, navigate } = recoveryFeedback(
            config,
            result,
            location.hash,
          );
          if (navigate) location.hash = navigate;
          else if (message) setFeedback({ message, link });
          refresh();
        },
        error: (route, error) =>
          setNotice({ scope: account ?? route, warning: explain(error) }),
      }),
    [config, account, refresh],
  );
  const { attempt, warning } = notice?.scope === scope ? notice : {};

  async function send(signer: Account, action: Action) {
    if (lock.current || warning || attempt) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    const route = location.hash;
    let own: Attempt | undefined;
    try {
      await submit(
        config,
        signer.provider,
        signer.address,
        action,
        (updated) => {
          own = updated;
          rememberAttempt(config, updated, route);
          setNotice({ scope, attempt: updated });
        },
      );
    } catch (error) {
      setNotice(undefined);
      setMessage(explain(error));
      refresh();
      try {
        if (own && !readAttempt(config, signer.address))
          forgetAttempt(config, own);
      } catch {
        // Unreadable journal entries must remain blocked.
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return {
    send,
    attempt,
    blocked: !!(busy || warning || attempt),
    warning,
    message: feedback.message,
    recoveredInvoice: feedback.link,
    setMessage,
    busy,
    revision,
    refresh,
  };
}
export type Session = Omit<
  ReturnType<typeof useTransactions>,
  "recoveredInvoice"
> & {
  recoveredInvoice?: string;
};
