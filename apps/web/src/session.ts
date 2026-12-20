import { useEffect, useState, useRef } from "react";
import type { Config } from "./protocol";
import type { Account } from "./account";
import {
  pending,
  reconcile,
  submit,
  type Action,
  type Attempt,
} from "./transactions";
import { invoiceLink } from "./links";
import { explain } from "./useInvoice";

export function useTransactions(config: Config) {
  const [revision, setRevision] = useState(0);
  const [attempt, setAttempt] = useState<Attempt>();
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState("");
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const refresh = () => setRevision((n) => n + 1);
  useEffect(() => {
    let disposed = false,
      timer: number;
    async function check() {
      try {
        if (lock.current) return;
        const item = pending(config)[0];
        if (!item) {
          // A second tab may already have reconciled this transaction.
          setAttempt(undefined);
          setWarning("");
          return;
        }
        setAttempt(item);
        const outcome = await reconcile(config, item);
        if (disposed) return;
        setWarning("");
        if (outcome.status === "checking") return;
        setAttempt(undefined);
        if (outcome.status === "reverted")
          setMessage("Transaction reverted. Check your remaining allowance.");
        else if ("terms" in item.action && outcome.status === "confirmed")
          location.hash = invoiceLink(config, outcome.invoiceId);
        else if (item.action.kind === "approve")
          setMessage(
            outcome.status === "allowance-observed"
              ? "Exact allowance found on chain. Review the invoice again before paying."
              : "Approval confirmed. Check the terms again before paying.",
          );
        refresh();
      } catch (error) {
        if (!disposed) setWarning(explain(error));
      } finally {
        if (!disposed) timer = window.setTimeout(check, 1200);
      }
    }
    void check();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [config]);
  async function send(account: Account, action: Action) {
    if (lock.current || warning || attempt) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      await submit(
        config,
        account.provider,
        account.address,
        action,
        setAttempt,
      );
    } catch (error) {
      setAttempt(undefined);
      setMessage(explain(error));
      refresh();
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
    message,
    setMessage,
    busy,
    revision,
    refresh,
  };
}
export type Session = ReturnType<typeof useTransactions>;
