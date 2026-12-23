import { MAINNET } from "../network/release";
import { useEffect, useState } from "react";
import { type Address } from "viem";
import { RefreshCw, Plus } from "lucide-react";
import { type Config } from "../network/protocol";
import { continuePayout } from "../invoice/payoutDraft";
import { display } from "../amounts";
import { invoiceLink } from "../links";
import { PriceSource, UsdEstimate } from "../MarketPrice";
import { Modal, short } from "../ui";
import { InvoiceLookup } from "../site/OpenInvoice";
import { loadLedger, type Ledger } from "./loadLedger";

type View = "Invoices";

function Invoices({ config, data }: { config: Config; data: Ledger }) {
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
        <h2>Invoice status</h2>
        <select
          aria-label="Filter this page"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option>All</option>
          <option value="Outstanding">Pending</option>
          <option value="Verified payment">Paid</option>
          <option>Receipt unverified</option>
          <option>Expired</option>
          <option>Replaced</option>
          <option>Canceled</option>
        </select>
      </div>
      {rows.length === 0 ? (
        <p className="emptyRecords">
          {data.rows.length
            ? "No matching invoices on this page."
            : "No invoices yet."}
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

export function Records({
  view,
  config,
  wallet,
  connect,
}: {
  view: View;
  config: Config;
  wallet?: Address;
  connect?: () => void;
}) {
  const [data, setData] = useState<Ledger | null>();
  const [lookup, setLookup] = useState(false);
  const showHistory = !MAINNET || !!wallet;
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  function refresh(next: number) {
    setData(undefined);
    setPage(next);
    setRevision((value) => value + 1);
  }
  useEffect(() => {
    if (!showHistory) return;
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
  }, [config, wallet, page, revision, showHistory]);

  return (
    <article className="ledger">
      <div className="recordHead">
        <h1>{view}</h1>
        <div className="recordActions">
          <button
            className="outline"
            aria-haspopup="dialog"
            onClick={() => setLookup(true)}
          >
            Find invoice
          </button>
          {history.state?.payout && location.hash === "#/invoices" ? (
            <button className="action" onClick={continuePayout}>
              <Plus />
              Create invoice
            </button>
          ) : (
            <a className="action" href="#/create">
              <Plus />
              Create invoice
            </a>
          )}
        </div>
      </div>
      {lookup && (
        <Modal title="Open invoice" onClose={() => setLookup(false)}>
          <InvoiceLookup />
        </Modal>
      )}
      {!showHistory ? (
        <div className="stack">
          <p>
            Sign in to view your invoices. If someone shared an invoice with
            you, open it with <strong>Find invoice</strong>.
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
          <div className="recordHead">
            <p>
              {wallet
                ? "Received, assigned or paid by " + short(wallet)
                : MAINNET
                  ? "All wallets on Elysium"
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

          {data === undefined ? (
            <p role="status">Checking invoice records…</p>
          ) : data === null ? (
            <p role="alert">
              Couldn’t load invoices. Wait a moment and refresh.
            </p>
          ) : (
            <>
              {data.rows.length > 0 && <PriceSource />}
              <section className="recordList">
                <Invoices config={config} data={data} />
                {(data.more || page > 0) && (
                  <div className="recordHead">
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
                  </div>
                )}
              </section>
            </>
          )}
        </>
      )}{" "}
    </article>
  );
}
