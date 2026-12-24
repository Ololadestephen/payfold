import { TransactionNotices } from "./TransactionNotice";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { clearBrowserSession, type Account } from "./account";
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

function useWalletSession() {
  const [account, setAccount] = useState<Account>();
  const [config, setConfig] = useState<Config>();
  const [walletResetNotice, setWalletResetNotice] = useState("");
  const clearWalletResetNotice = useCallback(
    () => setWalletResetNotice(""),
    [],
  );
  useEffect(() => {
    if (!account || account.local) return;
    const provider = account.provider;
    if (
      typeof provider.on !== "function" ||
      typeof provider.removeListener !== "function"
    )
      return;
    const reset = () => {
      if (config) clearBrowserSession(config);
      setAccount(undefined);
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
  if (location.pathname === "/" && hash.startsWith("#/transaction/")) {
    return (
      <Suspense fallback={<p role="status">Opening transaction…</p>}>
        <ReceiptPage key={hash} hash={hash.slice("#/transaction/".length)} />
      </Suspense>
    );
  }
  if (location.pathname === "/" && isAppRoute(hash))
    return (
      <MarketPrice>
        <Suspense
          fallback={
            <div className="loading" role="status">
              Loading workspace…
            </div>
          }
        >
          <LocalApp hash={hash} {...session} />
        </Suspense>
      </MarketPrice>
    );
  const site = <Site key={hash} hash={hash} />;
  const priced =
    location.pathname === "/" &&
    (!hash || hash === "#/" || hash.startsWith("#/invite/"));
  return priced ? <MarketPrice>{site}</MarketPrice> : site;
}

export function App() {
  return (
    <TransactionNotices>
      <SandboxBanner />
      <RoutedPage />
    </TransactionNotices>
  );
}
