import { BatchPayments } from "./BatchPayments";
import { usePortfolioWallet } from "../contributor/portfolio/WalletContext";
import { TransferForm } from "../payroll/TransferForm";
import { TeamDirectory } from "./directory/TeamDirectory";
import { useEffect, useState, type FormEvent } from "react";
import { invoiceHashFromUrl, routeFor } from "../links";
import { SANDBOX, loadConfig, type Config } from "../network/local";
import {
  invoiceLimit,
  reviewInvoices,
  serializeIds,
  storedIds,
  type ReviewSnapshot,
} from "./review";
import { BuyCompute } from "./BuyCompute";
import { TreasuryFunding } from "./TreasuryFunding";
import { PayrollExport } from "./PayrollExport";
import { InvoiceRow, ReviewTotals } from "./ReviewSummary";
import { Contributors, useContributorLabels } from "./Contributors";
import "./team.css";

const storageKey = "payfold-team-invoices";

function savedList(config: Config) {
  try {
    const stored = localStorage.getItem(storageKey);
    const ids = storedIds(config, stored);
    return {
      ids,
      note:
        stored && !ids.length
          ? "Saved links could not be restored for this network."
          : "",
    };
  } catch {
    return { ids: [], note: "The saved list could not be read." };
  }
}

function ReviewList({ config }: { config: Config }) {
  const contributors = useContributorLabels(config);
  const [list, setList] = useState(() => savedList(config));
  const [value, setValue] = useState("");
  const [message, setMessage] = useState("");
  const { account, session } = usePortfolioWallet();
  const [refreshCount, setRevision] = useState(0);
  const revision = refreshCount + (session?.revision ?? 0);
  const { ids, note } = list;
  const [result, setResult] = useState<{
    ids: bigint[];
    revision: number;
    snapshot?: ReviewSnapshot;
  }>();
  const current = result?.ids === ids && result.revision === revision;

  useEffect(() => {
    if (!ids.length) return;
    let active = true;
    reviewInvoices(config, ids).then(
      (snapshot) => {
        if (active) setResult({ ids, revision, snapshot });
      },
      () => {
        if (active) setResult({ ids, revision });
      },
    );
    return () => {
      active = false;
    };
  }, [config, ids, revision]);

  function save(next: bigint[]) {
    let note = "";
    try {
      if (next.length)
        localStorage.setItem(storageKey, serializeIds(config, next));
      else localStorage.removeItem(storageKey);
    } catch {
      note =
        "Browser storage could not be updated. Changes apply to this tab only.";
    }
    if (!next.length) contributors.save(new Map());
    setList({ ids: next, note });
    setMessage("");
  }

  function remove(id: bigint) {
    save(ids.filter((item) => item !== id));
  }

  function checkLink() {
    const hash = invoiceHashFromUrl(value.trim());
    const route = hash && routeFor(config, hash);
    if (!route || route.page !== "invoice") {
      setMessage(
        "Paste an invoice link from this site and the current network.",
      );
      return;
    }
    if (ids.includes(route.id)) {
      setMessage("This invoice is already in the list.");
      return;
    }
    if (ids.length >= invoiceLimit) {
      setMessage(`Remove an invoice before adding more than ${invoiceLimit}.`);
      return;
    }
    return route.id;
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = checkLink();
    if (!id) return;
    save([...ids, id]);
    setValue("");
  }

  return (
    <>
      <div className="teamActions teamInvoiceHeader">
        <h2>Team invoices</h2>
      </div>
      {!ids.length && !note && (
        <p className="hint">
          Add up to {invoiceLimit} invoice links to review payments together.
        </p>
      )}
      <form className="lookup quickLookup" onSubmit={add}>
        <label htmlFor="team-invoice">Invoice link</label>
        <input
          id="team-invoice"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setMessage("");
          }}
          onBlur={() => {
            if (value.trim()) checkLink();
          }}
          autoCapitalize="none"
          placeholder="Paste a Payfold invoice link"
          maxLength={2048}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={!!message}
          aria-describedby="team-message"
        />
        <p id="team-message" role="alert">
          {message}
        </p>
        <button className="action">Add invoice</button>
      </form>
      {ids.length > 0 && (
        <p className="hint">
          Clearing this list removes saved links and labels from this browser.
        </p>
      )}
      {contributors.notice && <p role="status">{contributors.notice}</p>}
      {note && (
        <div className="teamActions">
          <p role="status">{note}</p>
          {!ids.length && (
            <button className="textLink" onClick={() => save([])}>
              Clear list
            </button>
          )}
        </div>
      )}
      {ids.length > 0 && (
        <>
          <div className="teamActions">
            <button
              className="textLink"
              onClick={() => setRevision((previous) => previous + 1)}
            >
              Refresh invoices
            </button>
            <button className="textLink" onClick={() => save([])}>
              Clear list
            </button>
          </div>
          <ReviewTotals current={current} snapshot={result?.snapshot} />
          {current && result?.snapshot && (
            <Contributors
              snapshot={result.snapshot}
              labels={contributors.labels}
              save={contributors.save}
            />
          )}
          {!SANDBOX && account && session && ids.length >= 2 && (
            <BatchPayments
              key={account.address + ":" + ids.join(",")}
              config={config}
              account={account}
              session={session}
              snapshot={current ? result?.snapshot : undefined}
            />
          )}
          <TreasuryFunding
            config={config}
            snapshot={current ? result?.snapshot : undefined}
          />
          {current && result?.snapshot && (
            <PayrollExport config={config} snapshot={result.snapshot} />
          )}
          <ul className="teamRows" aria-label="Team invoices">
            {ids.map((id, index) => (
              <InvoiceRow
                key={id.toString()}
                config={config}
                id={id}
                current={current}
                row={current ? result?.snapshot?.rows[index] : undefined}
                labels={contributors.labels}
                remove={remove}
              />
            ))}
          </ul>
        </>
      )}
      <BuyCompute
        config={config}
        onPurchased={() => setRevision((n) => n + 1)}
      />
    </>
  );
}

export function TeamReview({ config: supplied }: { config?: Config } = {}) {
  const [loaded, setConfig] = useState<Config>();
  const config = supplied ?? loaded;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!supplied) void loadConfig().then(setConfig, () => setFailed(true));
  }, [supplied]);
  return (
    <article className="reading team">
      <h1>
        Team <em>payments</em>
      </h1>

      {config ? (
        <TeamDirectory
          config={config}
          wallet={
            !SANDBOX &&
            (config.fixedTerm || config.lendingOracle) && (
              <details className="paymentOptions">
                <summary>Pay a wallet</summary>
                <p>
                  Send Compute to an Elysium wallet. The recipient doesn’t need
                  a Payfold account.
                </p>
                <TransferForm currency="Compute" config={config} />
              </details>
            )
          }
        >
          <ReviewList config={config} />
        </TeamDirectory>
      ) : failed ? (
        <p role="alert">Network details unavailable. Refresh to retry.</p>
      ) : (
        <p role="status">Checking network…</p>
      )}
    </article>
  );
}
