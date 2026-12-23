import { BasketPanel } from "./BasketPanel";
import { basketMarket } from "./basket";
import { FixedLoans } from "./FixedLoans";
import { SANDBOX } from "../network/local";
import { lendingError, RevertedTransaction } from "./feedback";
import { useTransactionNotice } from "../TransactionNotice";
import { useEffect, useState } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import { zeroAddress } from "viem";
import type { Account } from "../account";
import type { Config } from "../network/local";
import { explain } from "../network/errors";
import { amount, display } from "../amounts";
import { CopyValue } from "../ui";
import {
  actions,
  ceiling,
  collateralValue,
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
};
const dollars = (n: bigint) => display(n, 6) + " USDC";
const ratio = (a: bigint, b: bigint) =>
  b ? percent((a * 10n ** 18n) / b) : "0%";
function health(s: Snapshot) {
  if (!s.debt) return "No debt";
  if (!s.basket?.quote) return "Price unavailable";
  if (s.debt > s.limit) return "Liquidatable";
  if (s.debt * 10n >= s.limit * 9n) return "Near liquidation";
  return "Healthy";
}
function Market({
  s,
  borrow,
  connected,
}: {
  s: Snapshot;
  borrow: boolean;
  connected: boolean;
}) {
  const label = borrow ? "Borrow APR" : "Supply APR";
  const apr = percent(borrow ? s.apr : s.supplyApr);
  const utilization = ratio(s.borrowed, s.total);
  return (
    <section className="loanMarket">
      <div className="loanHero">
        {connected ? (
          <>
            <span>{borrow ? "Outstanding debt" : "Your supply"}</span>
            <h2>
              {display(borrow ? s.debt : s.supply, 6)} <small>USDC</small>
            </h2>
            <div className="loanPair">
              <span>{label}</span>
              <strong>{apr}</strong>
            </div>
          </>
        ) : (
          <>
            <span>{label}</span>
            <h2>{apr}</h2>
            <span>Variable market rate</span>
          </>
        )}
      </div>
      <dl>
        {(borrow && connected
          ? [
              ["Collateral", display(s.collateral) + " Compute"],
              ...(s.basket ? [["Position health", health(s)]] : []),
              [
                "Liquidation threshold",
                s.basket?.quote === null ? "Unavailable" : dollars(s.limit),
              ],
              [
                "Loan to value",
                s.basket?.quote === null
                  ? "Unavailable"
                  : ratio(s.debt, collateralValue(s.collateral, s.basket)),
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
      if (s.basket?.quote === null)
        return (
          "Collateral after deposit · " + display(s.collateral + n) + " Compute"
        );
      return (
        "Liquidation threshold after deposit · " +
        dollars(ceiling(s.collateral + n, s.basket))
      );
    case "Borrow":
      return (
        "Loan to value after borrowing · " +
        ratio(s.debt + n, collateralValue(s.collateral, s.basket))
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
export function Lending(props: Props) {
  const [pooled, setPooled] = useState(() => basketMarket(props.config));
  if (import.meta.env.MODE === "mainnet") return <FixedLoans {...props} />;
  if (SANDBOX) return <p>Local loans are unavailable in this sandbox.</p>;
  return (
    <>
      {props.config.lendingOracle && (
        <div className="loanTabs" role="group" aria-label="Lending market">
          <button aria-pressed={!pooled} onClick={() => setPooled(false)}>
            Fixed term
          </button>
          <button aria-pressed={pooled} onClick={() => setPooled(true)}>
            Morpho simulation
          </button>
        </div>
      )}
      {pooled && props.config.lendingOracle ? (
        <Morpho {...props} />
      ) : (
        <FixedLoans {...props} />
      )}
    </>
  );
}
function Morpho({ view, config, account }: Props) {
  const notify = useTransactionNotice();
  const borrow = view === "Borrow";
  const [action, select] = useState<Action>(actions[view][0]);
  const [text, setText] = useState("");
  const [s, setState] = useState<Snapshot>();
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const busy = refreshing || submitting;
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  const owner = account?.address ?? zeroAddress;
  function reportError(error: unknown) {
    const message = lendingError(error);
    notify(
      message,
      "attention",
      error instanceof RevertedTransaction ? error.hash : undefined,
    );
    if (error instanceof Error && error.message === "Request declined.") return;
    setError(message);
    setState(undefined);
  }
  useEffect(() => {
    if (!config.lendingOracle) return;
    let active = true;
    async function load() {
      setRefreshing(true);
      setError("");
      try {
        const hash =
          account && (await confirm(pendingKey(config, owner), owner));
        const latest = await snapshot(config, owner);
        if (active) {
          setState(latest);
          if (hash) {
            notify("Your transaction is confirmed.", "success", hash);
          }
        }
      } catch (e) {
        if (active) {
          reportError(e);
        }
      } finally {
        if (active) setRefreshing(false);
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
    setSubmitting(true);
    setError("");
    try {
      setState(await advanceDay(config, account));
      setText("");
      notify("One day elapsed. Balances updated.");
    } catch (e) {
      reportError(e);
    } finally {
      setSubmitting(false);
    }
  }
  async function send(step: Step) {
    if (!account || !s || busy) return;
    setSubmitting(true);
    setError("");
    try {
      const hash = await submit(config, account, action, n, step, s);
      const paidInFull =
        action === "Repay" && step === "Confirm" && n === s.debt;
      const message = lendingMessage(action, step, display(n, decimals), unit);
      notify(
        paidInFull
          ? message + " Select Release to return your Compute."
          : message,
        "success",
        hash,
      );
      if (step === "Confirm") setText("");
      try {
        setState(await snapshot(config, owner));
      } catch {
        setError(
          "Your transaction went through. Refresh to see your new balance.",
        );
        setState(undefined);
      }
    } catch (e) {
      reportError(e);
    } finally {
      setSubmitting(false);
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
        {basketMarket(config)
          ? "Local Morpho simulation · Test funds and simulated basket prices"
          : `Local simulation · Fixed price of ${price} USDC per Compute · Test funds only`}
      </p>
      {error && <p role="alert">{error}</p>}
      {s && submitting && <p role="status">Checking your transaction…</p>}
      {refreshing && <p role="status">Checking the lending market…</p>}
      {s?.basket && <BasketPanel basket={s.basket} />}
      {s && (
        <div className="loanGrid">
          <Market s={s} borrow={borrow} connected={!!account} />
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
                <p>Sign in to see your balance and get started.</p>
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
                    aria-describedby={
                      issue ? "loanAvailable loanError" : "loanAvailable"
                    }
                    onChange={(e) => {
                      setText(e.target.value);
                    }}
                  />
                  <button
                    disabled={busy || !max}
                    onClick={() => {
                      setText(display(max, decimals));
                    }}
                  >
                    Max
                  </button>
                </div>
                <p id="loanAvailable">
                  Available to {action.toLowerCase()} · {display(max, decimals)}{" "}
                  {unit}
                </p>
                {issue ? (
                  <p id="loanError" role="alert">
                    {issue}
                  </p>
                ) : n > 0n ? (
                  <>
                    <p>{preview(action, s, n)}</p>
                    {((action === "Borrow" &&
                      s.debt + n > (s.limit * 9n) / 10n) ||
                      (action === "Release" &&
                        s.debt >
                          (ceiling(s.collateral - n, s.basket) * 9n) /
                            10n)) && (
                      <p role="alert">
                        Close to liquidation. Interest alone could put this
                        position over the limit.
                      </p>
                    )}
                  </>
                ) : !max ? (
                  <p>
                    {s.basket?.quote === null &&
                    (action === "Borrow" || action === "Release")
                      ? "Refresh the basket prices first."
                      : action === "Borrow"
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
            {s.basket && " It also expires basket prices."}
          </p>
          <button
            className="outline"
            disabled={busy || !!s.tokenApproval || !!s.cashApproval}
            onClick={advance}
          >
            Advance one day
          </button>
        </section>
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
