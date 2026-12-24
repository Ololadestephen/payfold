import { googleRedirectEvent } from "../payroll/sendDraft";
import {
  PrivyProvider,
  useLogin,
  getIdentityToken,
  useSignMessage,
  usePrivy,
  useSendTransaction,
  useWallets,
  type PrivyClientConfig,
  type User,
} from "@privy-io/react-auth";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { defineChain, isAddressEqual, type EIP1193Provider } from "viem";
import { clearPrivySession, readPrivySession } from "../account";
import {
  MAINNET,
  LOCAL_CHAIN_ID,
  LOCAL_RPC_URL,
  NETWORK_NAME,
} from "../network/local";
import { Modal, CopyValue } from "../ui";
import { type AccessProps, appId, LoadingAccess } from "./access";
import { embeddedAccount, isPrivyClient, receivingWallet } from "./embedded";

const chain = defineChain({
  id: LOCAL_CHAIN_ID,
  name: NETWORK_NAME,
  nativeCurrency: {
    name: MAINNET ? "HYPE" : "Test HYPE",
    symbol: "HYPE",
    decimals: 18,
  },
  rpcUrls: { default: { http: [LOCAL_RPC_URL] } },
  testnet: !MAINNET,
});
const options: PrivyClientConfig = {
  defaultChain: chain,
  supportedChains: [chain],
  loginMethods: ["email", "google"],
  appearance: {
    theme: "light",
    accentColor: "#244BDE",
    walletChainType: "ethereum-only",
  },
  embeddedWallets: { ethereum: { createOnLogin: "off" }, showWalletUIs: true },
};

function identity(user: User) {
  const key = "payfold:privy:" + appId + ":" + user.id;
  const linked = user.linkedAccounts.filter(
    (a) =>
      a.type === "wallet" &&
      a.chainType === "ethereum" &&
      isPrivyClient(a.walletClientType),
  );
  const addresses = linked.flatMap((a) =>
    a.type === "wallet" ? [a.address] : [],
  );
  try {
    const address = receivingWallet(addresses, localStorage.getItem(key));
    const wallet = linked[0];
    return {
      key,
      address,
      recovery: wallet?.type === "wallet" ? wallet.recoveryMethod : undefined,
    };
  } catch {
    return {
      problem:
        "We couldn’t confirm your original wallet. Check your sign-in method and browser storage before continuing.",
    };
  }
}

function Session({ config, intent, connected, finish, close }: AccessProps) {
  const { ready, authenticated, user, createWallet, logout } = usePrivy();
  const { signMessage } = useSignMessage();
  const { ready: walletsReady, wallets } = useWallets();
  const { sendTransaction } = useSendTransaction();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(false);
  const started = useRef(false);
  const restored = useRef(false);
  const { login } = useLogin({
    onError: (code) => {
      if (code === "exited_auth_flow") close();
      else
        setError("Sign-in didn’t finish. Check your connection and try again.");
    },
  });
  const binding = authenticated && user ? identity(user) : undefined;
  const address = binding?.address;
  const wallet =
    address &&
    wallets.find(
      (w) =>
        isPrivyClient(w.walletClientType) &&
        isAddressEqual(w.address as typeof address, address),
    );
  const unexpectedWallet =
    !address && wallets.some((w) => isPrivyClient(w.walletClientType));
  const sessionId =
    ready && authenticated && user && wallet && walletsReady
      ? user.id + ":" + address
      : undefined;
  const active = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    active.current = sessionId;
    return () => {
      active.current = undefined;
    };
  }, [sessionId]);

  useEffect(() => {
    if (
      connected &&
      ready &&
      (!authenticated ||
        (walletsReady &&
          (!sessionId ||
            !address ||
            !isAddressEqual(connected.address, address))))
    )
      finish();
  }, [
    ready,
    authenticated,
    walletsReady,
    sessionId,
    connected,
    address,
    finish,
  ]);
  useEffect(() => {
    if (
      !ready ||
      authenticated ||
      started.current ||
      !(intent === "email" || intent === "google")
    )
      return;
    started.current = true;
    if (intent === "google")
      window.dispatchEvent(new Event(googleRedirectEvent));
    login({ loginMethods: [intent] });
  }, [intent, ready, authenticated, login]);

  async function signOut() {
    active.current = undefined;
    setBusy(true);
    try {
      await logout();
      finish();
    } catch {
      setError(
        "Sign-out didn’t finish. Please retry before leaving this browser.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function create() {
    setBusy(true);
    setError("");
    try {
      await createWallet();
      setCreated(true);
    } catch {
      setError(
        "We couldn’t finish wallet setup. Reopen sign-in to check your wallet.",
      );
      setCreated(true);
    } finally {
      setBusy(false);
    }
  }
  const useWallet = useCallback(async () => {
    if (!address || !wallet || !sessionId || !binding?.key) return false;
    setBusy(true);
    setError("");
    const current = () => active.current === sessionId;
    try {
      await wallet.switchChain(LOCAL_CHAIN_ID);
      const provider = await wallet.getEthereumProvider();
      const account = await embeddedAccount({
        address,
        provider: provider as EIP1193Provider,
        config,
        current,
        send: async ({ gas, gasPrice, from, to, data, value, nonce }) => {
          const result = await sendTransaction(
            {
              from,
              to,
              data,
              value,
              nonce,
              gasLimit: gas,
              ...(gasPrice ? { gasPrice } : {}),
              chainId: LOCAL_CHAIN_ID,
            },
            { address, uiOptions: { showWalletUIs: true }, sponsor: false },
          );
          return result.hash;
        },
      });
      if (!current()) return false;
      receivingWallet([address], localStorage.getItem(binding.key));
      localStorage.setItem(binding.key, address);
      finish({
        ...account,
        team: {
          identityToken: async () => (current() ? getIdentityToken() : null),
          signInvitation: async (message) => {
            if (
              !current() ||
              !message.startsWith(
                [
                  "Payfold team invitation",
                  location.origin,
                  "Treasury: " + address,
                  "",
                ].join("\n"),
              )
            )
              throw Error("Invalid invitation");
            return (
              await signMessage(
                { message },
                { address, uiOptions: { showWalletUIs: true } },
              )
            ).signature;
          },
        },
      });
      return true;
    } catch {
      setError("Check your network and reconnect, or use a browser wallet.");
      return false;
    } finally {
      setBusy(false);
    }
  }, [
    address,
    binding?.key,
    config,
    finish,
    sendTransaction,
    sessionId,
    signMessage,
    wallet,
  ]);
  useEffect(() => {
    if (intent !== "restore" || connected || restored.current || !ready) return;
    if (!authenticated || !user) {
      restored.current = true;
      clearPrivySession(config);
      close();
      return;
    }
    if (!walletsReady) return;
    const saved = readPrivySession(config);
    if (
      !address ||
      !wallet ||
      !sessionId ||
      binding?.problem ||
      unexpectedWallet ||
      (saved && !isAddressEqual(saved, address))
    ) {
      restored.current = true;
      clearPrivySession(config);
      close();
      return;
    }
    restored.current = true;
    void useWallet().then((ok) => {
      if (!ok) {
        clearPrivySession(config);
        close();
      }
    });
  }, [
    address,
    authenticated,
    binding?.problem,
    close,
    config,
    connected,
    intent,
    ready,
    sessionId,
    unexpectedWallet,
    useWallet,
    user,
    wallet,
    walletsReady,
  ]);
  if (!intent || intent === "restore") return null;
  if (!ready) return <LoadingAccess close={close} />;
  if (!authenticated || !user) {
    if (!error && intent !== "return") return null;
    return (
      <Modal title="Sign in" onClose={close}>
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          <p role="status">Completing Google sign-in…</p>
        )}
        <button className="outline" onClick={close}>
          Back to Payfold
        </button>
      </Modal>
    );
  }
  if (busy) return <p role="status">Waiting for Privy…</p>;
  const problem =
    binding?.problem ||
    (unexpectedWallet &&
      "Your embedded wallet hasn’t synced with this account. Reconnect before continuing.");
  return (
    <Modal
      title={address ? "Your embedded wallet" : "Set up a wallet"}
      onClose={close}
    >
      {error && <p role="alert">{error}</p>}
      {problem ? (
        <p role="alert">{problem}</p>
      ) : address ? (
        <>
          <p>Receiving address on {NETWORK_NAME}</p>
          <CopyValue full value={address} label="receiving address" />
          <p>
            {binding.recovery === "privy"
              ? "Privy handles recovery."
              : binding.recovery === "user-passcode"
                ? "Recovery uses your wallet password."
                : "Check your recovery method in Privy."}{" "}
            Return with the same sign-in method.
          </p>
          <p>
            {MAINNET
              ? "You’ll need HYPE for gas."
              : "Test funds only. You’ll need test HYPE for gas."}{" "}
            Review each transaction before signing.
          </p>
          {!connected &&
            (wallet ? (
              <button className="primary" onClick={useWallet}>
                Use this wallet
              </button>
            ) : (
              <p role="status">
                Waiting for your original wallet. If it doesn’t load, sign out
                and reconnect.
              </p>
            ))}
        </>
      ) : (
        <>
          <p>
            Create a wallet to receive Compute. To recover it through Privy,
            return with the same sign-in method.
          </p>
          <p>
            {MAINNET
              ? "Use Elysium for transfers."
              : "Only use test funds on " + NETWORK_NAME + "."}{" "}
            Already have a wallet? Close this window and choose “Continue with
            wallet”.
          </p>
          {created ? (
            <p role="status">
              Waiting for your linked wallet. Reopen sign-in if it doesn’t
              appear.
            </p>
          ) : (
            <button
              className="primary"
              disabled={!walletsReady}
              onClick={create}
            >
              Create embedded wallet
            </button>
          )}
        </>
      )}
      <button className="outline" onClick={signOut}>
        Sign out
      </button>
    </Modal>
  );
}

export default function PrivyAccess(props: AccessProps) {
  return (
    <PrivyProvider appId={appId} config={options}>
      <Session {...props} />
    </PrivyProvider>
  );
}
