import { ChevronDown } from "lucide-react";
import { useState, type FormEvent } from "react";
import { getAddress, isAddress, zeroAddress, type Address } from "viem";
import { display } from "../amounts";
import { UsdEstimate } from "../MarketPrice";
import type { Config } from "../network/local";
import { PayrollPreparation } from "./PayrollPreparation";
import { checkFunding } from "./funding";
import type { ReviewSnapshot } from "./review";

type Funding = Awaited<ReturnType<typeof checkFunding>>;

function ComputeAmount({ shares }: { shares: bigint }) {
  return (
    <>
      <UsdEstimate shares={shares} />
      {display(shares)} Compute
    </>
  );
}

function FundingResult({ data, block }: { data: Funding; block: bigint }) {
  return (
    <div role="status">
      <dl className="fundingValues">
        <dt>Compute balance</dt>
        <dd>
          <ComputeAmount shares={data.shares} />
        </dd>
        <dt>Open invoices assigned to this wallet</dt>
        <dd>
          <ComputeAmount shares={data.assigned} />
        </dd>
        <dt>Open invoices this wallet could pay without assignment</dt>
        <dd>
          <ComputeAmount shares={data.unrestricted} />
        </dd>
        <dt>Assigned funding shortfall</dt>
        <dd>
          {data.incomplete ? (
            "Unavailable"
          ) : (
            <ComputeAmount shares={data.shortfall} />
          )}
        </dd>
        <dt>Gas balance</dt>
        <dd>{display(data.gas)} HYPE</dd>
      </dl>
      <p className="hint">
        Block {block.toLocaleString("en-US")}. Open totals include invoices
        blocked by minimums. Gas is shown separately.
      </p>
      {data.incomplete && (
        <p className="hint">
          Some invoices are unavailable. The assigned total is partial.
        </p>
      )}
    </div>
  );
}

export function TreasuryFunding({
  config,
  snapshot,
}: {
  config: Config;
  snapshot?: ReviewSnapshot;
}) {
  const [address, setAddress] = useState<string>(config.payer ?? "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    snapshot: ReviewSnapshot;
    payment?: { payer: Address; data: Funding };
    error?: string;
  }>();
  const current = result?.snapshot === snapshot ? result : undefined;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || busy) return;
    const value = address.trim();
    if (!isAddress(value) || value === zeroAddress) {
      setResult({ snapshot, error: "Enter a valid nonzero wallet address." });
      return;
    }
    setBusy(true);
    setResult(undefined);
    try {
      const payer = getAddress(value);
      const data = await checkFunding(config, snapshot, payer);
      setResult({ snapshot, payment: { payer, data } });
    } catch {
      setResult({
        snapshot,
        error: "Could not check this balance. Refresh invoices and try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="teamTotals funding">
      <summary>
        Treasury funding <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <form onSubmit={submit}>
        <label htmlFor="funding-address">Payer wallet address</label>
        <input
          id="funding-address"
          maxLength={42}
          autoComplete="off"
          spellCheck={false}
          value={address}
          disabled={busy}
          onChange={(event) => {
            setAddress(event.target.value);
            setResult(undefined);
          }}
        />
        <button className="textLink" disabled={busy || !snapshot}>
          {busy ? "Checking balance…" : "Check funding"}
        </button>
      </form>
      {current?.error && <p role="alert">{current.error}</p>}
      {current?.payment && snapshot && (
        <>
          <FundingResult data={current.payment.data} block={snapshot.block} />
          <PayrollPreparation
            config={config}
            snapshot={snapshot}
            payer={current.payment.payer}
            balance={current.payment.data.shares}
            gas={current.payment.data.gas}
          />
        </>
      )}
    </details>
  );
}
