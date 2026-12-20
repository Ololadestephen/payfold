import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Plus,
  Wallet,
  ChevronDown,
  ArrowLeft,
  LoaderCircle,
  X,
} from "lucide-react";
import { loadConfig, type Config } from "./protocol";
import { invoiceLink, routeFor } from "./links";
import { useInvoice, explain } from "./useInvoice";
import { useTransactions } from "./session";
import type { Account } from "./account";
import { WalletPicker } from "./wallet";
import { InvoiceCard } from "./invoice";
import { CopyValue, short } from "./ui";
import { Editor } from "./editor";
import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-500.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/ibm-plex-sans/latin-700.css";
import "./style.css";

function Workspace({ config }: { config: Config }) {
  const [hash, setHash] = useState(location.hash);
  const [picker, setPicker] = useState(false);
  const [account, setAccount] = useState<Account>();
  const session = useTransactions(config);
  const { id, page } = routeFor(config, hash);
  const result = useInvoice(config, id, account?.address, session.revision);
  const first = invoiceLink(config, BigInt(config.invoiceId));
  useEffect(() => {
    const change = () => {
      setHash(location.hash);
      window.scrollTo(0, 0);
      setPicker(false);
      session.setMessage("");
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, [session.setMessage]);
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
      <header>
        <nav>
          <a className="brand" href={first}>
            <img alt="" src="/fold.svg" />
            Payfold
          </a>
          <div className="actions">
            {page === "invoice" ? (
              <a href="#/create" className="new">
                <Plus />
                Create invoice
              </a>
            ) : (
              <a className="new" href={id ? invoiceLink(config, id) : first}>
                <ArrowLeft />
                Invoice
              </a>
            )}
            <button className="outline" disabled={blocked} onClick={connect}>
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
          <span className="networkMark" />
          Elysium <span>Local fork</span>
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
        {(blocked || message) && (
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
        <footer>Local simulation · No real funds move</footer>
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
      <a className="outline" href="/">
        Open local demo
      </a>
    </div>
  );
}
function App() {
  const [config, setConfig] = useState<Config>();
  const [error, setError] = useState("");
  useEffect(() => {
    loadConfig()
      .then(setConfig)
      .catch((e) => setError(explain(e)));
  }, []);
  if (error)
    return (
      <main>
        <Problem text={error + " Start the local fork and reload."} />
      </main>
    );
  return config ? <Workspace config={config} /> : <Loading />;
}
createRoot(document.getElementById("root")!).render(<App />);
