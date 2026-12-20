import { useState } from "react";
import {
  ArrowRight,
  Wallet,
  Clock3,
  BadgeCheck,
  RefreshCw,
  Info,
  ShieldCheck,
} from "lucide-react";
import { isAddressEqual, zeroAddress } from "viem";
import { invoiceLink } from "./links";
import { display } from "./amounts";
import { CopyValue, date, Delivery, Details, FoldArt, Modal } from "./ui";
import type { Account } from "./account";
import type { Config } from "./protocol";
import type { Snapshot } from "./useInvoice";
import type { Session } from "./session";
import { simulate } from "./transactions";
import { explain } from "./useInvoice";

type Props = {
  config: Config;
  id: bigint;
  data: Snapshot;
  account?: Account;
  connect: () => void;
  session: Session;
};
const names = ["Open", "Paid", "Canceled", "Replaced", "Expired"];
const titles = {
  approve: "Approve shares",
  pay: "Pay invoice",
  cancel: "Cancel invoice",
};

function Controls({ config, id, data, account, connect, session }: Props) {
  const { invoice, action, wallet, gas } = data;
  const [confirm, setConfirm] = useState<"cancel" | "approve" | "pay">();
  const [cancelGas, setCancelGas] = useState<bigint>();
  const { terms, recipient, status, successor } = invoice;
  const owner = account && isAddressEqual(account.address, recipient);
  const quantity = display(terms.shares) + " Compute";
  const valid = confirm === "cancel" ? owner : confirm === action;
  const approved = wallet && wallet.allowance > 0n;
  async function cancel() {
    if (!account) return;
    try {
      setCancelGas(
        await simulate(config, account.address, { kind: "cancel", id }),
      );
      setConfirm("cancel");
    } catch (error) {
      session.setMessage(explain(error));
    }
  }
  if (status === 1)
    return (
      <button className="outline wide" onClick={session.refresh}>
        <RefreshCw />
        Verify settlement
      </button>
    );
  return (
    <>
      {approved && (
        <p className="hint">
          Current allowance · {display(wallet.allowance)} Compute.{" "}
          {status !== 0 || data.failure
            ? "Approval can remain after cancellation or failure. Manage it in your wallet."
            : ""}
        </p>
      )}
      {status === 3 ? (
        <div className="stack">
          <strong>This invoice was replaced</strong>
          <a className="primary" href={invoiceLink(config, successor)}>
            Review new invoice <ArrowRight />
          </a>
        </div>
      ) : status !== 0 ? (
        <p>This invoice is {names[status].toLowerCase()} and cannot be paid.</p>
      ) : owner ? (
        <div className="stack">
          <a className="primary" href={invoiceLink(config, id) + "/replace"}>
            Replace invoice
            <ArrowRight />
          </a>
          <button
            className="quiet danger"
            disabled={session.blocked}
            onClick={cancel}
          >
            Cancel invoice
          </button>
        </div>
      ) : !account ? (
        <button className="primary" onClick={connect}>
          <Wallet />
          Connect wallet
        </button>
      ) : action ? (
        <>
          <p className="row">
            <strong>
              {action === "approve" ? "Approval required" : "Ready to submit"}
            </strong>
            <span>Est. gas {gas?.toLocaleString("en-US")}</span>
          </p>
          <button
            className="primary"
            disabled={session.blocked}
            onClick={() => setConfirm(action)}
          >
            {titles[action]}
            <ArrowRight />
          </button>
        </>
      ) : (
        <button className="outline wide" onClick={session.refresh}>
          <RefreshCw />
          Recheck invoice
        </button>
      )}
      {confirm && account && valid && status === 0 && (
        <Modal title={titles[confirm]} onClose={() => setConfirm(undefined)}>
          <p>
            {confirm === "approve"
              ? `Allow Payfold to spend exactly ${quantity}. Approval is separate from payment and can remain after a failed payment.`
              : confirm === "pay"
                ? `Spend ${quantity} on invoice #${id}. Payment can still revert if conditions change.`
                : `Retire invoice #${id}? This cannot be undone.`}
          </p>
          <div className="detailList">
            <span>{confirm === "approve" ? "Spender" : "Recipient"}</span>
            <CopyValue
              full
              label="destination"
              value={confirm === "approve" ? config.address : recipient}
            />
            <span>Signing account · {account.name}</span>
            <CopyValue full label="account" value={account.address} />
          </div>
          <p className="hint">
            Local fork · Estimated gas{" "}
            {(confirm === "cancel" ? cancelGas : gas)?.toLocaleString("en-US")}
          </p>
          <button
            className="primary"
            disabled={session.blocked}
            onClick={() => {
              setConfirm(undefined);
              void session.send(account, { kind: confirm, id });
            }}
          >
            Confirm{" "}
            {confirm === "approve"
              ? "approval"
              : confirm === "pay"
                ? "payment"
                : "cancellation"}
          </button>
        </Modal>
      )}
    </>
  );
}

export function InvoiceCard(props: Props) {
  const { config, id, data } = props;
  const { invoice, receipt, estimates, failure, block } = data;
  const { recipient, terms, status } = invoice;
  const paid = !!receipt;
  const label = status === 1 && !paid ? "Unverified" : names[status];
  const link = new URL(invoiceLink(config, id), location.href).href;
  return (
    <article className="sheet">
      <div className="hero">
        <div className="row">
          <div className="inline">
            <h1>
              {paid ? "Receipt" : "Invoice"} #{String(id).padStart(4, "0")}
            </h1>
            <span className={"badge state" + status}>
              {paid ? <BadgeCheck size={15} /> : <i />}
              {label}
            </span>
          </div>
          <CopyValue label="invoice link" link value={link} />
        </div>
        <div className="amount">
          <div>
            <span>
              {paid
                ? "Shares spent"
                : status === 0
                  ? "You pay"
                  : "Invoice amount"}
            </span>
            <div className="price">
              {display(terms.shares)} <span>Compute</span>
            </div>
          </div>
          <FoldArt />
        </div>
        <div className="meta">
          <div className="inline">
            <span>To</span>
            <i className="ident" />
            <CopyValue value={recipient} label="recipient" />
          </div>
          <div className="inline">
            <Clock3 size={15} />
            {paid
              ? "Settled at block " +
                invoice.settlementBlock.toLocaleString("en-US")
              : (status === 4 ? "Expired " : "Expires ") +
                date(terms.expiresAt)}
          </div>
        </div>
      </div>
      <div className="tear" />
      <div className="body">
        {terms.mode === 1 ? (
          <Delivery
            floors={terms.minimumOut}
            values={receipt?.amounts ?? estimates}
            paid={paid}
            block={paid ? invoice.settlementBlock : block}
          />
        ) : (
          <div className="row">
            <h2>{paid ? "Recipient received" : "Recipient receives"}</h2>
            <strong>
              {display(receipt?.amounts[0] ?? terms.shares)} Compute
            </strong>
          </div>
        )}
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
              One local confirmation ·{" "}
              {invoice.settlementBlock.toLocaleString("en-US")}
            </p>
            <CopyValue value={receipt.hash} label="transaction hash" full />
          </div>
        ) : (
          status === 0 &&
          terms.mode === 1 && (
            <div className="hint inline">
              <Info size={16} />
              Estimates can change. Minimums protect token quantities, not
              market value.
            </div>
          )
        )}
        <Controls {...props} />
        {status === 0 && !props.account && (
          <p className="secure">
            <ShieldCheck size={15} />
            You’ll review the payment before signing.
          </p>
        )}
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
      </div>
    </article>
  );
}
