import { useEffect, useState } from "react";
import { type Address } from "viem";
import { RefreshCw, Plus } from "lucide-react";
import { type Config } from "../network/protocol";
import { summarizeRows } from "../team/review";
import { display } from "../amounts";
import { invoiceLink } from "../links";
import { PriceSource, UsdEstimate } from "../MarketPrice";
import { CopyValue, short } from "../ui";
import { InvoiceLookup } from "../site/OpenInvoice";
import { loadLedger, type Ledger } from "./loadLedger";
import { CountUp } from "./Motion";

type View = "Overview" | "Invoices" | "Activity";

function Totals({ data }: { data: Ledger }) {
  const { openCount, incomplete } = summarizeRows(data.rows);
  const verified = data.rows.filter(
    (row) => row.status === "Verified payment",
  ).length;
  return (
    <section className="ledgerTotals" aria-label="Overview of recent invoices">
      <div>
        <h2>Compute balance</h2>
        {data.balance === undefined ? (
          <p>Connect a wallet to check your balance or look up an address.</p>
        ) : (
          <>
            <UsdEstimate shares={data.balance} />
            <strong>{display(data.balance)} Compute</strong>
          </>
        )}
        <a href="#/portfolio" className="textLink">
          View portfolio
        </a>
      </div>
      <div>
        <h2>Invoice status</h2>
        {incomplete ? (
          <p>Some invoices could not be checked.</p>
        ) : (
          <>
            <strong className="recordCount">
              <CountUp count={openCount} /> open
            </strong>
            <p>
              {verified} verified {verified === 1 ? "payment" : "payments"} in
              this list
            </p>
          </>
        )}
        <a href="#/team" className="textLink">
          Plan a pay run
        </a>
      </div>
    </section>
  );
}

function Invoices({
  config,
  data,
  overview,
}: {
  config: Config;
  data: Ledger;
  overview: boolean;
}) {
  const [filter, setFilter] = useState("All");
  const rows = data.rows.filter(
    (row) =>
      filter === "All" ||
      (filter === "Outstanding"
        ? "invoice" in row && row.invoice.status === 0
        : row.status === filter),
  );
  return (
    <>
      <div className="recordHead">
        <h2>{overview ? "Recent invoices" : "Invoice status"}</h2>
        {overview ? (
          <a className="textLink" href="#/invoices">
            All invoices
          </a>
        ) : (
          <select
            aria-label="Filter this page"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option>All</option>
            <option>Outstanding</option>
            <option>Verified payment</option>
            <option>Receipt unverified</option>
            <option>Expired</option>
            <option>Replaced</option>
            <option>Canceled</option>
          </select>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="emptyRecords">
          {data.rows.length
            ? "No matching invoices on this page."
            : "No invoices yet. Create one or open a link to review a payment."}
        </p>
      ) : (
        <ul className="records">
          {rows.map((row) => (
            <li key={String(row.id)}>
              <a href={invoiceLink(config, row.id)}>
                <span>
                  Invoice #{row.id.toString().padStart(4, "0")}
                  {"invoice" in row && (
                    <small>To {short(row.invoice.recipient)}</small>
                  )}
                </span>
                <span
                  className={
                    row.status === "Verified payment" ? "verifiedPayment" : ""
                  }
                >
                  {row.status}
                </span>
                {"invoice" in row && (
                  <span className="recordAmount">
                    <UsdEstimate shares={row.invoice.terms.shares} />
                    {display(row.invoice.terms.shares)} Compute
                  </span>
                )}
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Activity({ config, data }: { config: Config; data: Ledger }) {
  return (
    <>
      <h2>Invoice transactions</h2>
      <p>
        Creation, cancellation, replacement and verified payments for this page
        of invoices.
      </p>
      {data.rows.some(
        (row) =>
          row.status === "Receipt unverified" || row.status === "Unavailable",
      ) && (
        <p role="status">
          Some records could not be verified. Check Invoices for details.
        </p>
      )}
      {data.activity.length === 0 ? (
        <p className="emptyRecords">
          No transactions to show for these invoices.
        </p>
      ) : (
        <ul className="records">
          {data.activity.map(({ id, action, block, hash, index }) => (
            <li className="eventRow" key={hash + index}>
              <a href={invoiceLink(config, id)}>
                #{String(id)} {action}
              </a>
              <span>Block {block.toLocaleString("en-US")}</span>
              <CopyValue
                label={action + " hash for invoice " + id}
                value={hash}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function Records({
  view,
  config,
  wallet,
}: {
  view: View;
  config: Config;
  wallet?: Address;
}) {
  const [data, setData] = useState<Ledger | null>();
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  function refresh(next: number) {
    setData(undefined);
    setPage(next);
    setRevision((value) => value + 1);
  }
  useEffect(() => {
    let active = true;
    loadLedger(config, wallet, page).then(
      (result) => {
        if (active) setData(result);
      },
      () => {
        if (active) setData(null);
      },
    );
    return () => {
      active = false;
    };
  }, [config, wallet, page, revision]);
  const overview = view === "Overview";
  return (
    <article className="ledger">
      <div className="recordHead">
        <h1>{view}</h1>
        <a className="action" href="#/create">
          <Plus />
          Create invoice
        </a>
      </div>
      <div className="recordHead">
        <p>
          {wallet
            ? "Received, assigned or paid by " + short(wallet)
            : "All wallets on this local fork"}
          {data && " at block " + data.block.toLocaleString("en-US")}
        </p>
        <button
          className="textLink"
          disabled={data === undefined}
          onClick={() => refresh(page)}
        >
          <RefreshCw />
          Refresh
        </button>
      </div>
      {view === "Invoices" && <InvoiceLookup />}
      {data === undefined ? (
        <p role="status">Checking invoice records…</p>
      ) : data === null ? (
        <p role="alert">
          Couldn’t verify this session. Check the local network and refresh.
        </p>
      ) : (
        <>
          {overview && <Totals data={data} />}
          {view !== "Activity" && <PriceSource />}
          <section className="recordList">
            {view === "Activity" ? (
              <Activity config={config} data={data} />
            ) : (
              <Invoices config={config} data={data} overview={overview} />
            )}
            {(data.more || page > 0) && (
              <div className="recordHead">
                {overview ? (
                  <p>Showing the 12 newest invoices.</p>
                ) : (
                  <>
                    <button
                      className="textLink"
                      disabled={page === 0}
                      onClick={() => refresh(page - 1)}
                    >
                      Newer invoices
                    </button>
                    <span>Page {page + 1}</span>
                    <button
                      className="textLink"
                      disabled={!data.more}
                      onClick={() => refresh(page + 1)}
                    >
                      Older invoices
                    </button>
                  </>
                )}
              </div>
            )}
          </section>
        </>
      )}
    </article>
  );
}
