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
            If the payer needs to approve Compute, Payfold requests the invoice
            amount. It checks the terms again and simulates payment before the
            next signature.
          </p>
        </Spotlight>
        <Spotlight>
          <ShieldCheck />
          <h3>All assets or none</h3>
          <p>
            Review each token minimum before signing. If any amount falls short,
            the entire payment reverts. Payfold holds no funds between
            transactions.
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

export function ForTeams({ page = false }: { page?: boolean }) {
  const Heading = page ? "h1" : "h2";
  return (
    <section className={"teams " + (page ? "reading" : "wrap split")}>
      <div>
        <Heading>
          One payroll, <em>individual choices</em>
        </Heading>
        <p>
          Each contributor sets their own delivery terms. Your team funds every
          invoice with the same Compute shares.
        </p>
      </div>
      <div>
        <h3>Plan the next pay run</h3>
        <p>
          Collect up to 12 invoice links, check your treasury balance and spot
          requests that need attention. Review and sign each payment separately.
        </p>
        <h3>Reconcile the last one</h3>
        <p>
          Export verified payments as a CSV with the exact shares spent, assets
          delivered and transaction references.
        </p>
        <a className="textLink" href="/#/team">
          Review team invoices
        </a>
      </div>
    </section>
  );
}
