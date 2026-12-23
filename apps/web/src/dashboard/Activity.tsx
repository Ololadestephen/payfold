import { MAINNET } from "../network/release";
import "./activity.css";
import { useEffect, useState } from "react";
import { RefreshCw, ArrowUpRight } from "lucide-react";
import type { Address } from "viem";
import { client, type Config } from "../network/local";
import { invoiceLink } from "../links";
import { CopyValue, date, short } from "../ui";
import { lendingHistory } from "../lending/history";
import { invoiceHistory } from "./loadLedger";

type Props = { config: Config; wallet?: Address; connect?: () => void };
const filters = [
  "All",
  "Borrow",
  "Earn",
  "Approvals",
  "Transfers",
  "Invoices",
] as const;
type Filter = (typeof filters)[number];
const pageSize = 20;
async function history(config: Config, wallet?: Address) {
  const head = await client.getBlock(MAINNET ? { blockTag: "finalized" } : {});
  const [loans, invoices] = await Promise.allSettled([
    lendingHistory(config, head, wallet),
    invoiceHistory(config, head, wallet),
  ]);
  if ((await client.getBlock({ blockNumber: head.number })).hash !== head.hash)
    throw Error("Session changed.");
  const entries = [
    ...(loans.status === "fulfilled" ? loans.value : []),
    ...(invoices.status === "fulfilled"
      ? invoices.value.entries.map((e) => ({
          ...e,
          category: "Invoices" as const,
        }))
      : []),
  ].sort((a, b) =>
    a.block === b.block ? b.index - a.index : a.block > b.block ? -1 : 1,
  );
  return {
    entries,
    block: head.number,
    loanError: loans.status === "rejected",
    invoiceError: invoices.status === "rejected" || invoices.value.incomplete,
  };
}
type History = Awaited<ReturnType<typeof history>>;
function ActivityRow({
  entry,
  config,
  wallet,
}: {
  entry: History["entries"][number];
  config: Config;
  wallet?: Address;
}) {
  const href = "#/transaction/" + entry.hash;
  const block = "Block " + entry.block.toLocaleString("en-US");
  if (entry.category === "Invoices")
    return (
      <li className="eventRow">
        <a href={invoiceLink(config, entry.id)}>
          #{String(entry.id)} {entry.action}
        </a>
        <a href={href} target="_blank" rel="noopener noreferrer">
          {block}
          <ArrowUpRight size={15} />
        </a>
        <CopyValue
          label={entry.action + " hash for invoice " + entry.id}
          value={entry.hash}
        />
      </li>
    );
  return (
    <li className="marketEvent">
      <a href={href} target="_blank" rel="noopener noreferrer">
        <span>
          <strong>{entry.action}</strong>
          <small>
            {entry.category}
            {!wallet && " · " + short(entry.owner)}
          </small>
        </span>
        <span>
          {block}
          <small>{date(entry.timestamp)}</small>
        </span>
        <span className="recordAmount">
          <strong>{entry.reverted ? "Reverted" : entry.amount}</strong>
          <small>
            {short(entry.hash)} <ArrowUpRight size={14} aria-hidden />
          </small>
        </span>
      </a>
    </li>
  );
}
export function Activity({ config, wallet, connect }: Props) {
  const showHistory = !MAINNET || !!wallet;
  const [result, setResult] = useState<History | null>();
  const [revision, refresh] = useState(0);
  const [filter, select] = useState<Filter>("All");
  const [page, setPage] = useState(0);
  useEffect(() => {
    if (!showHistory) {
      setResult(undefined);
      return;
    }
    let active = true;
    history(config, wallet).then(
      (value) => {
        if (active) setResult(value);
      },
      () => {
        if (active) setResult(null);
      },
    );
    return () => {
      active = false;
    };
  }, [config, wallet, revision, showHistory]);
  const entries =
    result?.entries.filter((e) => filter === "All" || filter === e.category) ??
    [];
  const count = new Set(entries.map((entry) => entry.hash)).size;
  const pages = Math.ceil(entries.length / pageSize);
  return (
    <article className="ledger">
      <div className="recordHead">
        <h1>Activity</h1>
        {showHistory && (
          <button
            className="outline"
            disabled={result === undefined}
            onClick={() => {
              setResult(undefined);
              setPage(0);
              refresh(revision + 1);
            }}
          >
            <RefreshCw size={16} />
            Refresh
          </button>
        )}
      </div>
      {!showHistory ? (
        <div className="stack">
          <p>
            Sign in to view your wallet’s invoices, transfers, and lending
            activity.
          </p>
          {connect && (
            <div>
              <button className="outline" onClick={connect}>
                Sign in
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          <p>
            {wallet
              ? "Transactions for " + short(wallet)
              : "All wallets on this local fork"}
            {result && " · Block " + result.block.toLocaleString("en-US")}
          </p>
          {MAINNET && (
            <p>
              Finalized events only. Pending and reverted transactions are
              excluded.
            </p>
          )}
          {(config.fixedTerm || config.lendingOracle || config.payer) && (
            <div
              className="activityFilter"
              role="group"
              aria-label="Filter transactions"
            >
              {filters.map((label) => (
                <button
                  key={label}
                  aria-pressed={label === filter}
                  onClick={() => {
                    select(label);
                    setPage(0);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {result === undefined ? (
            <p role="status">Checking transactions…</p>
          ) : !result ? (
            <p role="alert">
              We couldn’t check this network. Refresh to try again.
            </p>
          ) : (
            <>
              {result.loanError && (
                <p role="alert">
                  Borrow, Earn and transfer history is unavailable. Refresh to
                  try again.
                </p>
              )}
              {result.invoiceError && (
                <p role="alert">Some invoice records could not be verified.</p>
              )}
              {entries.length ? (
                <>
                  <h2 className="activityCount">
                    {count} {count === 1 ? "transaction" : "transactions"} ·
                    Newest first
                  </h2>
                  <ul className="records">
                    {entries
                      .slice(page * pageSize, (page + 1) * pageSize)
                      .map((entry) => (
                        <ActivityRow
                          key={entry.hash + ":" + entry.index}
                          config={config}
                          entry={entry}
                          wallet={wallet}
                        />
                      ))}
                  </ul>
                </>
              ) : (
                !result.loanError &&
                !result.invoiceError && (
                  <p className="emptyRecords">
                    {filter === "All"
                      ? "No transactions yet."
                      : "No matching transactions."}
                  </p>
                )
              )}
              {pages > 1 && (
                <div className="recordHead">
                  <button
                    className="textLink"
                    disabled={!page}
                    onClick={() => setPage(page - 1)}
                  >
                    Newer
                  </button>
                  Page {page + 1} of {pages}
                  <button
                    className="textLink"
                    disabled={page + 1 >= pages}
                    onClick={() => setPage(page + 1)}
                  >
                    Older
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </article>
  );
}
