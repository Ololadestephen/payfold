import { type ReactNode, useRef } from "react";
import {
  FileCheck2,
  ShieldCheck,
  Wallet,
  Mail,
  Send,
  Layers,
} from "lucide-react";

// Adapted from React Bits SpotlightCard. A solid edge follows the pointer.
// See /react-bits-license.txt.
function Spotlight({ children }: { children: ReactNode }) {
  const edge = useRef<HTMLSpanElement>(null);
  return (
    <div
      className="spotlight"
      onPointerMove={(event) => {
        const el = event.currentTarget;
        const x = event.clientX - el.getBoundingClientRect().left;
        if (edge.current)
          edge.current.style.transform =
            "translateX(" +
            Math.min(el.clientWidth - 72, Math.max(0, x - 36)) +
            "px)";
      }}
    >
      <span ref={edge} aria-hidden="true" />
      {children}
    </div>
  );
}

export function Confidence() {
  return (
    <section className="wrap confidence">
      <h2>
        Know exactly what you’re <em>signing</em>
      </h2>
      <div>
        <Spotlight>
          <Wallet />
          <h3>Exact approval</h3>
          <p>
            Approve only the shares needed. Payfold checks the invoice and
            simulates payment before you sign.
          </p>
        </Spotlight>
        <Spotlight>
          <ShieldCheck />
          <h3>All assets or none</h3>
          <p>
            For asset invoices, check each token minimum. If one falls short,
            the entire payment reverts.
          </p>
        </Spotlight>
        <Spotlight>
          <FileCheck2 />
          <h3>One payment per invoice</h3>
          <p>
            Once an invoice settles, it can’t be paid again. Anyone with the
            link on the same network can verify the receipt without a wallet.
          </p>
        </Spotlight>
      </div>
    </section>
  );
}

export function Audience() {
  return (
    <section className="wrap audience">
      <h2>
        How it <em>works</em>
      </h2>
      <ol>
        <li>
          <Mail aria-hidden="true" />
          <h3>Choose a recipient</h3>
          <p>
            Enter an email or Elysium wallet. For payroll, invite teammates or
            pay several invoices together.
          </p>
        </li>
        <li>
          <Send aria-hidden="true" />
          <h3>Send Compute</h3>
          <p>
            Enter shares or a dollar amount. Include HYPE for gas if needed,
            check the details and sign.
          </p>
        </li>
        <li>
          <Layers aria-hidden="true" />
          <h3>Choose what to keep</h3>
          <p>
            Recipients can hold Compute, redeem its four assets or convert to
            USDC and send it to another wallet.
          </p>
        </li>
      </ol>
      <h3>Borrow or lend USDC</h3>
      <p>
        <a className="textLink" href="/#/borrow">
          Borrow USDC
        </a>{" "}
        by locking Compute as collateral. Repay on time to get it back, or you
        could lose up to 80% of it.
      </p>
      <p>
        <a className="textLink" href="/#/earn">
          Lend USDC
        </a>{" "}
        on your own terms. You earn interest only if the borrower repays. If
        they default, the Compute you receive may be worth less than you lent.
      </p>
      <a className="textLink" href="/#/guide">
        Read the full guide
      </a>
    </section>
  );
}

export function ForTeams({ page = false }: { page?: boolean }) {
  const Subheading = page ? "h2" : "h3";
  const Heading = page ? "h1" : "h2";
  return (
    <section className={"teams " + (page ? "reading" : "wrap split")}>
      <div>
        <Heading>
          One payroll, <em>individual choices</em>
        </Heading>
        <p>
          Pay someone directly by email or wallet, or collect invoices so each
          person can choose shares or the underlying assets.
        </p>
      </div>
      <div>
        {page && (
          <>
            <Subheading>Invite a teammate</Subheading>
            <p>
              Sign in with email or Google and open Team. Invite a contributor
              to confirm their receiving wallet. Accepting an invitation doesn’t
              send funds.
            </p>
          </>
        )}
        <Subheading>Pay invoices together</Subheading>
        <p>
          Review 2 to 12 invoices, check the total and add optional HYPE for
          each recipient. If one payment fails, the whole batch reverts.
        </p>
        <Subheading>Keep a payment record</Subheading>
        <p>
          Export verified invoices as a CSV with the shares spent, assets
          delivered and transaction references.
        </p>
        <a className="textLink" href="/#/team">
          Review team invoices
        </a>
      </div>
    </section>
  );
}
