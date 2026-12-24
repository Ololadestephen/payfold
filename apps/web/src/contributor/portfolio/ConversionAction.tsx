import { MAINNET } from "../../network/release";
import { TransferForm } from "../../payroll/TransferForm";
import { useTransactionNotice } from "../../TransactionNotice";
import { usePortfolioWallet } from "./WalletContext";
import { usePortfolioAction } from "./controls/usePortfolioAction";
import { useEffect, useState, type FormEvent } from "react";
import { isAddressEqual, isHash, zeroHash, type Address, type Hex } from "viem";
import type { Account } from "../../account";
import { amount, display } from "../../amounts";
import { explain } from "../../network/errors";
import {
  conversionPermit2,
  conversionPin,
  conversionRouter,
  type ConversionStep,
} from "../../network/conversionRoute";
import { loadConfig, type Config } from "../../network/local";
import { CopyValue, Modal, TxHash, date } from "../../ui";
import { WalletPicker } from "../../dashboard/wallet";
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
        Block {state.block.toLocaleString("en-US")}. Network fees are separate.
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
  shares: initialShares,
  expanded = false,
  verifiedConfig,
}: {
  holder: Address;
  block: bigint;
  shares?: bigint;
  expanded?: boolean;
  verifiedConfig?: Config;
}) {
  const notify = useTransactionNotice();
  const [config, setConfig] = useState<Config>();
  const [shares, setShares] = useState("");
  const [open, setOpen] = useState(expanded);
  const { account, setAccount } = usePortfolioWallet();
  const signer =
    account && !account.local && isAddressEqual(account.address, holder)
      ? account
      : undefined;
  const [state, setState] = useState<ConversionState>();
  const [dialog, setDialog] = useState<
    { review: ConversionReview; account: Account } | "wallet"
  >();
  const { busy, error, setError, run } = usePortfolioAction();
  const [{ entry, receipt, queued, cleared }, setProgress] = useState<Progress>(
    {},
  );
  const panelOpen = open || expanded;
  const availableShares = state?.balance ?? initialShares ?? 0n;

  useEffect(() => {
    if (block <= conversionPin) return;
    let active = true;
    void (verifiedConfig ? Promise.resolve(verifiedConfig) : loadConfig())
      .then((loaded) => {
        if (!active || BigInt(loaded.deploymentBlock) <= conversionPin) return;
        setConfig(loaded);
        setProgress({ entry: pendingConversion(loaded, holder) });
      })
      .catch((failure) => {
        if (active) setError(explain(failure));
      });
    return () => {
      active = false;
    };
  }, [holder, block, verifiedConfig]);

  useEffect(() => {
    if (!config || state || (!panelOpen && !entry)) return;
    let active = true;
    void conversionState(config, holder).then(
      (current) => {
        if (active) setState(current);
      },
      (failure) => {
        if (active) setError(explain(failure));
      },
    );
    return () => {
      active = false;
    };
  }, [config, holder, panelOpen, entry, state]);

  if (!config) return null;
  const local = config;

  function prepare(revoke?: "token" | "router") {
    if (!signer) return;
    setProgress({});
    void run(async () => {
      const current = await reviewConversion(
        local,
        holder,
        revoke ? 0n : amount(shares),
        { revoke },
      );
      setState(current.state);
      setDialog({ account: signer, review: current });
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
      if (outcome.status === "reverted")
        notify(
          "Your conversion didn’t go through. Review the quote before trying again.",
          "attention",
          outcome.hash,
        );
      else
        notify(
          outcome.delivered === undefined
            ? "Your conversion allowance was updated."
            : "Conversion complete. You received " +
                display(outcome.delivered, 6) +
                " USDC.",
          "success",
          outcome.hash,
        );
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
    if (!dialog || dialog === "wallet" || !signer || signer !== dialog.account)
      return;
    setDialog(undefined);
    void run(async () => {
      try {
        await submitConversion(local, signer, holder, dialog.review);
      } finally {
        const pending = pendingConversion(local, holder);
        setProgress({ entry: pending });
        if (pending?.hash)
          notify(
            "Transaction signed. Waiting for Elysium confirmation…",
            "success",
            pending.hash,
          );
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
      className="overviewConversion"
      aria-labelledby="local-conversion-heading"
    >
      <details
        className="overviewPanel"
        id="convert-panel"
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary id="local-conversion-heading" onClick={() => setOpen(true)}>
          {MAINNET ? "Convert to USDC" : "Convert to USDC on the local fork"}
        </summary>
        <p className="hint">
          You may need two approvals before the swap. Only the swap spends
          Compute.
        </p>
        {state && (
          <details className="overviewPanel balanceDetails">
            <summary>Approval details</summary>
            <dl className="connection">
              <dt>Compute approval for Permit2</dt>
              <dd>{display(state.allowed)} Compute</dd>
              <dt>Router allowance</dt>
              <dd>
                {display(state.granted)} Compute
                {state.granted > 0n &&
                  (BigInt(state.expiry) <= state.timestamp
                    ? " (expired)"
                    : " until " + date(BigInt(state.expiry)))}
              </dd>
            </dl>
          </details>
        )}
        {!entry && (
          <>
            {!account && (
              <button
                className="outline"
                disabled={busy}
                onClick={() => setDialog("wallet")}
              >
                Sign in with a wallet
              </button>
            )}
            {account && !signer && (
              <p className="hint">
                Disconnect your current wallet and sign in with the wallet that
                holds this Compute.
              </p>
            )}
            {signer && (
              <>
                <form
                  className="redemptionForm"
                  onSubmit={(event) => {
                    event.preventDefault();
                    prepare();
                  }}
                >
                  <label htmlFor="local-conversion-shares">
                    Compute to convert
                  </label>
                  <input
                    id="local-conversion-shares"
                    placeholder="0.00"
                    inputMode="decimal"
                    autoComplete="off"
                    required
                    value={shares}
                    onChange={(event) => setShares(event.target.value)}
                  />
                  {availableShares > 0n && (
                    <button
                      type="button"
                      className="outline"
                      disabled={busy}
                      onClick={() => setShares(display(availableShares))}
                    >
                      Use all Compute
                    </button>
                  )}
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
      </details>
      {dialog === "wallet" && !account && (
        <WalletPicker
          browserOnly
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
      {dialog && dialog !== "wallet" && dialog.account === signer && (
        <Review
          review={dialog.review}
          holder={holder}
          close={() => setDialog(undefined)}
          sign={sign}
        />
      )}
      {entry && !(busy && entry.hash) && (
        <div className="notice">
          <p>
            {queued
              ? "Your wallet signed nonce " +
                queued.signedNonce +
                (MAINNET
                  ? ", but Elysium expects nonce "
                  : ", but Anvil expects nonce ") +
                queued.nextNonce +
                ". This request is queued and has not changed the allowances or balance."
              : entry.hash
                ? "Conversion request submitted. Verify it before signing again."
                : "Wallet response unknown. Check wallet activity for the transaction hash."}
          </p>
          {import.meta.env.MODE !== "mainnet" && queued && (
            <button className="outline" disabled={busy} onClick={discard}>
              Discard queued local request
            </button>
          )}
          {entry.hash ? (
            <>
              <TxHash
                full
                hash={entry.hash}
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
      {!MAINNET && cleared && (
        <p role="status">
          Queued request removed from Anvil. If your wallet still proposes the
          old nonce, use the current Anvil nonce in the wallet or use a fresh
          disposable account.
        </p>
      )}
      {receipt &&
        (receipt.status === "reverted" || receipt.delivered !== undefined) && (
          <div
            className={
              receipt.status === "reverted" ? "proof reverted" : "proof"
            }
            aria-live="polite"
          >
            <strong>
              {receipt.status === "reverted"
                ? "Transaction reverted"
                : "Conversion verified for " +
                  display(receipt.delivered!, 6) +
                  " USDC"}
            </strong>
            <TxHash
              full
              hash={receipt.hash}
              label="verified conversion transaction hash"
            />
          </div>
        )}
      {signer && (config.fixedTerm || config.lendingOracle) && (
        <details className="overviewPanel">
          <summary>Send USDC</summary>
          <TransferForm
            key={receipt?.hash}
            currency="USDC"
            config={config}
            initial={
              receipt?.delivered ? display(receipt.delivered, 6) : undefined
            }
          />
        </details>
      )}
      {busy && <p role="status">Checking conversion…</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
