import { returningFromGoogle } from "./auth/access";
import { TransactionNotices } from "./TransactionNotice";
import { lazy, Suspense, useSyncExternalStore } from "react";
import { MarketPrice } from "./MarketPrice";
import { Site } from "./site/Site";
import { isPortfolioRoute } from "./contributor/portfolio/routes";
import { SandboxBanner } from "./ui";
const ReceiptPage = lazy(() => import("./TransactionReceipt"));
const LocalApp = lazy(() => import("./dashboard/LocalApp"));
function subscribeToRoute(change: () => void) {
  function navigate() {
    window.scrollTo(0, 0);
    change();
  }
  window.addEventListener("hashchange", navigate);
  return () => window.removeEventListener("hashchange", navigate);
}

function RoutedPage() {
  const hash = useSyncExternalStore(
    subscribeToRoute,
    () => location.hash || (returningFromGoogle() ? "#/dashboard" : ""),
  );
  if (location.pathname === "/" && hash.startsWith("#/transaction/")) {
    return (
      <Suspense fallback={<p role="status">Opening transaction…</p>}>
        <ReceiptPage key={hash} hash={hash.slice("#/transaction/".length)} />
      </Suspense>
    );
  }
  if (
    location.pathname === "/" &&
    (isPortfolioRoute(hash) ||
      /^#\/(?:app|create|dashboard|borrow|earn|team|invoices|activity|settings(?:\/network)?)$/.test(
        hash,
      ) ||
      hash.startsWith("#/invoice/"))
  )
    return (
      <MarketPrice>
        <Suspense
          fallback={
            <div className="loading" role="status">
              Loading workspace…
            </div>
          }
        >
          <LocalApp hash={hash} />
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
