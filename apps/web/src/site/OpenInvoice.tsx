import { useState, type FormEvent } from "react";
import { invoiceLink, routeFor } from "../links";
import { loadConfig } from "../network/local";

function invoiceHash(raw: string) {
  const value = raw.trim();
  if (!value) throw Error("Enter an invoice link or number.");
  if (/^#?\d{1,78}$/.test(value)) return BigInt(value.replace("#", ""));
  try {
    const url = new URL(value);
    if (
      url.origin === location.origin &&
      url.pathname === location.pathname &&
      !url.search &&
      !url.username &&
      !url.password &&
      url.hash.startsWith("#/invoice/")
    )
      return url.hash;
  } catch {
    // Invalid URLs and foreign links share the same recovery path.
  }
  throw Error(
    "Paste a Payfold invoice link from this site or enter its number.",
  );
}

async function resolveInvoice(parsed: bigint | string) {
  const config = await loadConfig();
  const hash =
    typeof parsed === "bigint" ? invoiceLink(config, parsed) : parsed;
  const route = routeFor(config, hash);
  return route.page === "invoice" ? invoiceLink(config, route.id) : undefined;
}

function validate(value: string, report: (message: string) => void) {
  try {
    const parsed = invoiceHash(value);
    report("");
    return parsed;
  } catch (error) {
    report(error instanceof Error ? error.message : "Check the invoice link.");
  }
}

function InvoiceLookup() {
  const [value, setValue] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const parsed = validate(value, setMessage);
    if (parsed === undefined || busy) return;
    setBusy(true);
    try {
      const hash = await resolveInvoice(parsed);
      if (!form.isConnected) return;
      if (!hash) {
        setMessage("Check the invoice number and the original fork session.");
        return;
      }
      location.hash = hash;
    } catch {
      setMessage(
        "The local session is unavailable. Check the network and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="lookup" onSubmit={open} noValidate>
      <label htmlFor="invoice-search">Invoice link or number</label>
      <input
        id="invoice-search"
        name="invoice"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="Paste a link or enter an invoice number"
        value={value}
        readOnly={busy}
        onChange={(event) => {
          setValue(event.target.value);
          setMessage("");
        }}
        onBlur={() => validate(value, setMessage)}
        aria-invalid={!!message}
        aria-describedby="lookup-message"
      />
      <p id="lookup-message" role="alert">
        {message}
      </p>
      <button className="action" disabled={busy}>
        {busy ? "Opening…" : "Open invoice"}
      </button>
    </form>
  );
}

export function OpenInvoice() {
  return (
    <article className="reading">
      <h1>
        Open an <em>invoice</em>
      </h1>
      <p>
        Review a payment request or verify its receipt without connecting a
        wallet.
      </p>
      <InvoiceLookup />
      <a className="textLink" href="#/network">
        Check the local network
      </a>
    </article>
  );
}

export function ReceiptSearch() {
  return (
    <section className="lookupSection">
      <div className="wrap split">
        <div>
          <h2>
            One link, <em>even after payment.</em>
          </h2>
          <p>
            Reopen an invoice to check the recipient, the shares spent and every
            amount delivered. Anyone on the same fork can verify the receipt
            without a wallet.
          </p>
        </div>
        <InvoiceLookup />
      </div>
    </section>
  );
}
