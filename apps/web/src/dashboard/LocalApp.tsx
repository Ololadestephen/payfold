import { MAINNET } from "../network/release";
import {
  Access,
  appId,
  returningFromGoogle,
  type Intent,
} from "../auth/access";
import { privyWalletName } from "../auth/embedded";
import { Dashboard, dashboardView } from "./Dashboard";
import { WalletContext } from "../contributor/portfolio/WalletContext";
import { Brand } from "../site/Brand";
import { TeamInvitation } from "../team/directory/TeamInvitation";
import { teamApi } from "../team/directory/api";
import { subscribeInvite, pendingInvite } from "../team/directory/link";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Settings,
  Wallet,
  ChevronDown,
  FileText,
  Server,
  LoaderCircle,
  X,
} from "lucide-react";
import { loadConfig, type Config } from "../network/protocol";
import { SANDBOX } from "../network/local";
import { invoiceLink, routeFor } from "../links";
import { useInvoice } from "../invoice/read";
import { explain } from "../network/errors";
import { useTransactions } from "../settlement/session";
import {
  clearBrowserSession,
  clearPrivySession,
  readPrivySession,
  reconnectBrowser,
  saveBrowserSession,
  savePrivySession,
  type Account,
} from "../account";
import { WalletPicker } from "./wallet";
import { InvoiceCard } from "../invoice/card";
import { TxHash, short } from "../ui";
import { Editor } from "../invoice/editor";

function Workspace({
  config,
  hash,
  account,
  setAccount: updateAccount,
  privyIntent,
  setPrivyIntent,
  hostedAccess,
  walletResetNotice,
  clearWalletResetNotice,
}: {
  config: Config;
  hash: string;
  account?: Account;
  setAccount: (account?: Account) => void;
  privyIntent?: Intent;
  setPrivyIntent?: (intent?: Intent) => void;
  hostedAccess: boolean;
  walletResetNotice: string;
  clearWalletResetNotice: () => void;
}) {
  const [picker, setPicker] = useState(false);
  const [localIntent, setLocalIntent] = useState<Intent | undefined>(() =>
    returningFromGoogle() ? "return" : undefined,
  );
  const intent = setPrivyIntent ? privyIntent : localIntent;
  const setIntent = setPrivyIntent ?? setLocalIntent;
  const setAccount = useCallback(
    (next?: Account) => {
      if (next && !next.local && next.name === "Browser wallet") {
        saveBrowserSession(config, next.address);
        clearPrivySession(config);
      } else if (next && next.name === privyWalletName) {
        savePrivySession(config, next.address);
        clearBrowserSession(config);
      } else {
        clearBrowserSession(config);
        clearPrivySession(config);
      }
      updateAccount(next);
    },
    [config, updateAccount],
  );
  const connected = account?.name === privyWalletName ? account : undefined;
  const session = useTransactions(config, account?.address);
  const { id, page } = routeFor(config, hash);
  const view = dashboardView(hash);
  const pending = useSyncExternalStore(subscribeInvite, pendingInvite);
  const invitation = !SANDBOX && view === "Team" ? pending : undefined;
  const title = invitation
    ? "Team invitation"
    : hash === "#/settings/network"
      ? "Network settings"
      : view === "Send"
        ? "Send payment"
        : (view ??
          (page === "create"
            ? "Create invoice"
            : page === "invalid"
              ? "Invoice unavailable"
              : (page === "replace" ? "Replace invoice" : "Invoice") +
                " #" +
                id));
  const result = useInvoice(config, id, account?.address, session.revision);
  useLayoutEffect(() => {
    setPicker(false);
    session.setMessage("");
  }, [hash, session.setMessage]);
  useEffect(() => {
    if (!walletResetNotice) return;
    session.setMessage(walletResetNotice);
    clearWalletResetNotice();
  }, [walletResetNotice, clearWalletResetNotice, session.setMessage]);
  const reconnected = useRef(false);
  const checkedInFor = useRef("");
  useEffect(() => {
    if (!account?.team || account.local) return;
    const key = config.deploymentBlockHash + ":" + account.address;
    if (checkedInFor.current === key) return;
    checkedInFor.current = key;
    void teamApi(account, config.deploymentBlockHash)
      .request("checkIn")
      .catch(() => {});
  }, [account, config.deploymentBlockHash]);
  useEffect(() => {
    if (account || reconnected.current) return;
    reconnected.current = true;
    let active = true;
    void reconnectBrowser(config).then((restored) => {
      if (!active) return;
      if (restored) {
        updateAccount(restored);
      } else if (appId && !intent && readPrivySession(config)) {
        setIntent("restore");
      }
    });
    return () => {
      active = false;
    };
  }, [account, config, intent, setIntent, updateAccount]);
  const connect = () => (connected ? setIntent("manage") : setPicker(true));
  const { blocked, attempt, warning, message } = session;
  const shared = { config, account, session, connect };
  return (
    <>
      <title>{title + " | Payfold"}</title>
      <header className="workspace">
        <nav aria-label={view ? "Wallet and network" : "Invoice navigation"}>
          <Brand />
          <div className="actions">
            {MAINNET && view && (
              <a className="chainLink" href="#/settings/network">
                <Server size={16} />
                Elysium mainnet
              </a>
            )}
            {view && (
              <a
                className="icon"
                href="#/settings"
                title="Settings"
                aria-label="Settings"
                aria-current={view === "Settings" ? "page" : undefined}
              >
                <Settings size={20} />
              </a>
            )}
            {!view && !invitation && (
              <a
                className="new"
                href={
                  id && page !== "invoice"
                    ? invoiceLink(config, id)
                    : "#/invoices"
                }
              >
                <FileText />
                {id && page !== "invoice" ? "View invoice" : "Invoices"}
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
                "Sign in"
              )}
            </button>
          </div>
        </nav>
      </header>
      <main className={view ? "deskMain" : undefined}>
        {(!MAINNET || !view) && (
          <a className="network" href="#/settings/network">
            <Server size={16} />
            {MAINNET
              ? "Elysium mainnet"
              : SANDBOX
                ? "Payfold sandbox, test funds only"
                : "Local Elysium fork, test funds only"}
          </a>
        )}
        {!hostedAccess && appId && (intent || connected) && (
          <Access
            config={config}
            intent={intent}
            connected={connected}
            close={() => setIntent(undefined)}
            finish={(next) => {
              setIntent(undefined);
              setAccount(next);
              session.setMessage("");
            }}
          />
        )}
        {picker && (
          <WalletPicker
            signIn={
              appId
                ? (method) => {
                    setPicker(false);
                    setIntent(method);
                  }
                : undefined
            }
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
        {((blocked && !session.busy) ||
          warning ||
          message ||
          session.recoveredInvoice) && (
          <div className="notice row" role="status">
            <div>
              {warning ||
                (blocked && !session.busy
                  ? attempt?.hash
                    ? "Transaction pending"
                    : "Checking broadcast. Do not retry."
                  : message)}
              {session.recoveredInvoice && (
                <a href={session.recoveredInvoice}>Open recovered invoice</a>
              )}
              {!session.busy && attempt?.hash && (
                <TxHash
                  full
                  hash={attempt.hash}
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
        {invitation ? (
          <TeamInvitation
            token={invitation}
            config={config}
            account={account}
            signIn={appId ? setIntent : undefined}
            disabled={session.busy || !!intent || picker}
            manage={connect}
          />
        ) : view ? (
          <WalletContext.Provider value={{ account, setAccount, session }}>
            <Dashboard
              hash={hash}
              view={view}
              account={account}
              config={config}
              revision={session.revision}
              connect={connect}
            />
          </WalletContext.Provider>
        ) : page === "invalid" ? (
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
        {!view && (
          <footer>
            <a href="#/send">Send payment</a>
            <a href="#/dashboard">Overview</a>
            <a href="#/team">Team payroll</a>

            <a href="#/network">Network</a>
          </footer>
        )}
      </main>
    </>
  );
}
function Loading() {
  return (
    <div className="loading" role="status">
      <title>Checking network | Payfold</title>
      <LoaderCircle />
      Checking network…
    </div>
  );
}
function Problem({
  text,
  offline = false,
}: {
  text: string;
  offline?: boolean;
}) {
  return (
    <div className="sheet body">
      <h1>{offline ? "Session unavailable" : "Invoice unavailable"}</h1>
      <p role="alert">{text}</p>
      {offline ? (
        <button className="outline" onClick={() => location.reload()}>
          Try again
        </button>
      ) : (
        <a className="outline" href="#/open">
          Open an invoice
        </a>
      )}
    </div>
  );
}
export default function LocalApp({
  hash,
  account,
  setAccount,
  config: cachedConfig,
  setConfig: cacheConfig,
  privyIntent,
  setPrivyIntent,
  hostedAccess = false,
  walletResetNotice = "",
  clearWalletResetNotice = () => {},
}: {
  hash: string;
  account?: Account;
  setAccount?: (account?: Account) => void;
  config?: Config;
  setConfig?: (config: Config) => void;
  privyIntent?: Intent;
  setPrivyIntent?: (intent?: Intent) => void;
  hostedAccess?: boolean;
  walletResetNotice?: string;
  clearWalletResetNotice?: () => void;
}) {
  const [localConfig, setLocalConfig] = useState<Config>();
  const [localAccount, setLocalAccount] = useState<Account>();
  const [error, setError] = useState("");
  const config = cachedConfig ?? localConfig;
  const activeAccount = setAccount ? account : localAccount;
  const updateAccount = setAccount ?? setLocalAccount;
  useEffect(() => {
    if (config) return;
    loadConfig()
      .then((loaded) => {
        if (cacheConfig) cacheConfig(loaded);
        else setLocalConfig(loaded);
      })
      .catch((e) => setError(explain(e)));
  }, [config, cacheConfig]);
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
          <Problem
            offline
            text={
              MAINNET
                ? "Payfold couldn’t verify the Elysium deployment. Try again later."
                : error + " Start the local fork and reload."
            }
          />
        </main>
      </>
    );
  return config ? (
    <Workspace
      config={config}
      hash={hash}
      account={activeAccount}
      setAccount={updateAccount}
      privyIntent={privyIntent}
      setPrivyIntent={setPrivyIntent}
      hostedAccess={hostedAccess}
      walletResetNotice={walletResetNotice}
      clearWalletResetNotice={clearWalletResetNotice}
    />
  ) : (
    <Loading />
  );
}
