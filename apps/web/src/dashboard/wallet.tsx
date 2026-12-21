import { useState } from "react";
import { Wallet, UserRound } from "lucide-react";
import {
  connectBrowser,
  injected,
  localAccount,
  type Account,
} from "../account";
import { Modal, short } from "../ui";
import type { Config } from "../network/protocol";
import { explain } from "../network/errors";
export function WalletPicker({
  config,
  account,
  onChange,
  close,
  browserOnly = false,
}: {
  config: Config;
  account?: Account;
  onChange: (account?: Account) => void;
  close: () => void;
  browserOnly?: boolean;
}) {
  const [error, setError] = useState("");
  const [connecting, setConnecting] = useState(false);
  async function browser() {
    setConnecting(true);
    setError("");
    try {
      onChange(await connectBrowser(config));
    } catch (e) {
      setError(explain(e));
    } finally {
      setConnecting(false);
    }
  }
  if (account) {
    return (
      <Modal title="Connected wallet" onClose={close}>
        <p>
          <strong>{account.name}</strong> on local Anvil (31337)
        </p>
        <p className="wallet-address">{account.address}</p>
        <button className="outline" onClick={() => onChange()}>
          Disconnect
        </button>
      </Modal>
    );
  }
  return (
    <Modal title="Connect wallet" onClose={close}>
      <p>
        {browserOnly
          ? "Connect the disposable browser wallet funded on this local fork."
          : "Use a test account on this local Elysium fork. No real funds or wallet keys are needed."}
      </p>
      {!browserOnly &&
        (["payer", "recipient"] as const).map((role) => (
          <button
            disabled={connecting}
            className="choice"
            key={role}
            onClick={() => onChange(localAccount(config, role))}
          >
            {role === "payer" ? <Wallet /> : <UserRound />}
            <span>
              <b>Test {role}</b>
              <small>
                {short(config[role])}
                {" / "}
                {role === "payer" ? "Approve and pay" : "Create and manage"}
              </small>
            </span>
          </button>
        ))}
      {injected() && (
        <button className="choice" disabled={connecting} onClick={browser}>
          <Wallet />
          {connecting ? "Connecting…" : "Browser wallet on Anvil 31337"}
        </button>
      )}
      {browserOnly && !injected() && (
        <p role="status">No browser wallet detected.</p>
      )}
      {error && <p role="alert">{error}</p>}
    </Modal>
  );
}
