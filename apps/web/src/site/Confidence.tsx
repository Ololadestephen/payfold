import { type ReactNode, useRef } from "react";
import { FileCheck2, ShieldCheck, Wallet } from "lucide-react";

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
    <section className="wrap split audience">
      <div>
        <h2>
          Paying in <em>Compute</em>
        </h2>
        <p>Each Compute share represents a basket of four assets on Elysium.</p>
      </div>
      <div>
        <h3>For senders</h3>
        <p>
          Enter an email or wallet address. Set the amount in shares or use a
          dollar estimate. You can include HYPE for network fees.
        </p>
        <h3>For recipients</h3>
        <p>
          Keep your shares, redeem the four assets or convert to USDC. You can
          also borrow USDC against Compute if a lender offers terms you accept.
        </p>
        <a className="textLink" href="/#/guide">
          Read the payment guide
        </a>
      </div>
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
