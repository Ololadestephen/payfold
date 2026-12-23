import { TransferForm } from "../../payroll/TransferForm";
import { portfolioLink } from "../../contributor/portfolio/routes";
import { useEffect, useState } from "react";
import type { Config } from "../../network/local";
import { invoiceLink } from "../../links";
import { draftInvoice, type Invitation } from "./api";
import { payment } from "./payments";

type Props = {
  row: Invitation;
  config: Config;
  manage?: (action: "rename" | "remove" | "revoke", name?: string) => void;
};
function InvoiceStatus({ row, config, manage }: Props) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof payment>>>();
  useEffect(() => {
    let active = true;
    payment(config, row).then(
      (value) => {
        if (active) setResult(value);
      },
      () => {
        if (active) setResult({ status: "Invoice check unavailable" });
      },
    );
    return () => {
      active = false;
    };
  }, [config, row]);
  return (
    <p>
      {result?.status ?? "Checking invoice…"}{" "}
      {result?.id && (
        <a className="textLink" href={invoiceLink(config, result.id)}>
          View invoice #{String(result.id)}
        </a>
      )}
      {result?.draft && !manage && (
        <button
          className="outline"
          onClick={() => draftInvoice(row, config.deploymentBlockHash)}
        >
          Draft invoice
        </button>
      )}
    </p>
  );
}
export function Member({ row, config, manage }: Props) {
  const [editing, setEditing] = useState(false);
  return (
    <li>
      <strong>
        {manage ? row.name : "Treasury invitation"} · {row.shares} Compute
      </strong>
      <p>{manage ? row.email : row.payer}</p>
      <p>
        {row.purpose === "direct" && row.state === "Accepted"
          ? "Wallet confirmed · Check Activity for payment"
          : row.state}
        {manage && " · " + row.mail}
        {row.state === "Pending" &&
          " · Expires " + new Date(row.expires).toLocaleString()}
      </p>
      {row.state === "Accepted" && (
        <>
          <p>Receiving wallet · {row.recipient}</p>
          {(config.fixedTerm || config.lendingOracle) &&
            row.recipient &&
            (manage ? (
              <details className="paymentOptions">
                <summary>
                  {row.purpose === "direct"
                    ? "Pay confirmed wallet"
                    : "Pay team member"}
                </summary>
                <p>
                  Direct payment leaves any open invoice unpaid. Check Activity
                  before paying again.
                </p>
                <TransferForm
                  config={config}
                  currency="Compute"
                  destination={row.recipient}
                  initial={row.shares}
                />
              </details>
            ) : (
              <a className="textLink" href={portfolioLink(row.recipient)}>
                Keep shares or cash out
              </a>
            ))}
          {row.purpose !== "direct" && (
            <InvoiceStatus key={row.id} {...{ row, config, manage }} />
          )}
          {manage &&
            (editing ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  manage(
                    "rename",
                    String(new FormData(e.currentTarget).get("name")),
                  );
                  setEditing(false);
                }}
              >
                <label>
                  Employee name
                  <input
                    name="name"
                    required
                    maxLength={80}
                    defaultValue={row.name}
                  />
                </label>
                <button className="outline">Save name</button>
              </form>
            ) : (
              <button className="textLink" onClick={() => setEditing(true)}>
                Rename
              </button>
            ))}
        </>
      )}
      {manage && (
        <div className="teamActions">
          {row.state === "Pending" ? (
            <button className="textLink" onClick={() => manage("revoke")}>
              Revoke invitation
            </button>
          ) : (
            <button
              className="textLink"
              onClick={() => {
                if (
                  confirm(
                    "Remove this record for both people? Existing invoices and payments will remain on-chain.",
                  )
                )
                  manage("remove");
              }}
            >
              Remove record
            </button>
          )}
        </div>
      )}
    </li>
  );
}
