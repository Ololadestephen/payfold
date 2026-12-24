import { MAINNET, capTransaction } from "./network/release";
import { core, usdc } from "./lending/market";
import { abi } from "./abi";
import {
  decodeFunctionData,
  erc20Abi,
  createWalletClient,
  http,
  getAddress,
  isAddress,
  isAddressEqual,
  numberToHex,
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
export type Account = {
  address: Address;
  name: string;
  team?: {
    identityToken: () => Promise<string | null>;
    signInvitation: (message: string) => Promise<string>;
  };
} & (
  | { local: true; provider: WalletRequests }
  | { local: false; provider: EIP1193Provider }
);

function localTarget(config: Config, to: Address, data: Hex) {
  if (!config.lendingOracle && isAddressEqual(to, usdc)) {
    const call = decodeFunctionData({ abi: erc20Abi, data });
    if (
      !(config.fixedTerm && call.functionName === "transfer") &&
      (call.functionName !== "approve" ||
        !isAddressEqual(call.args[0], config.address))
    )
      throw Error("Invalid local approval.");
  }
  const targets: Address[] = [config.address, compute, usdc];
  if (config.lendingOracle) targets.push(core);
  return targets.some((target) => isAddressEqual(target, to));
}

function allowedLocalValue(config: Config, to: Address, data: Hex, value?: Hex) {
  if (!value) return true;
  if (!isAddressEqual(to, config.address)) return false;
  try {
    const sent = BigInt(value);
    const decoded = decodeFunctionData({ abi, data });
    if (decoded.functionName === "sendCompute") return sent === decoded.args[2];
    if (decoded.functionName === "payWithGas") return sent === decoded.args[1];
    if (decoded.functionName === "payBatchWithGas") {
      return (
        sent === decoded.args[2].reduce((sum, item) => sum + item, 0n)
      );
    }
    return false;
  } catch {
    return false;
  }
}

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
      !localTarget(config, tx.to, tx.data) ||
      !allowedLocalValue(config, tx.to, tx.data, tx.value) ||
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
  if (MAINNET || SANDBOX || !address)
    throw Error("Test roles are disabled in this session.");
  // No signing keys. Anvil impersonates these two throwaway accounts on loopback.
  return {
    address,
    name: role === "payer" ? "Test payer" : "Test recipient",
    local: true,
    provider: localProvider(address, config),
  };
}

export type BrowserWallet = {
  name: "Browser wallet";
  provider: EIP1193Provider;
};

export function browserWallets(): BrowserWallet[] {
  const { ethereum } = window as Window & {
    ethereum?: EIP1193Provider;
  };
  return typeof ethereum?.request === "function"
    ? [{ name: "Browser wallet", provider: ethereum }]
    : [];
}

function browserSessionKey(config: Config) {
  return "payfold:browser-wallet:" + config.deploymentBlockHash;
}

function privySessionKey(config: Config) {
  return "payfold:privy-session:" + config.deploymentBlockHash;
}

export function savePrivySession(config: Config, address: Address) {
  try {
    sessionStorage.setItem(privySessionKey(config), address);
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function readPrivySession(config: Config): Address | undefined {
  try {
    const saved = sessionStorage.getItem(privySessionKey(config));
    return saved && isAddress(saved) ? getAddress(saved) : undefined;
  } catch {
    return undefined;
  }
}

export function clearPrivySession(config: Config) {
  try {
    sessionStorage.removeItem(privySessionKey(config));
  } catch {
    // Ignore storage restrictions.
  }
}

export function saveBrowserSession(config: Config, address: Address) {
  try {
    sessionStorage.setItem(browserSessionKey(config), address);
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function clearBrowserSession(config: Config) {
  try {
    sessionStorage.removeItem(browserSessionKey(config));
    const prefix = "payfold:wallet-team:" + config.deploymentBlockHash + ":";
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage restrictions.
  }
}

function wrapBrowserAccount(
  account: Address,
  name: BrowserWallet["name"],
  provider: EIP1193Provider,
): Account {
  return {
    address: getAddress(account),
    name,
    local: false,
    provider: MAINNET
      ? {
          on: provider.on.bind(provider),
          removeListener: provider.removeListener.bind(provider),
          request: (async (input: {
            method: string;
            params?: readonly unknown[];
          }) => {
            if (input.method !== "eth_sendTransaction")
              return provider.request(
                input as Parameters<EIP1193Provider["request"]>[0],
              );
            const tx = input.params?.[0] as
              | Parameters<typeof capTransaction>[0]
              | undefined;
            if (!tx?.to || !tx.data || !isAddressEqual(tx.from, account))
              throw Error("Check the sending wallet.");
            const bounded = await capTransaction({
              ...tx,
              to: tx.to,
              data: tx.data,
            });
            if (
              Number(await provider.request({ method: "eth_chainId" })) !==
              LOCAL_CHAIN_ID
            )
              throw Error("Select Elysium.");
            return provider.request({
              method: "eth_sendTransaction",
              params: [bounded],
            });
          }) as EIP1193Provider["request"],
        }
      : provider,
  };
}

export class WalletNetworkMismatch extends Error {
  constructor(name: BrowserWallet["name"], chain: number) {
    const reported =
      Number.isSafeInteger(chain) && chain > 0 ? chain : "unknown";
    super(
      `Wrong network. ${name} reported chain ID ${reported}. Select ${NETWORK_NAME}.`,
    );
  }
}

export function switchWalletNetwork({ provider }: BrowserWallet) {
  return provider.request({
    method: "wallet_switchEthereumChain",
    params: [{ chainId: numberToHex(LOCAL_CHAIN_ID) }],
  });
}

export async function connectBrowser(
  config: Config,
  wallet = browserWallets()[0],
): Promise<Account> {
  if (!wallet) throw Error("No browser wallet detected.");
  const { provider, name } = wallet;
  const [account] = await provider.request({ method: "eth_requestAccounts" });
  if (!account || !isAddress(account))
    throw Error(
      "No authorized wallet account. Check this site’s wallet permissions.",
    );
  const chain = Number(await provider.request({ method: "eth_chainId" }));
  if (chain !== LOCAL_CHAIN_ID) throw new WalletNetworkMismatch(name, chain);
  const block = await provider.request({
    method: "eth_getBlockByNumber",
    params: [`0x${BigInt(config.deploymentBlock).toString(16)}`, false],
  });
  if (block?.hash !== config.deploymentBlockHash)
    throw Error(
      `Wrong deployment. ${name} must use this Payfold session’s RPC.`,
    );
  return wrapBrowserAccount(account, name, provider);
}

export async function reconnectBrowser(
  config: Config,
  wallet = browserWallets()[0],
): Promise<Account | undefined> {
  let saved: string | null = null;
  try {
    saved = sessionStorage.getItem(browserSessionKey(config));
  } catch {
    return undefined;
  }
  if (!saved || !isAddress(saved) || !wallet) {
    if (saved) clearBrowserSession(config);
    return undefined;
  }
  const { provider, name } = wallet;
  try {
    const accounts = await provider.request({ method: "eth_accounts" });
    const account = Array.isArray(accounts) ? accounts[0] : undefined;
    if (!account || !isAddress(account) || !isAddressEqual(account, saved)) {
      clearBrowserSession(config);
      return undefined;
    }
    const chain = Number(await provider.request({ method: "eth_chainId" }));
    if (chain !== LOCAL_CHAIN_ID) {
      clearBrowserSession(config);
      return undefined;
    }
    const block = await provider.request({
      method: "eth_getBlockByNumber",
      params: [`0x${BigInt(config.deploymentBlock).toString(16)}`, false],
    });
    if (block?.hash !== config.deploymentBlockHash) {
      clearBrowserSession(config);
      return undefined;
    }
    return wrapBrowserAccount(account, name, provider);
  } catch {
    clearBrowserSession(config);
    return undefined;
  }
}
