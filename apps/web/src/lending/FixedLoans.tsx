import { useEffect, useState } from "react";
import { getAddress, isAddress, isAddressEqual, zeroAddress } from "viem";
import { RefreshCw } from "lucide-react";
import { display } from "../amounts";
import type { Account } from "../account";
import { RepaymentCalculator } from "./RepaymentCalculator";
import { defaultSplit } from "./defaultSplit";
import { MAINNET, type Config } from "../network/local";
import { compute, usdc } from "./market";
import { CopyValue } from "../ui";
import { useTransactionNotice } from "../TransactionNotice";
import { lendingError, RevertedTransaction } from "./feedback";
import { confirm, fixedKey } from "./trade";
import {
  action,
  book,
  day,
  offer,
  pageSize,
  submitFixed,
  type Book,
  type Listing,
  type Request,
} from "./fixed";

type Controls = { state: Book; busy: boolean; send: (r: Request) => void };
const cash = (n: bigint) => display(n, 6) + " USDC";
const shares = (n: bigint) => display(n) + " Compute";
const millisecondsPerSecond = 1000;
const time = (seconds: bigint) =>
  new Date(Number(seconds) * millisecondsPerSecond).toUTCString();
const initial = {
  principal: "",
  collateral: "",
  repayment: "",
  duration: "30",
  borrower: "",
};
const success = {
  createOffer: "Your loan offer is live.",
  acceptOffer: "You borrowed USDC. Check the repayment deadline.",
  cancelOffer: "Offer cancelled. Check the remaining USDC approval.",
  repayLoan: "Loan repaid. Your Compute has been returned.",
  claimCollateral: "Collateral split between both wallets.",
  withdrawRepayment: "Held USDC repayment withdrawn.",
  extendGraceOnUsdcPause:
    "Grace deadline extended while USDC transfers are restricted.",
  revoke: "Approval removed.",
};

function Next({ request, ...c }: Controls & { request: Request }) {
  let step;
  try {
    step = action(c.state, request);
  } catch (error) {
    return <p>{(error as Error).message}</p>;
  }
  return (
    <>
      <button
        className={request.kind === "cancelOffer" ? "outline" : "primary"}
        disabled={c.busy}
        onClick={() => c.send(request)}
      >
        {step.label}
      </button>
      {step.asset && (
        <p>
          Approve only{" "}
          {step.asset === "Compute" ? shares(step.value) : cash(step.value)} for
          Payfold. Confirm the next action separately.
        </p>
      )}
    </>
  );
}

function NewOffer(c: Controls & { app: Config["address"] }) {
  const [fields, set] = useState(initial);
  const { state: s } = c;
  if (s.open)
    return (
      <p>
        Offer #{String(s.open)} is open. Cancel it before publishing another.
      </p>
    );
  if (s.debts)
    return <p>Settle your outstanding loans before publishing an offer.</p>;
  const field = (
    key: keyof typeof initial,
    label: string,
    placeholder: string,
  ) => (
    <label>
      {label}
      <input
        inputMode={key === "borrower" ? "text" : "decimal"}
        value={fields[key]}
        placeholder={placeholder}
        disabled={c.busy}
        onChange={(e) => set({ ...fields, [key]: e.target.value })}
      />
    </label>
  );
  let terms, issue;
  if (fields.principal && fields.collateral && fields.repayment) {
    try {
      terms = offer(fields, s.owner, c.app, s.timestamp);
    } catch (e) {
      issue = (e as Error).message;
    }
  }
  return (
    <div className="loanGrid">
      <section className="loanMarket">
        <div className="loanHero">
          <span>Wallet balance</span>
          <h2>{cash(s.USDC.balance)}</h2>
          <span>Fixed interest if repaid</span>
        </div>
        <p>
          USDC stays in your wallet and earns nothing until someone accepts. If
          they default, you receive up to 80% of their pledged Compute. It could
          be worth nothing.
        </p>
      </section>
      <section className="loanForm">
        <h2>Offer a loan</h2>
        {field("principal", "Lend (USDC)", "1")}
        {field("collateral", "Collateral (Compute)", "0.05")}
        {field("repayment", "Total repayment (USDC)", "1.01")}
        {field("duration", "Term (days)", "1–90")}
        {field("borrower", "Borrower wallet (optional)", "Anyone can borrow")}
        {issue && <p role="alert">{issue}</p>}
        {terms && (
          <>
            <p>
              Receive {cash(terms.repayment - terms.principal)} in interest if
              repaid. On default you receive{" "}
              {shares(defaultSplit(terms.collateral).lender)}. The offer expires{" "}
              {time(terms.offerExpiry)}.{" "}
              {terms.borrower === zeroAddress
                ? "Any other wallet can accept."
                : "Only the specified wallet can accept."}
            </p>
            <Next {...c} request={{ kind: "createOffer", terms }} />
          </>
        )}
      </section>
    </div>
  );
}

function Row({ loan: l, ...c }: Controls & { loan: Listing }) {
  const { state: s } = c;
  const lender = isAddressEqual(l.lender, s.owner);
  const late = l.status === 1 && s.timestamp >= l.claimAt;
  const canExtend =
    l.status === 1 &&
    isAddressEqual(l.borrower, s.owner) &&
    s.timestamp >= l.dueAt &&
    !late &&
    l.claimAt < l.dueAt + 14n * day;
  const status = [
    l.funded ? "Open" : "Funding unavailable",
    "Active",
    "Repaid",
    "Collateral claimed",
    "Cancelled",
    "Expired",
  ][l.status];
  let request: Request | undefined;
  const connected = s.owner !== zeroAddress;
  if (l.status === 0 && connected) {
    if (lender) request = { kind: "cancelOffer", loan: l };
    else if (l.funded && !s.open) request = { kind: "acceptOffer", loan: l };
  }
  if (l.status === 1) {
    if (late && (lender || isAddressEqual(l.borrower, s.owner)))
      request = { kind: "claimCollateral", loan: l };
    if (!late && !lender) request = { kind: "repayLoan", loan: l };
  }
  return (
    <section className="loanMarket">
      <div className="loanPair">
        <h2>
          #{String(l.id)} · {cash(l.principal)}
        </h2>
        <strong>
          {late
            ? "Defaulted"
            : l.status === 1 && s.timestamp >= l.dueAt
              ? "Grace period"
              : status}
        </strong>
      </div>
      <dl>
        <div>
          <dt>Flat interest</dt>
          <dd>{cash(l.repayment - l.principal)}</dd>
        </div>
        <div>
          <dt>Total repayment</dt>
          <dd>{cash(l.repayment)}</dd>
        </div>
        <div>
          <dt>Term</dt>
          <dd>
            {l.duration % day === 0n
              ? String(l.duration / day) +
                (l.duration === day ? " day" : " days")
              : String(l.duration) + " seconds"}
          </dd>
        </div>
        <div>
          <dt>Collateral</dt>
          <dd>{shares(l.collateral)}</dd>
        </div>
        <div>
          <dt>On default</dt>
          <dd>
            {shares(defaultSplit(l.collateral).lender)} to lender ·{" "}
            {shares(defaultSplit(l.collateral).borrower)} to borrower
          </dd>
        </div>
        {l.status === 0 && (
          <div>
            <dt>Offer expires</dt>
            <dd>{time(l.offerExpiry)}</dd>
          </div>
        )}
        {l.status === 1 && (
          <>
            <div>
              <dt>Due</dt>
              <dd>{time(l.dueAt)}</dd>
            </div>
            <div>
              <dt>Repay before</dt>
              <dd>{time(l.claimAt)}</dd>
            </div>
          </>
        )}
        <div>
          <dt>Lender</dt>
          <dd>
            <CopyValue full label="lender" value={l.lender} />
          </dd>
        </div>
        {l.borrower !== zeroAddress && (
          <div>
            <dt>Borrower</dt>
            <dd>
              <CopyValue full label="borrower" value={l.borrower} />
            </dd>
          </div>
        )}
      </dl>
      {l.status === 0 && !l.funded && (
        <p>
          The lender’s funds or approval are unavailable. This offer cannot be
          accepted.
        </p>
      )}
      {!lender && late && (
        <p>
          Repayment closed. Grace can no longer be extended. Either party can
          settle the 80/20 split. If USDC blocks zero-value transfers,
          settlement must wait until transfers resume or 14 days past due,
          whichever comes first.
        </p>
      )}
      {!lender && !late && (l.status === 0 || l.status === 1) && (
        <>
          <p>
            Early repayment costs the full amount. If you don’t repay before the
            end of the
            {l.status === 0 ? " 48-hour grace period" : " grace period"}, you
            lose up to 80% of your pledged Compute, even if it’s worth more than
            your debt.
          </p>
          <details>
            <summary>
              {canExtend
                ? "Blocked from repaying because USDC is paused?"
                : "What if USDC transfers fail?"}
            </summary>
            <p>
              If the lender can’t receive USDC, Payfold tries to hold it for
              them. Repayment must succeed before the deadline.
            </p>
            <p>
              During grace, if USDC rejects zero-value transfers and you have
              the full balance, you can request an extension (no USDC approval
              required). The new deadline is 48 hours from the call, capped at
              14 days past due. It must be later than the current deadline.
            </p>
            <p>
              Account or amount restrictions alone don’t qualify. Repayment
              stays closed after the deadline, even if transfers resume.
            </p>
            {canExtend && (
              <Next
                {...c}
                request={{ kind: "extendGraceOnUsdcPause", loan: l }}
              />
            )}
          </details>
        </>
      )}
      {request && <Next {...c} request={request} />}
    </section>
  );
}

function HeldRepayment({
  state,
  busy,
  send,
  app,
}: Controls & { app: Config["address"] }) {
  const held = state.claimableUsdc ?? 0n;
  const [target, setTarget] = useState("");
  if (held === 0n) return null;
  const trimmed = target.trim();
  const restrictedTarget =
    isAddress(trimmed) &&
    (trimmed === zeroAddress ||
      isAddressEqual(trimmed, app) ||
      isAddressEqual(trimmed, usdc) ||
      isAddressEqual(trimmed, compute));
  const valid = isAddress(trimmed) && !restrictedTarget;
  return (
    <section className="loanMarket">
      <h2>Held USDC repayment · {cash(held)}</h2>
      <p>
        Payfold holds this repayment because your wallet couldn’t receive it.
        Withdraw exactly <strong>{cash(held)}</strong> to another wallet. This
        way, any later held repayment stays separate.
      </p>
      <label>
        Destination wallet
        <input
          value={target}
          placeholder="0x…"
          disabled={busy}
          onChange={(e) => setTarget(e.target.value)}
        />
      </label>
      {restrictedTarget && (
        <p role="alert">
          Choose a personal receiving wallet, not Payfold, USDC, or Compute.
        </p>
      )}
      <button
        className="primary"
        disabled={busy || !valid}
        onClick={() =>
          valid &&
          send({
            kind: "withdrawRepayment",
            to: getAddress(trimmed),
            amount: held,
          })
        }
      >
        Withdraw {cash(held)}
      </button>
    </section>
  );
}
export function FixedLoans({
  config,
  account,
  view,
}: {
  config: Config;
  account?: Account;
  view: "Borrow" | "Earn";
}) {
  const notify = useTransactionNotice();
  const owner = account?.address ?? zeroAddress;
  const [state, update] = useState<Book>();
  const [page, setPage] = useState(0n);
  const [revision, refresh] = useState(0);
  const [busy, pending] = useState(true);
  const [error, fail] = useState("");
  const earn = view === "Earn";
  useEffect(() => {
    let active = true;
    async function load() {
      let loadingLoans = false;
      try {
        const hash =
          account &&
          (await confirm(fixedKey(config, owner), owner, config.address));
        if (hash && active)
          notify("Your transaction is confirmed.", "success", hash);
        loadingLoans = true;
        const next = await book(config, owner, page);
        if (active) {
          update(next);
          fail("");
        }
      } catch (e) {
        if (active) {
          update(undefined);
          fail(
            loadingLoans
              ? "We couldn’t load loans. Check your network and refresh."
              : lendingError(e),
          );
          if (e instanceof RevertedTransaction)
            notify(e.message, "attention", e.hash);
        }
      } finally {
        if (active) pending(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [owner, account, config, page, revision, notify]);
  function reload(next = page) {
    pending(true);
    setPage(next);
    refresh((x) => x + 1);
  }
  async function send(r: Request) {
    if (!state || !account || busy) return;
    pending(true);
    let next = page;
    try {
      const step = action(state, r);
      const hash = await submitFixed(config, account, state, page, r);
      notify(
        step.asset && r.kind !== "revoke"
          ? step.asset + " approved. Confirm the next step."
          : success[r.kind],
        "success",
        hash,
      );
      if (r.kind === "createOffer" && !step.asset) next = 0n;
    } catch (e) {
      notify(
        lendingError(e),
        "attention",
        e instanceof RevertedTransaction ? e.hash : undefined,
      );
    }
    reload(next);
  }
  const controls = state && { state, busy, send };
  const priority = (loan: Listing) =>
    loan.status === 1 ? 0 : loan.status === 0 ? (loan.funded ? 1 : 2) : 3;
  const rows = state?.rows
    .filter((l) =>
      earn
        ? account && isAddressEqual(owner, l.lender)
        : !isAddressEqual(owner, l.lender) &&
          ((l.status === 0 &&
            (l.borrower === zeroAddress ||
              isAddressEqual(l.borrower, owner))) ||
            (account && isAddressEqual(l.borrower, owner) && l.dueAt > 0n)),
    )
    .sort((a, b) => priority(a) - priority(b));
  return (
    <article className="loans fixedLoans">
      <div className="recordHead">
        <h1>{earn ? "Earn on USDC" : "Borrow USDC"}</h1>
        <button className="outline" disabled={busy} onClick={() => reload()}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      <p>
        {!MAINNET && "Local test funds only · "}
        {earn
          ? "Set a term of 1 to 90 days. Interest is paid only on repayment. If the borrower defaults, the Compute you receive may be worth less than you lent."
          : "Pledge Compute for 1 to 90 days. If you miss the repayment deadline, up to 80% of your collateral goes to the lender."}
      </p>
      <RepaymentCalculator />
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Checking loan details…</p>}
      {!account && (
        <p>
          {earn
            ? "Sign in to offer a USDC loan."
            : "Sign in to borrow against your Compute at a fixed cost."}
        </p>
      )}
      {state && controls && (
        <>
          {account &&
            (["USDC", "Compute"] as const).map((asset) =>
              state[asset].allowance > 0n ? (
                <div className="loanPair" key={asset}>
                  <span>
                    Payfold approval ·{" "}
                    {asset === "USDC"
                      ? cash(state.USDC.allowance)
                      : shares(state.Compute.allowance)}
                  </span>
                  <button
                    className="outline"
                    disabled={busy}
                    onClick={() => send({ kind: "revoke", asset })}
                  >
                    Revoke {asset}
                  </button>
                </div>
              ) : null,
            )}
          {account && earn && (
            <HeldRepayment {...controls} app={config.address} />
          )}
          {account && !earn && (
            <div className="loanPair">
              <strong>{shares(state.Compute.balance)} available</strong>
              <strong>{cash(state.USDC.balance)}</strong>
            </div>
          )}
          {!earn && state.open > 0n && (
            <p>Cancel your open offer in Earn before borrowing.</p>
          )}
          {(!earn || account) && (
            <>
              <h2>
                {earn
                  ? "Your offers and loans"
                  : "Available offers and your loans"}
              </h2>
              {!rows?.length && (
                <p>
                  {state.count > pageSize
                    ? "No matches on this page. Check the other pages for loans and offers."
                    : earn
                      ? "You have no offers or loans yet."
                      : "No offers available right now. Check back when a lender posts an offer."}
                </p>
              )}
              {rows?.map((l) => (
                <Row key={String(l.id)} {...controls} loan={l} />
              ))}
              {state.count > pageSize && (
                <div className="loanPair">
                  <button
                    className="outline"
                    disabled={!page || busy}
                    onClick={() => reload(page - 1n)}
                  >
                    Newer
                  </button>
                  <span>Page {String(page + 1n)}</span>
                  <button
                    className="outline"
                    disabled={(page + 1n) * pageSize >= state.count || busy}
                    onClick={() => reload(page + 1n)}
                  >
                    Older
                  </button>
                </div>
              )}
            </>
          )}
          {account && earn && <NewOffer {...controls} app={config.address} />}
          <div className="loanFoot">
            Payfold{" "}
            <CopyValue label="Payfold contract" value={config.address} />
            <span>Block time {time(state.timestamp)}</span>
          </div>
        </>
      )}
    </article>
  );
}
