import { MAINNET } from "../network/release";
import { useRef, useState } from "react";
import {
  Plus,
  Send,
  Menu,
  X,
  Layers,
  Link2,
  BadgeCheck,
  Server,
} from "lucide-react";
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
import { LOCAL_CHAIN_ID, SANDBOX } from "../network/local";
import "./site.css";
import "./sections.css";
import "./responsive.css";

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
              No existing wallet required to receive. Recipients can keep
              Compute shares, redeem the four underlying assets, convert to
              USDC, send funds onward, or borrow against Compute when a lender
              is available.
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
              {MAINNET
                ? "Elysium mainnet"
                : SANDBOX
                  ? "Payfold sandbox, test funds only"
                  : "Local Elysium fork, test funds only"}
            </a>
          </div>
          <InvoiceFolder payout={payout} />
        </div>
      </section>
      <Calculator payout={payout} />
      <section className="walkthrough wrap">
        <div>
          <h2>
            From request <br />
            <em>to receipt</em>
          </h2>
        </div>
        <div>
          <h3>
            <Layers />
            Set the terms
          </h3>
          <p>
            Choose shares or all four underlying assets, pick an expiry and sign
            as the recipient. You can limit payment to a specific wallet.
          </p>
          <h3>
            <Link2 />
            Send the link
          </h3>
          <p>
            Your client reviews the share cost before connecting. If approval is
            needed, they authorize the exact amount before signing the payment.
          </p>
          <h3>
            <BadgeCheck />
            Check the delivery
          </h3>
          <p>
            Payfold checks the recipient’s balance changes. If even one asset
            falls short, the whole payment reverts.
          </p>
          <a href="/#/guide" className="textLink">
            Read the payment guide
          </a>
        </div>
      </section>
      <Audience />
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
        <Questions limit={4} />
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

const questions = [
  [
    "Can I convert my payment to USDC?",
    "Choose to keep Compute shares. After payment, open your wallet portfolio to review a separate USDC swap on Elysium. Each approval and swap requires its own signature.",
  ],
  [
    "What is Compute?",
    "Compute is a Montra composite. Each share represents a basket of wNVDAx, EQANT, EQSPCX and EQMU. The payer needs Compute shares before paying an invoice.",
  ],
  [
    "What does a minimum protect?",
    "It sets the smallest quantity of each asset the recipient accepts. A 1% tolerance on a quote of 101 base units sets a minimum of 100 units after rounding up. Market prices can still change.",
  ],
  [
    "Why are there two wallet requests?",
    "When the current allowance is too small, the payer first authorizes Payfold to spend the exact share amount. A separate payment sends the assets. An approval can remain after a failed payment.",
  ],
  [
    "What if a payment falls short?",
    "Payfold blocks the payment if the estimate is below any minimum. If a shortfall occurs during execution, the contract reverses the transfers. Network fees can still apply.",
  ],
  [
    "Can I change an invoice?",
    "The recipient can replace an open invoice in one transaction. Its old link shows the replacement and the payer reviews the new terms before paying.",
  ],
  [
    "Do I need a wallet to check a receipt?",
    "Anyone with the invoice link and access to the same network can check the receipt. Payfold checks the contract, payment event and transaction against the chain.",
  ],
  [
    "Where can I find my transactions?",
    "Open Activity in the app. Connect a wallet to filter the list to that account. Select a lending transaction or the block number beside an invoice to see its receipt.",
  ],
  [
    "Can I send real funds here?",
    MAINNET
      ? "Yes. Transactions on Elysium mainnet use real funds. Check amounts and addresses before signing."
      : `No. Payfold runs on an isolated fork of Elysium. Your wallet signs transactions on chain ${LOCAL_CHAIN_ID} using test balances. Both parties need access to the same fork.`,
  ],
];

function Questions({ limit = questions.length }: { limit?: number }) {
  return (
    <div className="questions">
      {questions.slice(0, limit).map(([question, answer]) => (
        <details key={question}>
          <summary>
            {question}
            <Plus aria-hidden="true" />
          </summary>
          <p>{answer}</p>
        </details>
      ))}
    </div>
  );
}

function Guide() {
  return (
    <article className="reading">
      <h1>
        How <em>Payfold</em> works
      </h1>
      <h2>The recipient sets the terms</h2>
      <p>
        Choose a share amount and expiry. Keep the Compute shares or ask for the
        assets inside. For assets, review each minimum before creating the
        invoice. Send the link to your client.
      </p>
      <h2>The payer reviews the link</h2>
      <p>
        Check the recipient address and share cost. The estimated quantities
        come from a specific block. If approval is needed, authorize the exact
        amount. Payfold checks the terms again and simulates the payment before
        asking for a payment signature.
      </p>
      <h2>The contract checks delivery</h2>
      <p>
        A share invoice sends Compute directly. For an asset invoice, Montra
        redeems the shares to the recipient. Payfold checks each balance
        increase against the agreed minimum. The invoice can settle once.
      </p>
      <h2>Either party can check the receipt</h2>
      <p>
        Open the link without a wallet to see the shares spent and the amounts
        received. If the app loses access to payment evidence, it withholds
        confirmation until the transaction can be checked again.
      </p>
      <a href="/#/create" className="action">
        Create invoice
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
      return (
        <article className="reading">
          <h1>
            Common <em>questions</em>
          </h1>
          <Questions />
        </article>
      );
    default:
      return (
        <article className="reading">
          <h1>
            Page <em>unavailable</em>
          </h1>
          <p>
            Check the address. If you have an invoice number, you can look it up
            on Elysium.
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
            <p>
              {MAINNET
                ? "Elysium mainnet"
                : "Local Elysium fork, test funds only"}
            </p>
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
