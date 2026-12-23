import { MAINNET } from "../network/release";
import { Activity } from "./Activity";
import { Lending } from "../lending/Lending";
import { SendPayment } from "../payroll/SendPayment";

import { useState } from "react";
import {
  Ellipsis,
  HandCoins,
  Send,
  LayoutDashboard,
  FileText,
  Users,
  History,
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
import { CopyValue, Modal } from "../ui";
import { Records } from "./Records";
import { AnimatedContent } from "./Motion";
import "./dashboard.css";

const pages = [
  ["#/send", "Send", Send],
  ["#/dashboard", "Overview", LayoutDashboard],
  ["#/team", "Team", Users],
  ["#/invoices", "Invoices", FileText],
  ["#/borrow", "Lending", HandCoins],
  ["#/activity", "Activity", History],
] as const;
export function dashboardView(hash: string) {
  if (hash === "#/settings" || hash === "#/settings/network") return "Settings";
  if (isPortfolioRoute(hash)) return "Overview";
  if (hash === "#/earn") return "Lending";
  return pages.find(([href]) => href === hash)?.[1];
}
type View = NonNullable<ReturnType<typeof dashboardView>>;
const densityKey = "payfold-dashboard-density";

const destinations = pages.filter(
  ([path]) => !SANDBOX || !["#/borrow", "#/earn"].includes(path),
);
const extraPages = destinations.slice(4);

function WorkspaceNav({ view }: { view: View }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <nav className="deskNav" aria-label="Workspace">
        {destinations.map(([path, label, Icon], index) => (
          <a
            key={path}
            className={index >= 4 ? "secondaryPage" : undefined}
            href={path}
            aria-current={label === view ? "page" : undefined}
          >
            <Icon />
            {label}
          </a>
        ))}
        <button
          className="morePages"
          aria-haspopup="dialog"
          aria-expanded={open}
          data-active={extraPages.some(([, label]) => label === view)}
          onClick={() => setOpen(true)}
        >
          <Ellipsis /> More
        </button>
      </nav>
      {open && (
        <Modal title="More pages" onClose={close}>
          <div className="pageLinks">
            {extraPages.map(([path, label, Icon]) => (
              <a
                key={path}
                href={path}
                aria-current={label === view ? "page" : undefined}
                onClick={close}
              >
                <Icon />
                {label}
              </a>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}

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
      <div className="settingsPanel">
        <section>
          <h2>Wallet</h2>
          {account ? (
            <>
              <p>{account.name}</p>
              <CopyValue
                full
                label="connected wallet"
                value={account.address}
              />
            </>
          ) : (
            <p>Sign in to see your wallet address.</p>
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
          {note && <p role="status">{note}</p>}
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
                {SANDBOX ? NETWORK_NAME : "Anvil 31337"} uses test funds.
                Invoice links only work in this session.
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
      </div>
      <a className="textLink" href="#/faq">
        Frequently asked questions
      </a>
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
      <WorkspaceNav view={view} />
      <AnimatedContent key={hash}>
        {hash === "#/settings/network" ? (
          <Network />
        ) : view === "Send" ? (
          <SendPayment config={config} account={account} connect={connect} />
        ) : view === "Lending" ? (
          <div className="stack">
            <div className="lendingViews">
              <a
                href="#/borrow"
                aria-current={hash !== "#/earn" ? "page" : undefined}
              >
                Borrow
              </a>
              <a
                href="#/earn"
                aria-current={hash === "#/earn" ? "page" : undefined}
              >
                Earn
              </a>
            </div>
            <Lending
              key={hash + account?.address}
              view={hash === "#/earn" ? "Earn" : "Borrow"}
              config={config}
              account={account}
            />
          </div>
        ) : view === "Activity" ? (
          <Activity
            key={String(account?.address) + revision}
            config={config}
            wallet={account?.address}
            connect={connect}
          />
        ) : view === "Team" ? (
          <TeamReview config={config} />
        ) : view === "Overview" ? (
          <Portfolio
            config={config}
            connect={connect}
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
            connect={connect}
          />
        )}
      </AnimatedContent>
    </div>
  );
}
