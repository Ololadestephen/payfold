import { MAINNET } from "../network/release";
import { useRef, useState } from "react";
import { Send, Menu, X, Server } from "lucide-react";
import { MONTRA_SECURITY_DOCS } from "../ui";
import { Brand } from "./Brand";
import { Calculator } from "./Calculator";
import { usePayout } from "./usePayout";
import { Audience, Confidence, ForTeams } from "./Confidence";
import { InvoiceFolder } from "./InvoiceFolder";
import { OpenInvoice, ReceiptSearch } from "./OpenInvoice";
import { Invitation } from "../contributor/Invitation";
import { portfolioLink } from "../contributor/portfolio/routes";
import { Basket, Network } from "./Network";
import { CommonQuestions, FAQ } from "./Questions";
import { SANDBOX } from "../network/local";
import "./site.css";
import "./sections.css";
import "./responsive.css";

const networkLabel = MAINNET
  ? "Elysium mainnet"
  : SANDBOX
    ? "Payfold sandbox, test funds only"
    : "Local Elysium fork, test funds only";

const navigation = [
  ["#/guide", "How it works"],
  ["#/for-teams", "For teams"],
  ["#/faq", "FAQ"],
] as const;

function Header({ hash }: { hash: string }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <header
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <nav aria-label="Main" className="wrap">
        <Brand />
        <a className="go" href="/#/dashboard">
          Launch app
        </a>
        <button
          ref={trigger}
          className="menu"
          aria-controls="pages"
          aria-expanded={open}
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => setOpen(!open)}
        >
          {open ? <X /> : <Menu />}
        </button>
        <div id="pages" className={open ? "pages expanded" : "pages"}>
          {navigation.map(([href, label]) => (
            <a
              key={href}
              href={"/" + href}
              onClick={() => setOpen(false)}
              aria-current={hash === href ? "page" : undefined}
            >
              {label}
            </a>
          ))}
        </div>
      </nav>
    </header>
  );
}

function PaperPlane() {
  return (
    <g className="paperPlane">
      <path fill="var(--wing)" d="M0 29 104 0 37 48Z" />
      <path fill="var(--crease)" d="M37 48 104 0 43 77Z" />
      <path fill="var(--fold-shadow)" d="M43 77 51 52 70 57Z" />
      <path fill="var(--wing-tip)" d="M46 51 104 0 76 72Z" />
      <path fill="var(--surface)" d="M46 51 104 0 50 51 76 72Z" />
    </g>
  );
}

function PaperSky() {
  return (
    <div className="paperSky" aria-hidden="true">
      <svg
        className="paperEdge"
        viewBox="0 0 1440 140"
        preserveAspectRatio="none"
      >
        <path fill="var(--paper)" d="M0 10 490 140H0ZM1440 0 880 140H1440Z" />
        <path
          fill="var(--paper-shadow)"
          d="M0 10 242 112 490 140ZM1440 0 1200 112 880 140Z"
        />
        <path fill="var(--tint)" d="M0 75 605 140H0ZM1440 78 690 140H1440Z" />
        <path
          fill="var(--paper-crease)"
          d="M0 75 155 140H0ZM1440 78 1250 140H1440Z"
        />
      </svg>
      <svg className="outgoing" viewBox="0 0 600 180">
        <path
          className="flightPath"
          d="M-2000 90H0C96 90 150 175 294 138C375 117 347 75 311 96C268 121 355 218 491 82"
        />
        <g transform="translate(478 15) rotate(-7 52 38)">
          <PaperPlane />
        </g>
      </svg>
      <svg className="incoming" viewBox="0 0 550 180">
        <path className="flightPath" d="M560 38C409 6 355 224 81 65" />
        <g transform="translate(85 15) scale(-.64 .64) rotate(-9 52 38)">
          <PaperPlane />
        </g>
      </svg>
    </div>
  );
}

function Home() {
  const payout = usePayout();
  return (
    <>
      <section className="heroScene">
        <PaperSky />
        <div className="intro wrap">
          <div className="introText">
            <h1>
              Send Compute to any <em>email or wallet</em> — for individuals or
              teams.
            </h1>
            <p>
              Pay a friend or run payroll. Recipients can sign in by email, keep
              their shares or convert them to USDC.
            </p>
            <div className="heroActions">
              <a className="action" href="/#/send">
                <Send />
                Send payment
              </a>
              <a className="textLink" href="/#/create">
                Create invoice
              </a>
            </div>
            <a className="networkNote" href="/#/network">
              <Server />
              {networkLabel}
            </a>
          </div>
          <InvoiceFolder payout={payout} />
        </div>
      </section>
      <Audience />
      <Calculator payout={payout} />
      <ForTeams />
      <Basket />
      <Confidence />
      <ReceiptSearch />
      <section className="common wrap">
        <div>
          <h2>
            Common <em>questions</em>
          </h2>
          <a href="/#/faq" className="textLink">
            Read all questions
          </a>
        </div>
        <CommonQuestions />
      </section>
      <section className="wrap closing">
        <h2>
          Send your first <em>payment</em>
        </h2>
        <a className="action" href="/#/send">
          <Send />
          Send payment
        </a>
      </section>
    </>
  );
}

function Guide() {
  return (
    <article className="reading">
      <h1>
        How <em>Payfold</em> works
      </h1>
      <h2>Send Compute</h2>
      <p>
        Sign in and enter an email or Elysium wallet address. For email
        payments, use a verified email or Google account. Choose the amount and
        add HYPE if you want to cover the recipient’s first network fee.
      </p>
      <p>
        Check the full address and amount. If prompted, approve the exact number
        of shares, then sign the payment. Check Activity for confirmation before
        trying again.
      </p>
      <h2>Receive a payment</h2>
      <p>
        Sign in with the email or wallet the sender used. Open Portfolio to keep
        your Compute, redeem the four assets or check a USDC quote. You need
        HYPE to move funds, but receiving them is free.
      </p>
      <h2>Request a payment by invoice</h2>
      <p>
        Choose the number of shares, expiry and delivery method. For the
        underlying assets, review the minimum for each token. Sign and share the
        link with the payer.
      </p>
      <p>
        The payer opens the link to settle the invoice. A separate direct
        transfer leaves it unpaid. Once it settles, anyone with the link can
        check the receipt.
      </p>
      <a href="/#/send" className="action">
        Send payment
      </a>
    </article>
  );
}

const titles: Record<string, string> = {
  "#/": "Send Compute to any email or wallet",
  "#/guide": "How it works",
  "#/open": "Open invoice",
  "#/for-teams": "For teams",
  "#/network": "Network",
  "#/faq": "Frequently asked questions",
};

function Page({ page }: { page: string }) {
  switch (page) {
    case "#/":
      return <Home />;
    case "#/guide":
      return <Guide />;
    case "#/for-teams":
      return <ForTeams page />;
    case "#/open":
      return <OpenInvoice />;
    case "#/network":
      return <Network />;
    case "#/faq":
      return <FAQ />;
    default:
      return (
        <article className="reading">
          <h1>
            Page <em>unavailable</em>
          </h1>
          <p>
            Check the address or{" "}
            <a className="textLink" href="/#/open">
              look up an invoice
            </a>
            .
          </p>
          <a className="action" href="/">
            Back to Payfold
          </a>
        </article>
      );
  }
}
export function Site({ hash }: { hash: string }) {
  const page = location.pathname === "/" ? hash || "#/" : "#/missing";
  const invitation = MAINNET ? null : page.match(/^#\/invite\/([a-f0-9]{64})$/);
  const title = invitation
    ? "Contributor invitation"
    : (titles[page] ?? "Page unavailable");
  return (
    <div className="site">
      <title>{title + " | Payfold"}</title>
      <Header hash={page} />
      <main
        id="content"
        tabIndex={-1}
        className={page === "#/" ? "" : "wrap inner"}
      >
        {!MAINNET && invitation ? (
          <Invitation token={invitation[1]} />
        ) : (
          <Page page={page} />
        )}
      </main>
      <footer>
        <div className="wrap">
          <div>
            <Brand />
            <p>{networkLabel}</p>
          </div>
          <div>
            <a href="/#/send">Send payment</a>
            <a href="/#/create">Create invoice</a>

            <a href="/#/team">Team payroll</a>
            <a href={"/" + portfolioLink()}>Wallet portfolio</a>
            <a href="/#/open">Open invoice</a>
          </div>
          <div>
            <a href="/#/guide">How it works</a>
            <a href="/#/network">Network</a>
            <a href="/#/faq">FAQ</a>
            <a href={MONTRA_SECURITY_DOCS}>Montra security</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
