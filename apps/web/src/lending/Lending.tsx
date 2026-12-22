import { useTransactionNotice } from "../TransactionNotice";
import { useEffect, useState } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import { zeroAddress, type Hex } from "viem";
import { browserWallets, type Account } from "../account";
import type { Config } from "../network/local";
import { explain } from "../network/errors";
import { amount, display } from "../amounts";
import { CopyValue } from "../ui";
import {
  actions,
  ceiling,
  inCompute,
  maximum,
  percent,
  validate,
  type Action,
  type Snapshot,
} from "./position";
import { core, price } from "./market";
import { snapshot } from "./read";
import {
  allowance,
  confirm,
  nextStep,
  pendingKey,
  submit,
  type Step,
} from "./trade";
import { advanceDay } from "./clock";
import "./lending.css";

type Props = {
  view: keyof typeof actions;
  config: Config;
  account?: Account;
  connect?: () => void;
};
const dollars = (n: bigint) => display(n, 6) + " USDC";
const ratio = (a: bigint, b: bigint) =>
  b ? percent((a * 10n ** 18n) / b) : "0%";
function Market({ s, borrow }: { s: Snapshot; borrow: boolean }) {
  const utilization = ratio(s.borrowed, s.total);
  return (
    <section className="loanMarket">
      <div className="loanHero">
        <span>{borrow ? "Outstanding debt" : "Your supply"}</span>
        <h2>
          {display(borrow ? s.debt : s.supply, 6)} <small>USDC</small>
        </h2>
        <div className="loanPair">
          <span>{borrow ? "Borrow APR" : "Supply APR"}</span>
          <strong>{percent(borrow ? s.apr : s.supplyApr)}</strong>
        </div>
      </div>
      <dl>
        {(borrow
          ? [
              ["Collateral", display(s.collateral) + " Compute"],
              ["Liquidation threshold", dollars(s.limit)],
              [
                "Loan to value",
                ratio(s.debt, (s.collateral * price) / 10n ** 12n),
              ],
            ]
          : [
              ["Total supplied", dollars(s.total)],
              ["Total borrowed", dollars(s.borrowed)],
            ]
        ).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        <div>
          <dt>Available liquidity</dt>
          <dd>{dollars(s.liquidity)}</dd>
        </div>
        <div>
          <dt>Market utilization</dt>
          <dd>{utilization}</dd>
        </div>
      </dl>
      <div className="loanBar">
        <div style={{ width: utilization }} />
      </div>
      <p>
        {borrow
          ? "At 38.5% loan to value, your collateral is at risk of liquidation. Interest increases your debt."
          : "Borrowers pay variable interest. Unpaid debt can reduce your balance. Withdrawals depend on available liquidity."}
      </p>
    </section>
  );
}
function preview(a: Action, s: Snapshot, n: bigint) {
  switch (a) {
    case "Deposit":
      return (
        "Liquidation threshold after deposit · " +
        dollars(ceiling(s.collateral + n))
      );
    case "Borrow":
      return (
        "Loan to value after borrowing · " +
        ratio(s.debt + n, (s.collateral * price) / 10n ** 12n)
      );
    case "Release":
      return "Collateral remaining · " + display(s.collateral - n) + " Compute";
    case "Repay":
      return "Debt remaining · " + dollars(s.debt - n);
    case "Supply":
      return "Estimated supply · " + dollars(s.supply + n);
    case "Withdraw":
      return "Estimated supply remaining · " + dollars(s.supply - n);
    default:
      throw Error("Unknown market action.");
  }
}
function lendingMessage(
  action: Action,
  step: Step,
  amount: string,
  unit: string,
) {
  if (step === "Revoke") return unit + " approval removed.";
  const quantity = amount + " " + unit;
  if (step === "Approve")
    return quantity + " approved. You can now confirm the next step.";
  const messages: Record<Action, string> = {
    Borrow: "You borrowed " + quantity + ".",
    Deposit: quantity + " deposited as collateral.",
    Repay: "You repaid " + quantity + ".",
    Release: quantity + " returned to your wallet.",
    Supply: "You supplied " + quantity + ".",
    Withdraw: "You withdrew " + quantity + ".",
  };
  return messages[action];
}
export function Lending({ view, config, account, connect }: Props) {
  const notify = useTransactionNotice();
  const borrow = view === "Borrow";
  const okx = browserWallets().some((wallet) => wallet.name === "OKX Wallet");
  const [action, select] = useState<Action>(actions[view][0]);
  const [text, setText] = useState("");
  const [s, setState] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<{ label: string; hash: Hex }>();
  const [advanced, setAdvanced] = useState(false);
  const [revision, refresh] = useState(0);
  const owner = account?.address ?? zeroAddress;
  useEffect(() => {
    if (!config.lendingOracle) return;
    let active = true;
    async function load() {
      setBusy(true);
      setError("");
      try {
        const hash =
          account && (await confirm(pendingKey(config, owner), owner));
        const latest = await snapshot(config, owner);
        if (active) {
          setState(latest);
          if (hash) {
            setReceipt({ label: "Transaction", hash });
            notify("Your transaction is confirmed.");
          }
        }
      } catch (e) {
        if (active) {
          setError(explain(e));
          setState(undefined);
        }
      } finally {
        if (active) setBusy(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [account, config, owner, revision, notify]);
  if (!config.lendingOracle)
    return (
      <section className="stack">
        <h1>{view}</h1>
        <p>
          Start the local lending fork to test this market. Run{" "}
          <code>npm run fork -- --lending</code> in apps/web.
        </p>
      </section>
    );
  const decimals = inCompute(action) ? 18 : 6;
  const unit = inCompute(action) ? "Compute" : "USDC";
  let n = 0n,
    issue = "";
  if (text && s)
    try {
      n = amount(text, decimals);
      validate(s, action, n);
    } catch (e) {
      issue = explain(e);
    }
  const max = s ? maximum(s, action) : 0n;
  const step = s ? nextStep(s, action, n) : "Confirm";
  const approved = s ? allowance(s, action) : 0n;
  async function advance() {
    if (!account || busy) return;
    setBusy(true);
    setError("");
    setAdvanced(false);
    setReceipt(undefined);
    try {
      setState(await advanceDay(config, account));
      setText("");
      setAdvanced(true);
    } catch (e) {
      setError(explain(e));
      setState(undefined);
    } finally {
      setBusy(false);
    }
  }
  async function send(step: Step) {
    if (!account || !s || busy) return;
    setAdvanced(false);
    setBusy(true);
    setError("");
    setReceipt(undefined);
    try {
      const hash = await submit(config, account, action, n, step, s);
      setReceipt({
        label:
          step === "Confirm"
            ? action
            : step === "Approve"
              ? "Approval"
              : "Revocation",
        hash,
      });
      notify(lendingMessage(action, step, display(n, decimals), unit));
      if (step === "Confirm") setText("");
      try {
        setState(await snapshot(config, owner));
      } catch {
        setError("Transaction confirmed. Balance update unavailable.");
        setState(undefined);
      }
    } catch (e) {
      const reason = explain(e);
      if (reason === "Request declined.")
        notify("You declined the wallet request.", "attention");
      else if (reason.startsWith("Transaction reverted."))
        notify("The transaction reverted. Check your approval.", "attention");
      else
        notify(
          "Please check the latest transaction details before trying again.",
          "attention",
        );
      setError(reason);
      setState(undefined);
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="loans">
      <div className="recordHead">
        <h1>{borrow ? "Borrow USDC" : "Earn on USDC"}</h1>
        <button
          className="outline"
          disabled={busy}
          onClick={() => refresh(revision + 1)}
        >
          <RefreshCw size={16} />
          Refresh
        </button>
      </div>
      <p>
        Local simulation · Fixed price of {String(price)} USDC per Compute ·
        Test funds only
      </p>
      {error && (
        <p role="alert">{error} Refresh to check the current position.</p>
      )}
      {!s && busy && <p role="status">Checking the lending market…</p>}
      {s && (
        <div className="loanGrid">
          <Market s={s} borrow={borrow} />
          <section className="loanForm">
            <div className="loanTabs" hidden={!account}>
              {actions[view].map((a) => (
                <button
                  key={a}
                  disabled={busy}
                  aria-pressed={a === action}
                  onClick={() => {
                    select(a);
                    setText("");
                    setReceipt(undefined);
                  }}
                >
                  {a}
                </button>
              ))}
            </div>
            {!account ? (
              <>
                <h2>
                  {borrow
                    ? "Use Compute as collateral"
                    : "Supply USDC to the market"}
                </h2>
                <p>
                  {borrow
                    ? "Choose Test recipient, deposit Compute, then borrow USDC. Repay the debt to release all your collateral."
                    : "Choose Test payer to manage the initial 100 USDC deposit or add more funds."}
                </p>
                {okx && (
                  <p>
                    For OKX, select Anvil 31337 using http://127.0.0.1:8547 and
                    choose your funded test wallet.
                  </p>
                )}
                <button className="primary" onClick={connect}>
                  {okx ? "Choose wallet" : "Choose test account"}
                </button>
              </>
            ) : (
              <>
                <div className="loanPair">
                  <span>Wallet balance</span>
                  <strong>
                    {display(inCompute(action) ? s.tokens : s.cash, decimals)}{" "}
                    {unit}
                  </strong>
                </div>
                <label htmlFor="loanAmount">
                  {action} amount ({unit})
                </label>
                <div className="loanInput">
                  <input
                    id="loanAmount"
                    disabled={busy}
                    inputMode="decimal"
                    placeholder="0.00"
                    value={text}
                    aria-invalid={!!issue}
                    onChange={(e) => {
                      setText(e.target.value);
                      setReceipt(undefined);
                    }}
                  />
                  <button
                    disabled={busy || !max}
                    onClick={() => {
                      setText(display(max, decimals));
                      setReceipt(undefined);
                    }}
                  >
                    Max
                  </button>
                </div>
                <p>
                  Available to {action.toLowerCase()} · {display(max, decimals)}{" "}
                  {unit}
                </p>
                {issue ? (
                  <p role="alert">{issue}</p>
                ) : n > 0n ? (
                  <>
                    <p>{preview(action, s, n)}</p>
                    {((action === "Borrow" &&
                      s.debt + n > (s.limit * 9n) / 10n) ||
                      (action === "Release" &&
                        s.debt > (ceiling(s.collateral - n) * 9n) / 10n)) && (
                      <p role="alert">
                        Close to liquidation. Interest alone could put this
                        position over the limit.
                      </p>
                    )}
                  </>
                ) : !max ? (
                  <p>
                    {action === "Borrow"
                      ? "Deposit Compute and check available liquidity first."
                      : action === "Release"
                        ? "Check collateral and repay any outstanding debt."
                        : "No amount available for this action."}
                  </p>
                ) : null}
                {approved > 0n && (
                  <div className="loanPair">
                    <span>
                      Approved · {display(approved, decimals)} {unit}
                    </span>
                    <button
                      className="outline"
                      disabled={busy}
                      onClick={() => send("Revoke")}
                    >
                      Revoke
                    </button>
                  </div>
                )}
                {step === "Revoke" ? (
                  <p>
                    Revoke the existing approval or return to the approved
                    amount.
                  </p>
                ) : (
                  <button
                    disabled={busy || !n || !!issue}
                    className="primary"
                    onClick={() => send(step)}
                  >
                    {step === "Approve"
                      ? "Approve " + unit
                      : action + " " + unit}
                    <ArrowRight size={18} />
                  </button>
                )}
                {step === "Approve" && (
                  <p>
                    Approve only the entered amount, then confirm{" "}
                    {action.toLowerCase()} separately.
                  </p>
                )}
                {busy && <p role="status">Checking the local transaction…</p>}
              </>
            )}
          </section>
        </div>
      )}
      {s && account && s.borrowed > 0n && (
        <section className="loanClock">
          <p>
            Advance the entire local fork by 24 hours to see interest accrue.
            This can expire invoices for everyone on this fork.
          </p>
          <button
            className="outline"
            disabled={busy || !!s.tokenApproval || !!s.cashApproval}
            onClick={advance}
          >
            Advance one day
          </button>
          {advanced && (
            <strong role="status">One day elapsed. Balances updated.</strong>
          )}
        </section>
      )}
      {receipt && (
        <div role="status" className="loanReceipt">
          <strong>{receipt.label} confirmed</strong>
          <CopyValue value={receipt.hash} label="lending transaction hash" />
        </div>
      )}
      {s && (
        <div className="loanFoot">
          Block {String(s.block)} · Morpho market{" "}
          <CopyValue label="market contract" value={core} />
          <a href={borrow ? "#/earn" : "#/borrow"}>
            {borrow ? "Earn on USDC" : "Borrow USDC"} →
          </a>
        </div>
      )}
    </article>
  );
}
