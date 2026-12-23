import { MAINNET } from "../network/release";
import { Activity } from "./Activity";
import { Lending } from "../lending/Lending";
import { SendPayment } from "../payroll/SendPayment";
import { HandCoins, PiggyBank, Send } from "lucide-react";
import { useState } from "react";
import {
  LayoutDashboard,
  FileText,
  Users,
  Layers,
  History,
  Settings,
  Server,
} from "lucide-react";
import type { Account } from "../account";
import {
  isPortfolioRoute,
  portfolioAddress,
} from "../contributor/portfolio/routes";
import { Network } from "../site/Network";
import { Portfolio } from "../contributor/portfolio/Portfolio";
import { TeamReview } from "../team/TeamReview";
import { NETWORK_NAME, SANDBOX, type Config } from "../network/local";
import { CopyValue } from "../ui";
import { Records } from "./Records";
import { AnimatedContent } from "./Motion";
import "./dashboard.css";

const pages = [
  ["#/send", "Send", Send],
  ["#/dashboard", "Overview", LayoutDashboard],
  ["#/team", "Team", Users],
  ["#/invoices", "Invoices", FileText],
  ["#/portfolio", "Portfolio", Layers],
  ["#/borrow", "Borrow", HandCoins],
  ["#/earn", "Earn", PiggyBank],
  ["#/activity", "Activity", History],
  ["#/settings", "Settings", Settings],
] as const;
export function dashboardView(hash: string) {
  if (hash === "#/settings/network") return "Settings";
  return pages.find(
    ([href]) => href === (isPortfolioRoute(hash) ? "#/portfolio" : hash),
  )?.[1];
}
type View = NonNullable<ReturnType<typeof dashboardView>>;
const densityKey = "payfold-dashboard-density";

function savedDensity() {
  try {
    return localStorage.getItem(densityKey) === "compact";
  } catch {
    return false;
  }
}

function Preferences({
  account,
  compact,
  setCompact,
  config,
}: {
  account?: Account;
  compact: boolean;
  setCompact: (value: boolean) => void;
  config: Config;
}) {
  const [note, setNote] = useState("");
  return (
    <article className="preferences stack">
      <h1>Settings</h1>
      <section>
        <h2>Wallet</h2>
        {account ? (
          <>
            <p>{account.name}</p>
            <CopyValue full label="connected wallet" value={account.address} />
          </>
        ) : (
          <p>
            Sign in to see your balance and invoices. Anyone can view receipts.
          </p>
        )}
      </section>
      <section>
        <h2>Invoice lists</h2>
        <label className="includeUnassigned">
          <input
            type="checkbox"
            checked={compact}
            onChange={(event) => {
              const selected = event.target.checked;
              setCompact(selected);
              try {
                localStorage.setItem(
                  densityKey,
                  selected ? "compact" : "comfortable",
                );
                setNote("Saved in this browser.");
              } catch {
                setNote(
                  "Storage unavailable. This change applies until you leave the workspace.",
                );
              }
            }}
          />
          Use compact rows
        </label>
        <p role="status">{note}</p>
      </section>
      <section>
        <h2>
          {MAINNET
            ? "Elysium mainnet"
            : SANDBOX
              ? "Payfold sandbox"
              : "Local Elysium fork"}
        </h2>
        <p>
          {MAINNET ? (
            "Payfold contract"
          ) : (
            <>
              {SANDBOX ? NETWORK_NAME : "Anvil 31337"} uses test funds. Invoice
              links belong to this session. The current Payfold contract is
            </>
          )}
        </p>
        <CopyValue full label="Payfold contract" value={config.address} />
        <div>
          <a href="#/settings/network" className="textLink">
            <Server />
            Network details
          </a>
        </div>
      </section>
    </article>
  );
}

export function Dashboard({
  view,
  hash,
  config,
  account,
  revision,
  connect,
}: {
  view: View;
  hash: string;
  config: Config;
  account?: Account;
  revision: number;
  connect: () => void;
}) {
  const [compact, setCompact] = useState(savedDensity);
  return (
    <div className="desk inner" data-compact={compact}>
      {/* Adapted from React Bits Dock. Navigation remains stable for touch and keyboard users. */}
      <nav className="deskNav" data-lending={!SANDBOX} aria-label="Workspace">
        {pages
          .filter(
            ([path]) => !SANDBOX || !["#/borrow", "#/earn"].includes(path),
          )
          .map(([path, label, Icon]) => (
            <a
              key={path}
              href={path}
              aria-current={label === view ? "page" : undefined}
            >
              <Icon />
              {label}
            </a>
          ))}
      </nav>
      <AnimatedContent key={hash}>
        {hash === "#/settings/network" ? (
          <Network />
        ) : view === "Send" ? (
          <SendPayment config={config} account={account} connect={connect} />
        ) : view === "Borrow" || view === "Earn" ? (
          <Lending
            key={view + account?.address}
            view={view}
            config={config}
            account={account}
          />
        ) : view === "Activity" ? (
          <Activity
            key={String(account?.address) + revision}
            config={config}
            wallet={account?.address}
          />
        ) : view === "Team" ? (
          <TeamReview />
        ) : view === "Portfolio" ? (
          <Portfolio
            initialAddress={portfolioAddress(hash) || account?.address}
          />
        ) : view === "Settings" ? (
          <Preferences
            account={account}
            config={config}
            compact={compact}
            setCompact={setCompact}
          />
        ) : (
          <Records
            view={view}
            key={String(account?.address) + revision}
            config={config}
            wallet={account?.address}
          />
        )}
      </AnimatedContent>
    </div>
  );
}
