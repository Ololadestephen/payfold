import { useState, type FormEvent } from "react";
import { ChevronDown } from "lucide-react";
import { LOCAL_CHAIN_ID, type Config } from "../network/local";
import { invoiceLimit, type ReviewSnapshot } from "./review";

const maxLength = 40;
const storageKey = "payfold-contributor-labels";
type Labels = Map<string, string>;

function validLabel(label: unknown): label is string {
  return (
    typeof label === "string" &&
    label.length <= maxLength &&
    !!label.trim() &&
    !/[\p{Cc}\p{Cf}\p{Zp}\p{Zl}]/u.test(label)
  );
}

function loadLabels(deployment: string) {
  const labels: Labels = new Map();
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return { labels };
    const saved = JSON.parse(raw);
    if (saved?.deployment === deployment && Array.isArray(saved.labels)) {
      for (const pair of saved.labels.slice(0, invoiceLimit)) {
        if (!Array.isArray(pair)) continue;
        const [address, label] = pair;
        if (
          typeof address === "string" &&
          /^0x[a-f0-9]{40}$/.test(address) &&
          validLabel(label)
        )
          labels.set(address, label.trim());
      }
    }
    return { labels };
  } catch {
    return {
      labels,
      notice: "Couldn’t read contributor labels in this browser.",
    };
  }
}

export function useContributorLabels(config: Config) {
  const deployment = [
    LOCAL_CHAIN_ID,
    config.address.toLowerCase(),
    config.deploymentBlockHash,
  ].join("/");
  const [state, setState] = useState(() => loadLabels(deployment));
  function save(labels: Labels) {
    try {
      if (labels.size)
        localStorage.setItem(
          storageKey,
          JSON.stringify({ deployment, labels: [...labels] }),
        );
      else localStorage.removeItem(storageKey);
      setState({ labels });
      return true;
    } catch {
      setState({
        labels,
        notice:
          "Browser storage couldn’t be updated. Label changes apply to this page only. Previously saved labels may remain.",
      });
      return false;
    }
  }
  return { ...state, save };
}

export function Contributors({
  snapshot,
  labels,
  save,
}: {
  snapshot: ReviewSnapshot;
  labels: Labels;
  save: (next: Labels) => boolean;
}) {
  const [message, setMessage] = useState("");
  const recipients = new Map<string, string>();
  for (const row of snapshot.rows) {
    if ("invoice" in row) {
      const address = row.invoice.recipient;
      recipients.set(address.toLowerCase(), address);
    }
  }
  if (!recipients.size) return null;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next: Labels = new Map();
    for (const address of recipients.keys()) {
      const label = String(data.get(address) ?? "").trim();
      if (!label) continue;
      if (!validLabel(label)) {
        setMessage("Use up to 40 visible characters for each label.");
        return;
      }
      next.set(address, label);
    }
    setMessage(save(next) ? "Contributor labels updated." : "");
  }
  return (
    <details className="teamTotals funding contributors">
      <summary>
        Contributors
        <ChevronDown aria-hidden="true" />
      </summary>
      <p className="hint">
        Label the recipient wallets in this list. Labels stay in this browser
        and are excluded from invoices and exports. Leave a label blank to
        remove it.
      </p>
      {snapshot.rows.some((row) => row.status === "Unavailable") ? (
        <p role="status">
          Refresh invoices to check every recipient before editing labels.
        </p>
      ) : (
        <form
          className="stack"
          onSubmit={submit}
          onChange={() => setMessage("")}
        >
          {[...recipients].map(([key, address]) => (
            <label key={key}>
              <bdi>Label for {address}</bdi>
              <input
                name={key}
                maxLength={maxLength}
                defaultValue={labels.get(key)}
                autoComplete="off"
                spellCheck={false}
                placeholder="Optional contributor label"
              />
            </label>
          ))}
          <button className="outline">Save labels</button>
          {message && <p role="status">{message}</p>}
        </form>
      )}
    </details>
  );
}
