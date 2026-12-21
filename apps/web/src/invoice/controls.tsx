import { UsdEstimate } from "../MarketPrice";
import { useState } from "react";
import { ArrowRight, Wallet, RefreshCw } from "lucide-react";
import { isAddressEqual } from "viem";
import { invoiceLink } from "../links";
import { display } from "../amounts";
import { CopyValue, Modal } from "../ui";
import type { Account } from "../account";
import type { Config } from "../network/protocol";
import type { Snapshot } from "./read";
import type { Session } from "../settlement/session";
import { simulate } from "../settlement/transactions";
import { explain } from "../errors";

export type InvoiceProps = {
  config: Config;
  id: bigint;
  data: Snapshot;
  account?: Account;
  connect: () => void;
  session: Pick<Session, "blocked" | "send" | "refresh" | "setMessage">;
};
const titles = {
  approve: "Approve shares",
  pay: "Pay invoice",
  cancel: "Cancel invoice",
};

export function InvoiceControls({
  config,
  id,
  data,
  account,
  connect,
  session,
  label,
}: InvoiceProps & { label: string }) {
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
        <p>This invoice is {label.toLowerCase()} and cannot be paid.</p>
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
          {confirm !== "cancel" && <UsdEstimate shares={terms.shares} />}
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
