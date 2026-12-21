import { useState, type MouseEvent } from "react";
import { client, type Config } from "../network/local";
import type { ReviewSnapshot } from "./review";
import { payrollCsv } from "./payrollCsv";

function downloadCsv(csv: string, block: bigint) {
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `payfold-payments-${block}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function PayrollExport({
  config,
  snapshot,
}: {
  config: Config;
  snapshot: ReviewSnapshot;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const verified = snapshot.rows.filter(
    (row) => row.status === "Verified payment",
  ).length;

  async function exportPayments(event: MouseEvent<HTMLButtonElement>) {
    const button = event.currentTarget;
    setBusy(true);
    setError("");
    try {
      const block = await client.getBlock({ blockNumber: snapshot.block });
      if (block.hash !== snapshot.blockHash)
        throw Error("Review block changed.");
      if (button.isConnected)
        downloadCsv(
          payrollCsv(config, snapshot, location.origin),
          snapshot.block,
        );
    } catch {
      setError(
        "Could not verify the export block. Refresh invoices and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (!verified) return null;
  return (
    <div className="teamActions">
      <button className="textLink" onClick={exportPayments} disabled={busy}>
        {busy ? "Checking export…" : "Download verified payments CSV"}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
