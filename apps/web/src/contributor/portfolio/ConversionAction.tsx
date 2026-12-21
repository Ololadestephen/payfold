import { useEffect, useState, type FormEvent } from "react";
import { isAddressEqual, isHash, zeroHash, type Address, type Hex } from "viem";
import type { Account } from "../../account";
import { amount, display } from "../../amounts";
import { explain } from "../../errors";
import {
  conversionPermit2,
  conversionPin,
  conversionRouter,
  type ConversionStep,
} from "../../network/conversionRoute";
import { loadConfig, type Config } from "../../network/local";
import { CopyValue, Modal, date } from "../../ui";
import { WalletPicker } from "../../wallet";
import {
  discardQueuedConversion,
  pendingConversion,
  submitConversion,
  verifyConversion,
} from "./conversionJournal";
import {
  conversionState,
  reviewConversion,
  type ConversionReview,
  type ConversionState,
} from "./localConversion";

const labels: Record<ConversionStep["kind"], string> = {
  approve: "Approve Compute for Permit2",
  grant: "Approve router allowance",
  swap: "Sign USDC conversion",
  revoke: "Revoke Compute approval",
  revokeGrant: "Revoke router allowance",
};

type Progress = {
  entry?: ReturnType<typeof pendingConversion>;
  receipt?: Exclude<
    Awaited<ReturnType<typeof verifyConversion>>,
    { status: "queued" }
  >;
  queued?: Extract<
    Awaited<ReturnType<typeof verifyConversion>>,
    { status: "queued" }
  >;
  cleared?: boolean;
};

function Review({
  review,
  holder,
  close,
  sign,
}: {
  review: ConversionReview;
  holder: Address;
  close: () => void;
  sign: () => void;
}) {
  const { step, state, quote } = review;
  const title = labels[step.kind];
  const spender =
    step.kind === "approve" || step.kind === "revoke"
      ? conversionPermit2
      : conversionRouter;
  return (
    <Modal title={title} onClose={close}>
      <dl className="connection">
        <dt>Compute</dt>
        <dd>{display(step.shares)}</dd>
        <dt>{step.kind === "swap" ? "Recipient" : "Wallet"}</dt>
        <dd>
          <CopyValue full value={holder} label="conversion wallet address" />
        </dd>
        <dt>{step.kind === "swap" ? "Router" : "Spender"}</dt>
        <dd>
          <CopyValue full value={spender} label="conversion spender address" />
        </dd>
        {"expires" in step && step.expires > 0 && (
          <>
            <dt>Expires</dt>
            <dd>{date(BigInt(step.expires))}</dd>
          </>
        )}
        {step.kind === "swap" && quote !== undefined && (
          <>
            <dt>Estimated USDC</dt>
            <dd>{display(quote, 6)}</dd>
            <dt>Minimum USDC</dt>
            <dd>{display(step.floor, 6)}</dd>
          </>
        )}
      </dl>
      <p className="hint">
        Local Anvil block {state.block.toLocaleString("en-US")}. Network fees
        are separate.
      </p>
      <button className="primary" onClick={sign}>
        {title}
      </button>
    </Modal>
  );
}

export function ConversionAction({
  holder,
  block,
}: {
  holder: Address;
  block: bigint;
}) {
  const [config, setConfig] = useState<Config>();
  const [shares, setShares] = useState("0.04");
  const [account, setAccount] = useState<Account>();
  const [state, setState] = useState<ConversionState>();
  const [dialog, setDialog] = useState<ConversionReview | "wallet">();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [{ entry, receipt, queued, cleared }, setProgress] = useState<Progress>(
    {},
  );

  useEffect(() => {
    if (block <= conversionPin) return;
    let active = true;
    void loadConfig()
      .then((loaded) => {
        if (!active || BigInt(loaded.deploymentBlock) <= conversionPin) return;
        setConfig(loaded);
        setProgress({ entry: pendingConversion(loaded, holder) });
        return conversionState(loaded, holder).then((current) => {
          if (active) setState(current);
        });
      })
      .catch((failure) => {
        if (active) setError(explain(failure));
      });
    return () => {
      active = false;
    };
  }, [holder, block]);

  if (!config) return null;
  const local = config;

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(explain(failure));
    } finally {
      setBusy(false);
    }
  }

  function prepare(revoke?: "token" | "router") {
    setProgress({});
    void run(async () => {
      const current = await reviewConversion(
        local,
        holder,
        revoke ? 0n : amount(shares),
        { revoke },
      );
      setState(current.state);
      setDialog(current);
    });
  }

  async function reconcile(supplied?: Hex) {
    const outcome = await verifyConversion(local, holder, supplied);
    if (outcome?.status === "queued") {
      setProgress({ entry: pendingConversion(local, holder), queued: outcome });
      return;
    }
    setProgress({ entry: pendingConversion(local, holder), receipt: outcome });
    if (outcome) {
      setState(await conversionState(local, holder));
    }
  }

  function discard() {
    if (!queued) return;
    void run(async () => {
      await discardQueuedConversion(local, holder, queued.hash);
      setProgress({ cleared: true });
      setState(await conversionState(local, holder));
    });
  }

  function sign() {
    if (!dialog || dialog === "wallet" || !account) return;
    setDialog(undefined);
    void run(async () => {
      try {
        await submitConversion(local, account, holder, dialog);
      } finally {
        setProgress({ entry: pendingConversion(local, holder) });
      }
      await reconcile();
    });
  }

  function recover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const hash = String(new FormData(event.currentTarget).get("hash") ?? "")
      .trim()
      .toLowerCase();
    if (!isHash(hash) || hash === zeroHash) {
      setError("Enter a valid transaction hash.");
      return;
    }
    void run(() => reconcile(hash));
  }

  return (
    <section
      className="portfolioHoldings"
      aria-labelledby="local-conversion-heading"
    >
      <h2 id="local-conversion-heading">Convert to USDC on the local fork</h2>
      <p>
        Use a funded disposable browser wallet. Review each approval and the
        swap separately.
      </p>
      {state && (
        <dl className="connection">
          <dt>Compute approval for Permit2</dt>
          <dd>{display(state.allowed)} Compute</dd>
          <dt>Router allowance</dt>
          <dd>
            {display(state.granted)} Compute
            {state.granted > 0n &&
              (BigInt(state.expiry) <= state.timestamp
                ? " · Expired"
                : " · Until " + date(BigInt(state.expiry)))}
          </dd>
        </dl>
      )}
      {!entry && (
        <>
          <button
            className="outline"
            disabled={busy}
            onClick={() => setDialog("wallet")}
          >
            {account ? "Manage conversion wallet" : "Connect browser wallet"}
          </button>
          {account && (
            <>
              <p className="wallet-address">{account.address}</p>
              <form
                className="redemptionForm"
                onSubmit={(event) => {
                  event.preventDefault();
                  prepare();
                }}
              >
                <label htmlFor="local-conversion-shares">
                  Compute to convert on Anvil
                </label>
                <input
                  id="local-conversion-shares"
                  inputMode="decimal"
                  autoComplete="off"
                  required
                  value={shares}
                  onChange={(event) => setShares(event.target.value)}
                />
                <button className="action" disabled={busy}>
                  Review next conversion step
                </button>
              </form>
              {!!state?.allowed && (
                <button
                  className="outline"
                  disabled={busy}
                  onClick={() => prepare("token")}
                >
                  Revoke Compute approval
                </button>
              )}
              {!!state?.granted && (
                <button
                  className="outline"
                  disabled={busy}
                  onClick={() => prepare("router")}
                >
                  Revoke router allowance
                </button>
              )}
            </>
          )}
        </>
      )}
      {dialog === "wallet" && (
        <WalletPicker
          browserOnly
          account={account}
          config={local}
          close={() => setDialog(undefined)}
          onChange={(selected) => {
            setDialog(undefined);
            if (selected && !isAddressEqual(selected.address, holder)) {
              setError("Connect the wallet shown in this portfolio.");
              return;
            }
            setError("");
            setAccount(selected);
          }}
        />
      )}
      {dialog && dialog !== "wallet" && (
        <Review
          review={dialog}
          holder={holder}
          close={() => setDialog(undefined)}
          sign={sign}
        />
      )}
      {entry && (
        <div className="notice">
          <p>
            {queued
              ? "Your wallet signed nonce " +
                queued.signedNonce +
                ", but Anvil expects nonce " +
                queued.nextNonce +
                ". This request is queued and has not changed the allowances or balance."
              : entry.hash
                ? "Conversion request submitted. Verify it before signing again."
                : "Wallet response unknown. Check wallet activity for the transaction hash."}
          </p>
          {queued && (
            <button className="outline" disabled={busy} onClick={discard}>
              Discard queued local request
            </button>
          )}
          {entry.hash ? (
            <>
              <CopyValue
                full
                value={entry.hash}
                label="conversion transaction hash"
              />
              <button
                className="outline"
                disabled={busy}
                onClick={() => void run(() => reconcile())}
              >
                Verify conversion request
              </button>
            </>
          ) : (
            <form className="redemptionForm" onSubmit={recover}>
              <label htmlFor="conversion-recovery-hash">
                Conversion hash from wallet activity
              </label>
              <input
                id="conversion-recovery-hash"
                autoComplete="off"
                required
                maxLength={66}
                name="hash"
              />
              <button className="outline" disabled={busy}>
                Verify conversion request
              </button>
            </form>
          )}
        </div>
      )}
      {cleared && (
        <p role="status">
          Queued request removed from Anvil. If your wallet still proposes the
          old nonce, use the current Anvil nonce in the wallet or use a fresh
          disposable account.
        </p>
      )}
      {receipt && (
        <div className="proof" aria-live="polite">
          <strong>
            {receipt.status === "reverted"
              ? "Transaction reverted"
              : receipt.delivered === undefined
                ? "Allowance transaction verified"
                : "Conversion verified · " +
                  display(receipt.delivered, 6) +
                  " USDC"}
          </strong>
          <CopyValue
            full
            value={receipt.hash}
            label="verified conversion transaction hash"
          />
        </div>
      )}
      {busy && <p role="status">Checking local conversion…</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
