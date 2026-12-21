import { useRef, useState } from "react";
import { Plus, Menu, X, Layers, Link2, BadgeCheck, Server } from "lucide-react";
import { MONTRA_SECURITY_DOCS } from "../ui";
import { Brand } from "../Brand";
import { Calculator } from "./Calculator";
import { usePayout } from "./usePayout";
import { Confidence, ForTeams } from "./Confidence";
import { InvoiceFolder } from "./InvoiceFolder";
import { OpenInvoice, ReceiptSearch } from "./OpenInvoice";
import { Invitation } from "../contributor/Invitation";
import { Portfolio } from "../contributor/portfolio/Portfolio";
import {
  isPortfolioRoute,
  portfolioAddress,
  portfolioLink,
} from "../contributor/portfolio/routes";
import { TeamReview } from "../team/TeamReview";
import { Basket, Network } from "./Network";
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
        <a className="go" href="/#/app">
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

function Home() {
  const payout = usePayout();
  return (
    <>
      <section className="intro wrap">
        <div className="introText">
          <h1>
            Pay your team <br />
            in <em>portfolios.</em>
          </h1>
          <p>
            Pay contributors with Montra Composites. They can keep Compute
            shares, receive the four assets inside, or swap their shares for
            USDC after payment.
          </p>
          <a className="action" href="/#/create">
            <Plus />
            Create invoice
          </a>
          <a className="networkNote" href="/#/network">
            <Server />
            Local Elysium fork, test funds only
          </a>
        </div>
        <InvoiceFolder payout={payout} />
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
          Send your first <em>invoice</em>
        </h2>
        <a className="action" href="/#/create">
          <Plus />
          Create invoice
        </a>
      </section>
    </>
  );
}

const questions = [
  [
    "Can I convert my payment to USDC?",
    "Choose to keep Compute shares. After payment, open your wallet portfolio to review a separate USDC swap on the local conversion fork. Each approval and swap requires its own signature.",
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
    "Anyone with the invoice link and access to the same network can check the receipt. The local app checks the contract, payment event and transaction against the chain.",
  ],
  [
    "Can I send real funds here?",
    "Payfold currently runs on a local fork of Elysium. Your wallet signs transactions on chain 31337 using test balances. Both parties need access to the same fork.",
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
  "#/": "Pay your team in portfolios",
  "#/guide": "How it works",
  "#/open": "Open invoice",
  "#/for-teams": "For teams",
  "#/network": "Network",
  "#/faq": "Frequently asked questions",
};

function Page({ page }: { page: string }) {
  if (isPortfolioRoute(page))
    return <Portfolio initialAddress={portfolioAddress(page)} />;
  switch (page) {
    case "#/":
      return <Home />;
    case "#/guide":
      return <Guide />;
    case "#/for-teams":
      return <ForTeams page />;
    case "#/team":
      return <TeamReview />;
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
            on the current fork.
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
  const invitation = page.match(/^#\/invite\/([a-f0-9]{64})$/);
  const title = isPortfolioRoute(page)
    ? "Wallet portfolio"
    : invitation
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
        {invitation ? (
          <Invitation token={invitation[1]} />
        ) : (
          <Page page={page} />
        )}
      </main>
      <footer>
        <div className="wrap">
          <div>
            <Brand />
            <p>Local Elysium fork, test funds only</p>
          </div>
          <div>
            <a href="/#/create">Create invoice</a>

            <a href="/#/team">Team invoices</a>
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
