import { privyWalletName } from "../auth/embedded";
import { useTransactionNotice } from "../TransactionNotice";
import { useEffect, useState } from "react";
import type { Account } from "../account";
import { display } from "../amounts";
import { usePortfolioWallet } from "../contributor/portfolio/WalletContext";
import { WalletPicker } from "../dashboard/wallet";
import { explain } from "../network/errors";
import type { Config } from "../network/local";
import { CopyValue, Modal, TxHash } from "../ui";
import { quotePurchase, type PurchaseQuote } from "./purchase";
import {
  pendingPurchase,
  submitPurchase,
  verifyPurchase,
} from "./purchaseJournal";
import "./team.css";

type Props = {
  config: Config;
  onPurchased: () => void;
  heading?: string;
  connect?: () => void;
};
type Receipt = NonNullable<Awaited<ReturnType<typeof verifyPurchase>>>;
type Pending = ReturnType<typeof pendingPurchase>;

function PurchaseAmounts({ quote }: { quote: PurchaseQuote }) {
  return (
    <>
      <dl className="buyAmounts">
        <dt>You spend</dt>
        <dd>{display(quote.value)} HYPE + gas</dd>
        <dt>Estimated</dt>
        <dd>{display(quote.estimated)} Compute</dd>
        <dt>Minimum</dt>
        <dd>{display(quote.floor)} Compute</dd>
        <dt>Available</dt>
        <dd>{display(quote.balance)} HYPE</dd>
      </dl>
      <small>
        Montra pool at block {quote.blockNumber.toLocaleString("en-US")}. The
        USD estimate uses {display(quote.sampleUsdc * 100n, 6)} USDC per HYPE.
        The 1% limit protects the Compute quantity only.
      </small>
      {quote.balance <= quote.value && (
        <p role="alert">
          Insufficient HYPE. Lower the budget to leave room for gas.
        </p>
      )}
    </>
  );
}

function PurchaseForm({
  config,
  account,
  onPurchased,
}: Props & { account: Account }) {
  const notify = useTransactionNotice();
  const [budget, setBudget] = useState("100");

  const [quote, setQuote] = useState<PurchaseQuote>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [transaction, setTransaction] = useState<
    | { pending?: Pending; receipt?: never }
    | { receipt: Receipt; pending?: never }
  >({});
  const { pending, receipt } = transaction;
  const [hash, setHash] = useState("");

  const buyer = account.address;

  useEffect(() => {
    if (pending || receipt || busy || error) return;
    let active = true;
    let expiry: number;
    const timer = window.setTimeout(async () => {
      try {
        const saved = pendingPurchase(config, buyer);
        if (saved) {
          setTransaction({ pending: saved });
          return;
        }
        const result = await quotePurchase(config, buyer, budget);
        if (!active) return;
        setQuote(result);
        expiry = window.setTimeout(() => {
          setQuote(undefined);
          setError("Quote expired. Refresh to review the latest amounts.");
        }, 105000);
      } catch (e) {
        if (active) setError(explain(e));
      }
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
      clearTimeout(expiry);
    };
  }, [buyer, config, budget, pending, receipt, busy, error]);

  async function buyOrVerify() {
    if (busy || (!quote && !pending)) return;
    setBusy(true);
    setError("");
    try {
      if (!pending && quote) await submitPurchase(config, account, quote);
      const saved = pendingPurchase(config, buyer);
      setTransaction({ pending: saved });
      if (!saved) throw Error("Check wallet history before trying again.");
      if (saved.hash && !pending)
        notify(
          "Transaction signed. Waiting for Elysium confirmation…",
          "success",
          saved.hash,
        );
      if (!saved.hash && !hash) return;
      const result = await verifyPurchase(config, buyer, hash);
      setTransaction({});
      setQuote(undefined);
      if (!result)
        throw Error("Purchase reverted. Refresh the quote to try again.");
      setTransaction({ receipt: result });
      notify(
        "You received " + display(result.delivered) + " Compute.",
        "success",
        result.hash,
      );
      onPurchased();
    } catch (e) {
      const message = explain(e);
      setQuote(undefined);
      setError(message);
      notify(message, "attention");
    } finally {
      setBusy(false);
    }
  }
  if (receipt)
    return (
      <>
        <strong role="status">Purchase verified</strong>
        <p>
          {display(receipt.delivered)} Compute received by {buyer}.
        </p>
        <p>New balance · {display(receipt.balance)} Compute</p>
        <small>
          Spent {display(receipt.value)} HYPE plus {display(receipt.gas)} HYPE
          in gas at block {receipt.block.toLocaleString("en-US")}. No invoices
          were paid.
        </small>
        <TxHash
          full
          label="purchase transaction hash"
          hash={receipt.hash}
        />
      </>
    );
  if (pending && busy) return <p role="status">Confirming purchase…</p>;
  if (pending)
    return (
      <>
        <p role="status">
          Purchase pending. Check your wallet before continuing. Do not buy
          again.
        </p>
        {pending.hash ? (
          <TxHash
            full
            label="purchase transaction hash"
            hash={pending.hash}
          />
        ) : (
          <label>
            Transaction hash
            <input
              value={hash}
              onChange={(e) => setHash(e.target.value.trim())}
            />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <button
          className="action"
          disabled={busy || (!hash && !pending.hash)}
          onClick={buyOrVerify}
        >
          Check purchase
        </button>
      </>
    );
  return (
    <>
      <p>
        Buy Montra Compute with HYPE. The shares go to your connected wallet.
      </p>
      <CopyValue full label="receiving wallet" value={buyer} />
      <label>
        Budget in USD
        <input
          inputMode="decimal"
          autoComplete="off"
          maxLength={16}
          disabled={busy}
          value={budget}
          onChange={(e) => {
            setQuote(undefined);
            setError("");
            setBudget(e.target.value);
          }}
        />
      </label>
      {quote ? (
        <PurchaseAmounts quote={quote} />
      ) : (
        !error && <p role="status">Checking the pool…</p>
      )}
      {error && <p role="alert">{error}</p>}
      {!config.computePurchases && (
        <p role="status">Quotes only. Purchases are unavailable.</p>
      )}
      {error && !quote ? (
        <button
          className="outline"
          disabled={busy}
          onClick={() => {
            setError("");
          }}
        >
          Refresh quote
        </button>
      ) : (
        <button
          className="action"
          disabled={
            busy ||
            !config.computePurchases ||
            !quote ||
            quote.balance <= quote.value
          }
          onClick={buyOrVerify}
        >
          {busy ? "Checking purchase…" : "Buy Compute"}
        </button>
      )}
    </>
  );
}

export function BuyCompute(props: Props) {
  const { account, setAccount } = usePortfolioWallet();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <div className="buyCompute">
        <div>
          <strong>{props.heading ?? "Need Compute for payroll?"}</strong>
          <small>Buy shares with HYPE in one transaction.</small>
        </div>
        <button
          className="outline"
          onClick={() => {
            if (!account && props.connect) props.connect();
            else setOpen(true);
          }}
        >
          Buy now
        </button>
      </div>
      {open &&
        (account && !account.local ? (
          account.name === privyWalletName ? (
            <section className="sheet body stack">
              <h2>Buy Compute</h2>
              <PurchaseForm
                key={account.address}
                {...props}
                account={account}
              />
              <button className="outline" onClick={close}>
                Close
              </button>
            </section>
          ) : (
            <Modal title="Buy Compute" onClose={close}>
              <PurchaseForm
                key={account.address}
                {...props}
                account={account}
              />
            </Modal>
          )
        ) : (
          <WalletPicker
            browserOnly
            config={props.config}
            onChange={setAccount}
            close={close}
          />
        ))}
    </>
  );
}
