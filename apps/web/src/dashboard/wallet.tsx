import { SignInMethods } from "../auth/methods";
import { useState } from "react";
import type { LoginMethod } from "../auth/access";
import { Wallet, UserRound } from "lucide-react";
import {
  connectBrowser,
  browserWallets,
  localAccount,
  switchWalletNetwork,
  WalletNetworkMismatch,
  type Account,
  type BrowserWallet,
} from "../account";
import { Modal, short } from "../ui";
import type { Config } from "../network/protocol";
import { explain } from "../network/errors";
import { SANDBOX } from "../network/local";
export function WalletPicker({
  config,
  account,
  onChange,
  close,
  signIn,
  browserOnly = false,
}: {
  config: Config;
  account?: Account;
  onChange: (account?: Account) => void;
  close: () => void;
  signIn?: (method: LoginMethod) => void;
  browserOnly?: boolean;
}) {
  const [error, setError] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [wrongNetwork, setWrongNetwork] = useState<BrowserWallet>();
  const [choosingWallet, setChoosingWallet] = useState(browserOnly);
  const wallets = choosingWallet ? browserWallets() : [];
  const allowTestRoles =
    import.meta.env.MODE === "e2e" &&
    !choosingWallet &&
    !SANDBOX &&
    config.payer &&
    config.recipient;
  async function browser(wallet: BrowserWallet, switchNetwork = false) {
    setConnecting(true);
    setError("");
    setWrongNetwork(undefined);
    try {
      if (switchNetwork) await switchWalletNetwork(wallet);
      onChange(await connectBrowser(config, wallet));
    } catch (e) {
      if (switchNetwork || e instanceof WalletNetworkMismatch)
        setWrongNetwork(wallet);
      setError(explain(e));
    } finally {
      setConnecting(false);
    }
  }
  if (account) {
    return (
      <Modal title="Connected wallet" onClose={close}>
        <p>
          <strong>{account.name}</strong>
        </p>
        <p className="wallet-address">{account.address}</p>
        <button className="outline" onClick={() => onChange()}>
          Disconnect
        </button>
      </Modal>
    );
  }
  if (!choosingWallet)
    return (
      <Modal signIn key="methods" title="Sign in" onClose={close}>
        <button className="choice" onClick={() => setChoosingWallet(true)}>
          <Wallet aria-hidden /> Continue with wallet
        </button>
        {signIn && <SignInMethods signIn={signIn} disabled={false} />}
        {allowTestRoles &&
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
                  {config[role] && short(config[role])}
                  {" / "}
                  {config.lendingOracle
                    ? role === "payer"
                      ? "Supply USDC"
                      : "Borrow against Compute"
                    : role === "payer"
                      ? "Approve and pay"
                      : "Create and manage"}
                </small>
              </span>
            </button>
          ))}
      </Modal>
    );
  return (
    <Modal signIn key="wallet" title="Choose a wallet" onClose={close}>
      {wallets.map((wallet) => (
        <button
          className="choice"
          key={wallet.name}
          disabled={connecting}
          onClick={() => void browser(wallet)}
        >
          <Wallet />
          {connecting ? "Connecting…" : wallet.name}
        </button>
      ))}
      {wallets.length === 0 && (
        <p role="status">
          No wallet found. Open your wallet app or enable a browser extension.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {wrongNetwork && (
        <button
          className="outline"
          disabled={connecting}
          onClick={() => void browser(wrongNetwork, true)}
        >
          Switch network in {wrongNetwork.name}
        </button>
      )}
      {!browserOnly && (
        <button
          className="textLink"
          disabled={connecting}
          onClick={() => {
            setError("");
            setWrongNetwork(undefined);
            setChoosingWallet(false);
          }}
        >
          Back to sign in
        </button>
      )}
    </Modal>
  );
}
