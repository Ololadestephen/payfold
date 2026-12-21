import {
  createWalletClient,
  http,
  getAddress,
  isAddress,
  isAddressEqual,
  type Hex,
  type EIP1193Provider,
  type Address,
} from "viem";
import { client, compute, type Config } from "./network/protocol";
import {
  LOCAL_CHAIN_ID,
  LOCAL_RPC_URL,
  NETWORK_NAME,
  SANDBOX,
} from "./network/local";

export type WalletRequests = Pick<EIP1193Provider, "request">;
export type Account = { address: Address; name: string } & (
  | { local: true; provider: WalletRequests }
  | { local: false; provider: EIP1193Provider }
);

function localProvider(address: Address, config: Config): WalletRequests {
  const local = createWalletClient({
    transport: http(LOCAL_RPC_URL, {
      retryCount: 0,
      fetchOptions: { redirect: "error" },
    }),
  });
  type Request =
    | { method: "eth_accounts" | "eth_chainId" }
    | { method: "eth_getBlockByNumber"; params: [Hex, false] }
    | {
        method: "eth_sendTransaction";
        params: [{ from: Address; to: Address; data: Hex; value?: Hex }];
      };
  const request = async (input: Request) => {
    const { method } = input;
    if (method === "eth_accounts") return [address];
    if (method === "eth_chainId") return client.request({ method });
    if (method === "eth_getBlockByNumber") return client.request(input);
    if (method !== "eth_sendTransaction")
      throw Error("Unsupported local request.");
    const [tx] = input.params;
    if (
      !tx.from ||
      !isAddressEqual(tx.from, address) ||
      !tx.to ||
      ![config.address, compute].some((a) => isAddressEqual(a, tx.to)) ||
      tx.value ||
      !/^anvil\//i.test(
        await client.request({ method: "web3_clientVersion" }),
      ) ||
      (await client.getChainId()) !== LOCAL_CHAIN_ID
    )
      throw Error("Invalid local transaction.");
    return local.request(input, { retryCount: 0 });
  };
  return { request: request as WalletRequests["request"] };
}

export function localAccount(
  config: Config,
  role: "payer" | "recipient",
): Account {
  const address = config[role];
  if (SANDBOX || !address)
    throw Error("Test roles are disabled in this session.");
  // No signing keys. Anvil impersonates these two throwaway accounts on loopback.
  return {
    address,
    name: role === "payer" ? "Test payer" : "Test recipient",
    local: true,
    provider: localProvider(address, config),
  };
}

export function injected() {
  return (window as Window & { ethereum?: EIP1193Provider }).ethereum;
}

export async function connectBrowser(config: Config): Promise<Account> {
  const provider = injected();
  if (!provider) throw Error("No browser wallet detected.");
  const [account] = await provider.request({ method: "eth_requestAccounts" });
  if (!account || !isAddress(account))
    throw Error(
      "No authorized wallet account. Check this site’s wallet permissions.",
    );
  const chain = await provider.request({ method: "eth_chainId" });
  if (Number(chain) !== LOCAL_CHAIN_ID)
    throw Error(`Wrong network. Select ${NETWORK_NAME} in your wallet.`);
  const block = await provider.request({
    method: "eth_getBlockByNumber",
    params: [`0x${BigInt(config.deploymentBlock).toString(16)}`, false],
  });
  if (block?.hash !== config.deploymentBlockHash)
    throw Error("Wrong deployment. Select this local Anvil session.");
  return {
    address: getAddress(account),
    name: "Browser wallet",
    local: false,
    provider,
  };
}
