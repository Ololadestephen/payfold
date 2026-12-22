import {
  PrivyProvider,
  usePrivy,
  useWallets,
  useSignMessage,
  getIdentityToken,
} from "@privy-io/react-auth";
import { getAddress, type Hex } from "viem";
import { useState } from "react";
import { Directory } from "./directory";

function Login({ scope }: { scope: Hex }) {
  const { ready, authenticated, login, logout, createWallet, user } =
    usePrivy();
  const { ready: loaded, wallets } = useWallets();
  const { signMessage } = useSignMessage();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!ready) return <p role="status">Checking your session…</p>;
  if (!authenticated)
    return (
      <button className="action" onClick={() => login()}>
        Sign in with email or Google
      </button>
    );
  const embedded = wallets.filter((w) =>
    ["privy", "privy-v2"].includes(w.walletClientType),
  );
  const linked = user?.linkedAccounts.filter(
    (a) =>
      a.type === "wallet" &&
      a.chainType === "ethereum" &&
      ["privy", "privy-v2"].includes(a.walletClientType ?? ""),
  );
  const address =
    embedded.length === 1 &&
    linked?.length === 1 &&
    linked[0].type === "wallet" &&
    getAddress(linked[0].address) === getAddress(embedded[0].address)
      ? getAddress(embedded[0].address)
      : undefined;
  return (
    <>
      {!loaded || !linked ? (
        <p role="status">Checking your wallet…</p>
      ) : address ? (
        <Directory
          key={user?.id + address}
          scope={scope}
          account={{
            address,
            team: {
              identityToken: getIdentityToken,
              signInvitation: async (message) =>
                (
                  await signMessage(
                    { message },
                    { address, uiOptions: { showWalletUIs: true } },
                  )
                ).signature,
            },
          }}
        />
      ) : !linked.length && !embedded.length ? (
        <>
          <p>
            You need a personal Ethereum wallet to confirm a receiving address.
            Privy will create one for this account.
          </p>
          <button
            className="action"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setFailed(false);
              try {
                await createWallet();
              } catch {
                setFailed(true);
              } finally {
                setBusy(false);
              }
            }}
          >
            Create embedded wallet
          </button>
          {failed && (
            <p role="alert">Check your Privy account before trying again.</p>
          )}
        </>
      ) : (
        <p role="alert">
          We couldn’t match a single wallet. Check your original sign-in method.
        </p>
      )}
      <button onClick={() => void logout()}>Sign out</button>
    </>
  );
}
export default function Session({
  appId,
  scope,
}: {
  appId: string;
  scope: Hex;
}) {
  return (
    <PrivyProvider
      appId={appId}
      config={{
        loginMethods: ["email", "google"],
        appearance: {
          accentColor: "#244BDE",
          walletChainType: "ethereum-only",
        },
        embeddedWallets: {
          ethereum: { createOnLogin: "off" },
          showWalletUIs: true,
        },
      }}
    >
      <Login scope={scope} />
    </PrivyProvider>
  );
}
