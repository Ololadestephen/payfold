import { useTransactionNotice } from "../../TransactionNotice";
import { usePortfolioWallet } from "./WalletContext";
import { usePortfolioAction } from "./controls/usePortfolioAction";
import { Fragment, useState, type FormEvent } from "react";
import { isAddressEqual, isHash, zeroHash, type Hex } from "viem";
import type { Account } from "../../account";
import { display } from "../../amounts";
import { client, loadConfig, type Config } from "../../network/local";
import { assets } from "../../network/montra";
import { CopyValue, Delivery, Modal, TxHash } from "../../ui";
import { WalletPicker } from "../../dashboard/wallet";
import type { PortfolioSnapshot } from "./readPortfolio";
import { verifyRedemption, type RedemptionTerms } from "./redemption";
import {
  clearRedemption,
  readRedemption,
  submitRedemption,
  type RedemptionAttempt,
} from "./redemptionJournal";

type Verified = Extract<
  Awaited<ReturnType<typeof verifyRedemption>>,
  { status: "verified" }
>;

function Review({
  terms,
  close,
  confirm,
  busy,
}: {
  terms: RedemptionTerms;
  close: () => void;
  confirm: () => void;
  busy: boolean;
}) {
  return (
    <Modal title="Confirm redemption" onClose={close}>
      <p>
        Redeem <strong>{display(terms.shares)} Compute</strong> on Elysium. The
        four tokens go to the signing wallet. Gas is separate.
      </p>
      <CopyValue full value={terms.holder} label="holder address" />
      <dl className="connection">
        {assets.map(({ symbol, decimals }, index) => (
          <Fragment key={symbol}>
            <dt>Minimum {symbol}</dt>
            <dd>{display(terms.floors[index], decimals)}</dd>
          </Fragment>
        ))}
      </dl>
      <button className="primary" disabled={busy} onClick={confirm}>
        Sign redemption
      </button>
    </Modal>
  );
}

export function RedemptionAction({
  snapshot,
  terms,
}: {
  snapshot: PortfolioSnapshot;
  terms?: RedemptionTerms;
}) {
  const { holder } = snapshot;
  const notify = useTransactionNotice();
  const [config, setConfig] = useState<Config>();
  const { account, setAccount } = usePortfolioWallet();
  const [dialog, setDialog] = useState<"wallet" | Account>();
  const [attempt, setAttempt] = useState<RedemptionAttempt>();
  const [receipt, setReceipt] = useState<{
    request: RedemptionAttempt & { hash: Hex };
    delivery: Verified;
  }>();
  const { busy, error, setError, run } = usePortfolioAction();
  const [recoveryHash, setRecoveryHash] = useState("");

  async function reconcile(
    local: Config,
    request: RedemptionAttempt,
    suppliedHash?: Hex,
  ) {
    setAttempt(request);
    const hash = request.hash ?? suppliedHash;
    if (!hash) return;
    const delivery = await verifyRedemption(
      local,
      request.terms,
      hash,
      request.origin,
    );
    clearRedemption(local, request);
    setAttempt(undefined);
    if (delivery.status === "reverted") throw Error("Redemption reverted.");
    notify("Your Compute redemption is verified.", "success", hash);
    setReceipt({ request: { ...request, hash }, delivery });
  }

  function recover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!config || !attempt?.origin || attempt.hash) return;
    const hash = recoveryHash.trim().toLowerCase();
    if (!isHash(hash) || hash === zeroHash) {
      setError("Enter a valid transaction hash.");
      return;
    }
    void run(() => reconcile(config, attempt, hash));
  }

  function open() {
    void run(async () => {
      const local = await loadConfig();
      setConfig(local);
      const saved = readRedemption(local, holder);
      if (saved) await reconcile(local, saved);
      else if (terms) {
        if (account && !isAddressEqual(account.address, holder))
          throw Error(
            "Disconnect your current wallet and connect the wallet that holds these Compute shares.",
          );
        setDialog(account ?? "wallet");
      } else setError("No pending redemption for this wallet.");
    });
  }

  function sign() {
    if (
      !config ||
      !account ||
      !terms ||
      dialog !== account ||
      !isAddressEqual(account.address, terms.holder)
    )
      return;
    setDialog(undefined);
    void run(async () => {
      if (
        (await client.getBlock({ blockNumber: snapshot.block })).hash !==
        snapshot.blockHash
      )
        throw Error("Portfolio block changed. Review a fresh estimate.");
      await submitRedemption(config, account, terms);
      const saved = readRedemption(config, terms.holder);
      if (saved?.hash)
        notify(
          "Transaction signed. Waiting for Elysium confirmation…",
          "success",
          saved.hash,
        );
      if (saved) await reconcile(config, saved);
    });
  }

  return (
    <div className="redeemAction">
      {!receipt && !attempt && (
        <button className="outline" disabled={busy} onClick={open}>
          {terms ? "Review redemption" : "Check previous redemption"}
        </button>
      )}
      {dialog === "wallet" && !account && config && (
        <WalletPicker
          config={config}
          close={() => setDialog(undefined)}
          onChange={(selected) => {
            if (selected && !isAddressEqual(selected.address, holder)) {
              setDialog(undefined);
              setError("Connect the wallet that holds these Compute shares.");
              return;
            }
            setAccount(selected);
            setDialog(selected);
          }}
        />
      )}
      {account && dialog === account && terms && (
        <Review
          terms={terms}
          close={() => setDialog(undefined)}
          confirm={sign}
          busy={busy}
        />
      )}
      {busy && <p role="status">Checking redemption…</p>}
      {attempt && !(busy && attempt.hash) && (
        <div className="notice">
          <p>
            {attempt.hash
              ? "Redemption submitted. Check confirmation before repeating."
              : "Wallet response unknown. Check the wallet activity before taking further action."}
          </p>
          {attempt.hash && config && (
            <>
              <TxHash
                full
                hash={attempt.hash}
                label="redemption transaction hash"
              />
              <button
                className="outline"
                disabled={busy}
                onClick={() => void run(() => reconcile(config, attempt))}
              >
                Verify redemption
              </button>
            </>
          )}
          {!attempt.hash && attempt.origin && (
            <form className="redemptionForm" onSubmit={recover}>
              <label
                htmlFor={
                  terms ? "redemption-review-hash" : "redemption-history-hash"
                }
              >
                Transaction hash from wallet activity
              </label>
              <input
                id={
                  terms ? "redemption-review-hash" : "redemption-history-hash"
                }
                value={recoveryHash}
                autoComplete="off"
                spellCheck={false}
                maxLength={66}
                required
                onChange={(event) => setRecoveryHash(event.target.value)}
              />
              <button className="outline" disabled={busy}>
                Verify transaction hash
              </button>
            </form>
          )}
          {!attempt.hash && !attempt.origin && (
            <p>
              This older request was saved without the wallet nonce needed for
              hash recovery.
            </p>
          )}
        </div>
      )}
      {receipt && (
        <div className="proof">
          <strong>Redemption verified</strong>
          <TxHash
            full
            hash={receipt.request.hash}
            label="redemption transaction hash"
          />
          <Delivery
            kind="settlement"
            floors={receipt.request.terms.floors}
            values={receipt.delivery.amounts}
            block={receipt.delivery.block}
          />
          <p>Check the portfolio again to refresh the wallet balances.</p>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
