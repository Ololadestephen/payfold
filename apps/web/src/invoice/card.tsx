import { MAINNET } from "../network/release";
import { PaymentSteps } from "./Stepper";
import { portfolioLink } from "../contributor/portfolio/routes";
import { InvoiceValue } from "../MarketPrice";
import { BadgeCheck, Clock3, Info, ShieldCheck } from "lucide-react";
import { zeroAddress } from "viem";
import { invoiceLink } from "../links";
import { display } from "../amounts";
import { CopyValue, date, Delivery, Details } from "../ui";
import { InvoiceControls, type InvoiceProps } from "./controls";

const names = ["Open", "Paid", "Canceled", "Replaced", "Expired"];

export function InvoiceCard(props: InvoiceProps) {
  const { config, data } = props;
  const { invoice, receipt, failure } = data;
  const { terms, status } = invoice;
  const paid = !!receipt;
  const label = status === 1 && !paid ? "Unverified" : names[status];
  return (
    <article className="sheet">
      <InvoiceHeading {...props} label={label} />
      <div className="tear" />
      <div className="body">
        <PaymentSteps data={data} address={props.account?.address} />
        <InvoiceDelivery data={data} />
        {failure && (
          <div className="notice" role="alert">
            {failure}
          </div>
        )}
        {paid ? (
          <div className="proof">
            <strong>
              <BadgeCheck size={18} /> Settlement verified
            </strong>
            <p>
              {MAINNET
                ? "Finalized at block"
                : "One local confirmation at block"}{" "}
              {invoice.settlementBlock.toLocaleString("en-US")}
            </p>
            <CopyValue value={receipt.hash} label="transaction hash" full />
            <a
              className="portfolioReceiptLink"
              href={portfolioLink(invoice.recipient)}
            >
              View recipient portfolio
            </a>
          </div>
        ) : (
          status === 0 &&
          terms.mode === 1 && (
            <div className="hint inline">
              <Info size={16} />
              Estimates can change. Minimums protect token quantities only. The
              market value can fall.
            </div>
          )
        )}
        <InvoiceControls {...props} label={label} />
        {status === 0 && !props.account && (
          <p className="secure">
            <ShieldCheck size={15} />
            You’ll review the payment before signing.
          </p>
        )}
        <InvoiceDetails config={config} data={data} />
      </div>
    </article>
  );
}

function InvoiceDelivery({ data }: Pick<InvoiceProps, "data">) {
  const { invoice, receipt, estimates, block } = data;
  const { terms } = invoice;
  if (terms.mode === 0)
    return (
      <div className="row">
        <h2>{receipt ? "Recipient received" : "Shares requested"}</h2>
        <strong>{display(receipt?.amounts[0] ?? terms.shares)} Compute</strong>
      </div>
    );
  return receipt ? (
    <Delivery
      kind="settlement"
      floors={terms.minimumOut}
      values={receipt.amounts}
      block={invoice.settlementBlock}
    />
  ) : (
    <Delivery
      kind="estimate"
      floors={terms.minimumOut}
      values={estimates}
      block={block}
    />
  );
}

function InvoiceDetails({
  config,
  data,
}: Pick<InvoiceProps, "config" | "data">) {
  const { invoice, receipt } = data;
  const { recipient, terms } = invoice;
  const paid = !!receipt;
  return (
    <Details config={config}>
      <span>Recipient</span>
      <CopyValue value={recipient} full label="recipient address" />
      <span>{paid ? "Paid by" : "Assigned payer"}</span>
      {paid || terms.expectedPayer !== zeroAddress ? (
        <CopyValue
          value={paid ? invoice.paidBy : terms.expectedPayer}
          full
          label="payer"
        />
      ) : (
        <strong>Any wallet except the recipient</strong>
      )}
      <span>Delivery</span>
      <strong>{terms.mode ? "Underlying assets" : "Compute shares"}</strong>
      {invoice.predecessor > 0n && (
        <a href={invoiceLink(config, invoice.predecessor)}>
          Replaces invoice #{invoice.predecessor.toString()}
        </a>
      )}
    </Details>
  );
}

function InvoiceHeading({
  config,
  id,
  data,
  label,
}: Pick<InvoiceProps, "config" | "id" | "data"> & { label: string }) {
  const { invoice, receipt } = data;
  const { recipient, terms, status } = invoice;
  const paid = !!receipt;
  const link = new URL(invoiceLink(config, id), location.href).href;
  return (
    <div className="hero">
      <div className="row">
        <div className="inline">
          <h1>
            {paid ? "Receipt" : "Invoice"} #{String(id).padStart(4, "0")}
          </h1>
          <span
            className={
              "badge state" + (label === "Unverified" ? "Unknown" : status)
            }
          >
            {paid ? <BadgeCheck size={15} /> : <i />}
            {label}
          </span>
        </div>
        <CopyValue label="invoice link" link value={link} />
      </div>
      <div className="amount">
        <InvoiceValue
          shares={terms.shares}
          label={
            paid ? "Shares spent" : status === 0 ? "You pay" : "Invoice amount"
          }
        />
        <img
          alt=""
          width="210"
          height="136"
          className="foldArt"
          src="/fold-art.svg"
        />
      </div>
      <div className="meta">
        <div className="inline">
          <span>To</span>

          <CopyValue value={recipient} label="recipient" />
        </div>
        <div className="inline">
          <Clock3 size={15} />
          {paid
            ? "Settled at block " +
              invoice.settlementBlock.toLocaleString("en-US")
            : (status === 4 ? "Expired " : "Expires ") + date(terms.expiresAt)}
        </div>
      </div>
    </div>
  );
}
