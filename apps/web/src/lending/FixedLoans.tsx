import { useEffect, useState } from "react";
import { getAddress, isAddress, isAddressEqual, zeroAddress } from "viem";
import { RefreshCw } from "lucide-react";
import { display } from "../amounts";
import type { Account } from "../account";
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
          Funds stay in your wallet until a borrower accepts. You earn nothing
          while waiting. On default you receive up to 80% of the pledged
          Compute, which may lose all its value.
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
  const status = [
    "Open",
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
      </dl>
      {l.status === 0 && !l.funded && (
        <p>
          The lender’s funds or approval are unavailable. This offer cannot be
          accepted.
        </p>
      )}
      {!lender && (l.status === 0 || l.status === 1) && (
        <p>
          {late
            ? "Repayment closed. Default finality applies and grace can no longer be extended. Either party can settle the 80/20 collateral split unless USDC currently blocks zero-value transfers (before 14 days past due)."
            : "Early repayment costs the full amount. Repayment requires USDC transfers to succeed before the grace deadline. If a direct transfer to the lender fails, Payfold tries to hold your USDC for lender withdrawal; if USDC blocks zero-value transfers and you hold the full USDC balance before the deadline passes, you may move the deadline to 48 hours from that call (capped at 14 days past due, with no USDC approval required). Extensions must be submitted before the current grace deadline—once it passes, repayment stays closed even if USDC pauses later. This does not protect against all token restrictions (such as borrower-specific or amount-specific blocks, or a pause ending after the deadline without a prior extension). After the deadline, you lose up to 80% of your pledged Compute, even if it is worth more than your debt."}
        </p>
      )}
      {request && <Next {...c} request={request} />}
      {l.status === 1 &&
        isAddressEqual(l.borrower, s.owner) &&
        s.timestamp >= l.dueAt &&
        s.timestamp < l.claimAt &&
        l.claimAt < l.dueAt + 14n * day && (
          <details>
            <summary>Blocked from repaying because USDC is paused?</summary>
            <p>
              Available before the current grace deadline when USDC rejects
              zero-value transfers and you hold the full USDC balance (no USDC
              approval required). Sets the deadline to 48 hours from the call
              (capped at 14 days past due; only succeeds if later than the
              current deadline). Once the deadline passes, default finality
              applies and grace can no longer be extended. Does not cover
              borrower-specific or amount-specific blocks.
            </p>
            <Next
              {...c}
              request={{ kind: "extendGraceOnUsdcPause", loan: l }}
            />
          </details>
        )}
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
        A repayment could not transfer directly to your lender wallet, so
        Payfold holds it until you withdraw. This transaction withdraws exactly{" "}
        <strong>{cash(held)}</strong> to the destination wallet; any later held
        repayment stays separate.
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
      try {
        const hash =
          account &&
          (await confirm(fixedKey(config, owner), owner, config.address));
        if (hash && active)
          notify("Your transaction is confirmed.", "success", hash);
        const next = await book(config, owner, page);
        if (active) {
          update(next);
          fail("");
        }
      } catch (e) {
        if (active) {
          update(undefined);
          fail(lendingError(e));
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
  const rows = state?.rows.filter((l) =>
    earn
      ? account && isAddressEqual(owner, l.lender)
      : !isAddressEqual(owner, l.lender) &&
        ((l.status === 0 &&
          (l.borrower === zeroAddress || isAddressEqual(l.borrower, owner))) ||
          (account && isAddressEqual(l.borrower, owner) && l.dueAt > 0n)),
  );
  return (
    <article className="loans fixedLoans">
      <div className="recordHead">
        <h1>{earn ? "Earn on USDC" : "Borrow USDC"}</h1>
        <button className="outline" disabled={busy} onClick={() => reload()}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      <p>
        Fixed term · {MAINNET ? "Elysium" : "Local test funds only"}
        {state && " · Block time " + time(state.timestamp)}
      </p>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Checking loan details…</p>}
      {!account && (
        <p>
          Sign in to {earn ? "offer a loan." : "borrow against your Compute."}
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
          {account && earn && <NewOffer {...controls} app={config.address} />}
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
                {earn ? "Your offers and loans" : "Loans and available offers"}
              </h2>
              {!rows?.length && (
                <p>
                  No matching loans on this page. Refresh to check for new
                  offers.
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
          <div className="loanFoot">
            Payfold{" "}
            <CopyValue label="Payfold contract" value={config.address} />
            <a href={earn ? "#/borrow" : "#/earn"}>
              {earn ? "Borrow USDC" : "Earn on USDC"} →
            </a>
          </div>
        </>
      )}
    </article>
  );
}
