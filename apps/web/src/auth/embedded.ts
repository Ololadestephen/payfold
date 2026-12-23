import {
  getAddress,
  isAddress,
  isAddressEqual,
  isHash,
  numberToHex,
  zeroAddress,
  type Address,
  type EIP1193Provider,
  type Hex,
} from "viem";
import { MAINNET, capTransaction } from "../network/release";
import type { Account } from "../account";
import { LOCAL_CHAIN_ID, type Config } from "../network/local";

export const privyWalletName = "Privy embedded wallet";

export function isPrivyClient(type?: string) {
  return type === "privy" || type === "privy-v2";
}

export function receivingWallet(addresses: string[], saved: string | null) {
  if (addresses.length === 0 && !saved) return;
  if (addresses.length !== 1)
    throw Error(
      "We couldn’t identify a single receiving wallet. Sign in with your original account to recover it.",
    );
  const address = getAddress(addresses[0]);
  if (
    address === zeroAddress ||
    (saved && (!isAddress(saved) || !isAddressEqual(address, saved)))
  )
    throw Error(
      "This wallet differs from your saved address. Stop and check your sign-in method.",
    );
  return address;
}

type Transaction = {
  from: Address;
  to: Address;
  data: Hex;
  nonce?: Hex;
  gas?: Hex;
  gasPrice?: Hex;
  value?: Hex;
  chainId?: Hex;
};
type Session = {
  provider: EIP1193Provider;
  address: Address;
  config: Config;
  current: () => boolean;
  send: (tx: Transaction) => Promise<Hex>;
};

type ProviderInput = { method: string; params?: readonly unknown[] };
function reviewedTransaction(input: ProviderInput, address: Address) {
  const tx = input.params?.[0] as Transaction | undefined;
  if (
    !tx ||
    !tx.from ||
    !isAddressEqual(tx.from, address) ||
    !tx.to ||
    !isAddress(tx.to) ||
    (tx.chainId !== undefined && Number(tx.chainId) !== LOCAL_CHAIN_ID)
  )
    throw Error("Check the sending wallet and network.");
  return tx;
}

export async function embeddedAccount(session: Session): Promise<Account> {
  const { provider, address, config, current, send } = session;
  const checkSession = () => {
    if (!current())
      throw Object.assign(Error("Sign in again to reconnect your wallet."), {
        code: 4100,
      });
  };
  async function verify() {
    checkSession();
    const [[selected], chain, block] = await Promise.all([
      provider.request({ method: "eth_accounts" }),
      provider.request({ method: "eth_chainId" }),
      provider.request({
        method: "eth_getBlockByNumber",
        params: [numberToHex(BigInt(config.deploymentBlock)), false],
      }),
    ]);
    checkSession();
    if (
      !selected ||
      !isAddressEqual(selected, address) ||
      Number(chain) !== LOCAL_CHAIN_ID ||
      block?.hash !== config.deploymentBlockHash
    )
      throw Error(
        "We couldn’t verify this wallet on the current Payfold network. Reconnect and check your address.",
      );
  }
  await verify();
  // Keep all signing behind Privy's confirmation UI. Never forward a raw signing request.
  async function request(input: ProviderInput) {
    checkSession();
    if (input.method === "eth_sendTransaction") {
      const tx = reviewedTransaction(input, address);
      await verify();
      const bounded = MAINNET ? await capTransaction(tx) : tx;
      checkSession();
      const hash = await send(bounded);
      if (!isHash(hash))
        throw Error(
          "Check your wallet for the transaction before trying again.",
        );
      return hash;
    }
    if (
      !["eth_chainId", "eth_accounts", "eth_getBlockByNumber"].includes(
        input.method,
      )
    )
      throw Error("Unsupported wallet request.");
    return provider.request(input as Parameters<EIP1193Provider["request"]>[0]);
  }
  return {
    address,
    name: privyWalletName,
    local: false,
    provider: {
      request: request as EIP1193Provider["request"],
      on: provider.on.bind(provider),
      removeListener: provider.removeListener.bind(provider),
    },
  };
}
