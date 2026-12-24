import { useRef, useState } from "react";
import { useTransactionNotice } from "../../../TransactionNotice";
import { explain } from "../../../network/errors";

export function usePortfolioAction() {
  const notify = useTransactionNotice();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<void>) {
    // Block a second request even before React can disable the control.
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      const message = explain(failure);
      setError(message);
      notify(message, "attention");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return { busy, error, setError, run };
}
