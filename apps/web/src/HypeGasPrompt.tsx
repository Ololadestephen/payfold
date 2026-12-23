import { useState } from "react";
import type { Address } from "viem";
import { display } from "./amounts";
import type { GasStatus } from "./network/gas";
import { LOCAL_CHAIN_ID, MAINNET, NETWORK_NAME } from "./network/local";
import { CopyValue, Modal } from "./ui";

type Props = {
  address: Address;
  verifiedFunds: boolean;
  status: GasStatus;
  onRefresh?: () => void;
  refreshing?: boolean;
};

export function HypeGasPrompt({
  address,
  verifiedFunds,
  status,
  onRefresh,
  refreshing = false,
}: Props) {
  const [dismissedFor, setDismissedFor] = useState<Address>();
  const [instructionsFor, setInstructionsFor] = useState<Address>();
  const showInstructions =
    instructionsFor?.toLowerCase() === address.toLowerCase();

  if (status.kind === "ok") return null;

  const networkLabel = MAINNET
    ? "Elysium mainnet (Chain ID 99901)"
    : `${NETWORK_NAME} (Chain ID ${LOCAL_CHAIN_ID})`;

  if (status.kind === "unavailable") {
    return (
      <section className="notice" aria-label="HYPE gas balance unavailable">
        <strong>HYPE balance unavailable</strong>
        <p>
          We couldn’t verify this wallet’s HYPE balance right now. You can keep
          viewing balances, or refresh before signing a transaction.
        </p>
        {onRefresh && (
          <button
            type="button"
            className="outline"
            disabled={refreshing}
            onClick={onRefresh}
          >
            {refreshing ? "Checking HYPE…" : "Check HYPE balance"}
          </button>
        )}
      </section>
    );
  }

  if (dismissedFor?.toLowerCase() === address.toLowerCase()) return null;

  const isZero = status.kind === "zero";

  return (
    <>
      <section className="notice" aria-label="HYPE gas guidance">
        <strong>
          {isZero
            ? "You need a little HYPE"
            : "Not enough HYPE for estimated fees"}
        </strong>
        {isZero ? (
          <p>
            {verifiedFunds ? "Your Compute is in your wallet. " : ""}Add HYPE on
            Elysium to cover network fees when you send, convert, redeem or
            borrow.
          </p>
        ) : (
          <p>
            {verifiedFunds ? "Your Compute is in your wallet. " : ""}This wallet
            has {display(status.balance)} HYPE, which is below the estimated{" "}
            {display(status.required)} HYPE needed for this transaction. Network
            fees can change.
          </p>
        )}
        <div className="sendLinks">
          <button
            type="button"
            className="primary"
            onClick={() => setInstructionsFor(address)}
          >
            Add HYPE
          </button>
          <button
            type="button"
            className="textLink"
            onClick={() => setDismissedFor(address)}
          >
            Maybe later
          </button>
        </div>
      </section>

      {showInstructions && (
        <Modal
          title="Add HYPE"
          onClose={() => setInstructionsFor(undefined)}
        >
          <dl className="connection">
            <dt>Network</dt>
            <dd>{networkLabel}</dd>
            <dt>Token</dt>
            <dd>Native HYPE</dd>
            <dt>Receiving wallet</dt>
            <dd>
              <CopyValue full label="receiving wallet address" value={address} />
            </dd>
          </dl>
          <p>
            Send native HYPE on {MAINNET ? "Elysium" : NETWORK_NAME} to your
            wallet address above to cover network fees. Fee requirements vary
            with network activity.
          </p>
          <p className="hint">
            Payfold never buys, bridges or submits transactions automatically.
            Once your HYPE arrives, check your balance below and review your
            action again.
          </p>
          <div className="sendLinks">
            {onRefresh && (
              <button
                type="button"
                className="primary"
                disabled={refreshing}
                onClick={() => {
                  onRefresh();
                  setInstructionsFor(undefined);
                }}
              >
                {refreshing ? "Checking HYPE…" : "Check HYPE balance"}
              </button>
            )}
            <button
              type="button"
              className="outline"
              onClick={() => setInstructionsFor(undefined)}
            >
              Done
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
