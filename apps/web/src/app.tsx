import { isPortfolioRoute } from "./contributor/portfolio/routes";
import { MarketPrice } from "./MarketPrice";
import { Site } from "./site/Site";
import { Brand } from "./Brand";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  Plus,
  Wallet,
  ChevronDown,
  FileText,
  Server,
  LoaderCircle,
  X,
} from "lucide-react";
import { loadConfig, type Config } from "./network/protocol";
import { invoiceLink, routeFor } from "./links";
import { useInvoice } from "./invoice/read";
import { explain } from "./errors";
import { useTransactions } from "./settlement/session";
import type { Account } from "./account";
import { WalletPicker } from "./wallet";
import { InvoiceCard } from "./invoice/card";
import { CopyValue, short } from "./ui";
import { Editor } from "./invoice/editor";

function Workspace({ config, hash }: { config: Config; hash: string }) {
  const [picker, setPicker] = useState(false);
  const [account, setAccount] = useState<Account>();
  const session = useTransactions(config, account?.address);
  const { id, page } = routeFor(config, hash);
  const title =
    page === "create"
      ? "Create invoice"
      : page === "invalid"
        ? "Invoice unavailable"
        : (page === "replace" ? "Replace invoice" : "Invoice") + " #" + id;
  const result = useInvoice(config, id, account?.address, session.revision);
  useEffect(() => {
    setPicker(false);
    session.setMessage("");
  }, [hash, session.setMessage]);
  useEffect(() => {
    if (!account || account.local) return;
    const reset = () => {
      setAccount(undefined);
      session.setMessage("Wallet changed. Reconnect to review again.");
    };
    const provider = account.provider;
    provider.on("accountsChanged", reset);
    provider.on("chainChanged", reset);
    provider.on("disconnect", reset);
    return () => {
      provider.removeListener("accountsChanged", reset);
      provider.removeListener("chainChanged", reset);
      provider.removeListener("disconnect", reset);
    };
  }, [account, session.setMessage]);
  const connect = () => setPicker(true);
  const { blocked, attempt, warning, message } = session;
  const shared = { config, account, session, connect };
  return (
    <>
      <title>{title + " | Payfold"}</title>
      <header className="workspace">
        <nav aria-label="Invoice navigation">
          <Brand />
          <div className="actions">
            {page === "invoice" ? (
              <a href="#/create" className="new">
                <Plus />
                Create invoice
              </a>
            ) : (
              <a className="new" href={id ? invoiceLink(config, id) : "#/open"}>
                <FileText />
                {id ? "View invoice" : "Open invoice"}
              </a>
            )}
            <button
              className="outline"
              disabled={session.busy}
              onClick={connect}
            >
              <Wallet />
              {account ? (
                <>
                  {account.local ? account.name : short(account.address)}
                  <ChevronDown />
                </>
              ) : (
                "Connect wallet"
              )}
            </button>
          </div>
        </nav>
      </header>
      <main>
        <div className="network">
          <Server size={16} />
          Local Elysium fork, test funds only
        </div>
        {picker && (
          <WalletPicker
            account={account}
            config={config}
            close={() => setPicker(false)}
            onChange={(a) => {
              setAccount(a);
              setPicker(false);
              session.setMessage("");
            }}
          />
        )}
        {(blocked || message || session.recoveredInvoice) && (
          <div className="notice row" role="status">
            <div>
              {warning ||
                (blocked
                  ? session.busy
                    ? "Checking transaction…"
                    : attempt?.hash
                      ? "Transaction pending"
                      : "Checking broadcast. Do not retry."
                  : message)}
              {session.recoveredInvoice && (
                <a href={session.recoveredInvoice}>Open recovered invoice</a>
              )}
              {attempt?.hash && (
                <CopyValue
                  full
                  value={attempt.hash}
                  label="pending transaction hash"
                />
              )}
            </div>
            {!blocked && (
              <button
                className="icon"
                aria-label="Dismiss"
                onClick={() => session.setMessage("")}
              >
                <X />
              </button>
            )}
          </div>
        )}
        {page === "invalid" ? (
          <Problem text="Invalid invoice link. Check the network, deployment and invoice ID." />
        ) : id && result?.error ? (
          <Problem text={result.error} />
        ) : id && !result?.data ? (
          <Loading />
        ) : page === "invoice" && id && result?.data ? (
          <InvoiceCard
            {...shared}
            key={hash + account?.address}
            id={id}
            data={result.data}
          />
        ) : (
          <Editor {...shared} id={id} key={hash} old={result?.data?.invoice} />
        )}
        <footer>
          <a href="#/team">Team invoices</a>
          <a href="#/portfolio">Portfolio</a>
          <a href="#/network">Network</a>
        </footer>
      </main>
    </>
  );
}
function Loading() {
  return (
    <div className="loading" role="status">
      <LoaderCircle />
      Checking local fork…
    </div>
  );
}
function Problem({ text }: { text: string }) {
  return (
    <div className="sheet body">
      <h2>Invoice unavailable</h2>
      <p role="alert">{text}</p>
      <a className="outline" href="#/open">
        Open an invoice
      </a>
    </div>
  );
}
function LocalApp({ hash }: { hash: string }) {
  const [config, setConfig] = useState<Config>();
  const [error, setError] = useState("");
  useEffect(() => {
    loadConfig()
      .then(setConfig)
      .catch((e) => setError(explain(e)));
  }, []);
  if (error)
    return (
      <>
        <title>Session unavailable | Payfold</title>
        <header>
          <nav>
            <Brand />
          </nav>
        </header>
        <main>
          <Problem text={error + " Start the local fork and reload."} />
        </main>
      </>
    );
  return config ? <Workspace config={config} hash={hash} /> : <Loading />;
}

function subscribeToRoute(change: () => void) {
  function navigate() {
    window.scrollTo(0, 0);
    change();
  }
  window.addEventListener("hashchange", navigate);
  return () => window.removeEventListener("hashchange", navigate);
}

export function App() {
  const hash = useSyncExternalStore(subscribeToRoute, () => location.hash);
  if (location.pathname === "/" && /^#\/(app$|create$|invoice\/)/.test(hash))
    return (
      <MarketPrice>
        <LocalApp hash={hash} />
      </MarketPrice>
    );
  const site = <Site key={hash} hash={hash} />;
  const priced =
    location.pathname === "/" &&
    (!hash ||
      hash === "#/" ||
      hash === "#/team" ||
      isPortfolioRoute(hash) ||
      hash.startsWith("#/invite/"));
  return priced ? <MarketPrice>{site}</MarketPrice> : site;
}
