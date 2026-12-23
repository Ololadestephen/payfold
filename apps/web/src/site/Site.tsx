import { MAINNET } from "../network/release";
import { useRef, useState } from "react";
import { Send, Menu, X, Server } from "lucide-react";
import { MONTRA_SECURITY_DOCS } from "../ui";
import { Brand } from "./Brand";
import { Calculator } from "./Calculator";
import { usePayout } from "./usePayout";
import { Audience, Confidence, ForTeams } from "./Confidence";
import { InvoiceFolder } from "./InvoiceFolder";
import { OpenInvoice } from "./OpenInvoice";
import { Invitation } from "../contributor/Invitation";
import { portfolioLink } from "../contributor/portfolio/routes";
import { Basket, Network } from "./Network";
import { CommonQuestions, FAQ } from "./Questions";
import { SANDBOX } from "../network/local";
import "./site.css";
import "./sections.css";
import "./responsive.css";
import "./landing.css";

const networkLabel = MAINNET
  ? "Elysium mainnet"
  : SANDBOX
    ? "Payfold sandbox, test funds only"
    : "Local Elysium fork, test funds only";

const navigation = [
  ["#/guide", "How it works"],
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
        <a className="go" href="/#/dashboard">
          Launch app
        </a>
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
              Send Compute by <em>email or wallet.</em>
            </h1>
            <p className="heroSummary">
              Pay one person or a whole team. Keep Compute, swap it for USDC or
              borrow against it. You can also lend USDC.
            </p>
            <div className="heroActions">
              <a className="action" href="/#/send">
                <Send />
                Send payment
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
      <Basket />
      <Confidence />
      <section
        className="aboutPayfold wrap split"
        aria-labelledby="about-title"
      >
        <div>
          <h2 id="about-title">
            About <em>Payfold</em>
          </h2>
          <p>
            We built Payfold so getting paid doesn’t start with setting up a
            wallet.
          </p>
          <p>
            Send Compute to an email address. The recipient can sign in later to
            access their payment and choose what to keep.
          </p>
        </div>
        <div className="aboutArtwork" aria-hidden="true">
          <img src="/fold-art.svg" alt="" width="420" height="272" />
        </div>
      </section>
      <section className="common wrap" aria-labelledby="common-title">
        <h2 id="common-title">Questions? We have answers.</h2>
        <CommonQuestions />
        <a href="/#/faq" className="textLink">
          Read all questions
        </a>
      </section>
      <section className="wrap closing">
        <h2>Send your first payment</h2>
        <p>All you need from the recipient is an email or wallet address.</p>
        <a className="action" href="/#/send">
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
      <h2>1. Choose who to pay</h2>
      <p>
        Open <strong>Send</strong> and enter an email or Elysium wallet address.
        To pay by email, sign in with email or Google. Payfold creates a wallet
        for the recipient if they need one.
      </p>
      <h2>2. Review and send</h2>
      <p>
        Enter the amount in Compute or USD. Check the recipient and exact
        shares. You can include HYPE for their network fees. Approve the shares
        if prompted, then sign the payment.
      </p>
      <h2>3. Check the receipt</h2>
      <p>
        Open <strong>Activity</strong> to check the transaction before sending
        again. If you’re paying an invoice, use its link. A direct payment
        leaves the invoice unpaid.
      </p>
      <h2>Receiving Compute?</h2>
      <p>
        Sign in with the email or wallet that received the payment. In{" "}
        <strong>Overview</strong>, keep your shares, redeem the four assets or
        convert to USDC. Receiving is free. Moving funds requires HYPE.
      </p>
      <h2>Teams and invoices</h2>
      <p>
        Use <strong>Team</strong> for payroll and batch payments. Request
        payment in <strong>Invoices</strong>.
      </p>
      <h2>Borrow or lend USDC</h2>
      <p>
        In{" "}
        <a className="textLink" href="/#/borrow">
          Borrow
        </a>
        , choose an available offer. Check how much Compute you’ll lock, the
        total USDC due and the deadline. Repay on time to get your Compute back.
        If you default, the lender can claim up to 80% of your collateral.
      </p>
      <p>
        In{" "}
        <a className="textLink" href="/#/earn">
          Earn
        </a>
        , set the USDC amount, interest, term and required Compute collateral.
        You earn interest only if the borrower repays. On default, the Compute
        you receive may be worth less than you lent.
      </p>
      <a href="/#/send" className="action">
        Send payment
      </a>
    </article>
  );
}

const titles: Record<string, string> = {
  "#/": "Send Compute by email or wallet",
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
            <p>Powered by Montra · Built on Elysium</p>
            {!MAINNET && <p>{networkLabel}</p>}
          </div>
          <div>
            <strong>Product</strong>
            <a href="/#/send">Send payment</a>
            <a href="/#/invoices">Invoices</a>
            <a href="/#/borrow">Lending</a>

            <a href="/#/team">Team payroll</a>
            <a href={"/" + portfolioLink()}>Overview</a>
          </div>
          <div>
            <strong>Resources</strong>
            <a href="/#/guide">How it works</a>
            <a href="/#/for-teams">Team guide</a>
            <a href="/#/network">Network</a>
            <a href={MONTRA_SECURITY_DOCS}>Montra security</a>
          </div>
          <div>
            <strong>Help</strong>
            <a href="/#/faq">FAQ</a>
            <a href="/#/open">Open invoice</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
