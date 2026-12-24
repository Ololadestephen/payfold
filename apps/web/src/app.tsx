import { TransactionNotices } from "./TransactionNotice";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import {
  clearBrowserSession,
  clearPrivySession,
  saveBrowserSession,
  savePrivySession,
  type Account,
} from "./account";
import { Access, appId, returningFromGoogle, type Intent } from "./auth/access";
import { privyWalletName } from "./auth/embedded";
import type { Config } from "./network/local";
import { MarketPrice } from "./MarketPrice";
import { Site } from "./site/Site";
import { isPortfolioRoute } from "./contributor/portfolio/routes";
import { SandboxBanner } from "./ui";
const ReceiptPage = lazy(() => import("./TransactionReceipt"));
const LocalApp = lazy(() => import("./dashboard/LocalApp"));
import { captureInvite } from "./team/directory/link";
function subscribeToRoute(change: () => void) {
  function navigate() {
    captureInvite();
    window.scrollTo(0, 0);
    change();
  }
  window.addEventListener("hashchange", navigate);
  return () => window.removeEventListener("hashchange", navigate);
}

function persistSessionAccount(config: Config | undefined, next?: Account) {
  if (!config) return;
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
}

function useWalletSession() {
  const [account, setAccountState] = useState<Account>();
  const [config, setConfig] = useState<Config>();
  const [privyIntent, setPrivyIntent] = useState<Intent | undefined>(() =>
    returningFromGoogle() ? "return" : undefined,
  );
  const [walletResetNotice, setWalletResetNotice] = useState("");
  const clearWalletResetNotice = useCallback(
    () => setWalletResetNotice(""),
    [],
  );
  const setAccount = useCallback(
    (next?: Account) => {
      persistSessionAccount(config, next);
      setAccountState(next);
    },
    [config],
  );
  useEffect(() => {
    if (!account || account.local || account.name === privyWalletName) return;
    const provider = account.provider;
    if (
      typeof provider.on !== "function" ||
      typeof provider.removeListener !== "function"
    )
      return;
    const reset = () => {
      if (config) clearBrowserSession(config);
      setAccountState(undefined);
      setWalletResetNotice("Wallet changed. Reconnect to review again.");
    };
    provider.on("accountsChanged", reset);
    provider.on("chainChanged", reset);
    provider.on("disconnect", reset);
    return () => {
      provider.removeListener("accountsChanged", reset);
      provider.removeListener("chainChanged", reset);
      provider.removeListener("disconnect", reset);
    };
  }, [account, config]);
  return {
    account,
    setAccount,
    config,
    setConfig,
    privyIntent,
    setPrivyIntent,
    walletResetNotice,
    clearWalletResetNotice,
  };
}

const appRoutePattern =
  /^#\/(?:app|create|send|dashboard|borrow|earn|team|invoices|activity|settings(?:\/network)?)$/;

function isAppRoute(hash: string) {
  return (
    isPortfolioRoute(hash) ||
    appRoutePattern.test(hash) ||
    hash.startsWith("#/invoice/")
  );
}

function RoutedPage() {
  const hash = useSyncExternalStore(subscribeToRoute, () => location.hash);
  const session = useWalletSession();
  const privyConnected =
    session.account?.name === privyWalletName ? session.account : undefined;
  // Keep PrivyProvider mounted while signed in so leaving to the landing page never drops the session.
  const privyAccess =
    appId &&
    session.config &&
    (session.privyIntent || privyConnected) ? (
      <Access
        config={session.config}
        intent={session.privyIntent}
        connected={privyConnected}
        close={() => session.setPrivyIntent(undefined)}
        finish={(next) => {
          session.setPrivyIntent(undefined);
          session.setAccount(next);
        }}
      />
    ) : null;
  let page;
  if (location.pathname === "/" && hash.startsWith("#/transaction/")) {
    page = (
      <Suspense fallback={<p role="status">Opening transaction…</p>}>
        <ReceiptPage key={hash} hash={hash.slice("#/transaction/".length)} />
      </Suspense>
    );
  } else if (location.pathname === "/" && isAppRoute(hash)) {
    page = (
      <MarketPrice>
        <Suspense
          fallback={
            <div className="loading" role="status">
              Loading workspace…
            </div>
          }
        >
          <LocalApp hash={hash} {...session} hostedAccess />
        </Suspense>
      </MarketPrice>
    );
  } else {
    const site = <Site key={hash} hash={hash} />;
    const priced =
      location.pathname === "/" &&
      (!hash || hash === "#/" || hash.startsWith("#/invite/"));
    page = priced ? <MarketPrice>{site}</MarketPrice> : site;
  }
  return (
    <>
      {privyAccess}
      {page}
    </>
  );
}

export function App() {
  return (
    <TransactionNotices>
      <SandboxBanner />
      <RoutedPage />
    </TransactionNotices>
  );
}
