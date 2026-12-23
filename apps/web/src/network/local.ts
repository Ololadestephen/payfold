import {
  createPublicClient,
  getAddress,
  http,
  isAddress,
  isHash,
  keccak256,
  maxUint256,
  zeroAddress,
  zeroHash,
  defineChain,
  type Address,
  type Hex,
} from "viem";
import { foundry } from "viem/chains";
import { settlementHash } from "./settlement";
import development from "./development.json";

export type Config = {
  address: Address;
  codeHash: Hex;
  recipient?: Address;
  payer?: Address;
  computePurchases?: boolean;
  lendingOracle?: Address;
  fixedTerm?: true;
  invoiceId: string;
  deploymentBlockHash: Hex;
  deploymentBlock: string;
};
export const SANDBOX = import.meta.env.MODE === "sandbox";
const { sandbox } = development;
const sandboxBase = sandbox.gatewayOrigin;
export const LOCAL_CHAIN_ID = SANDBOX ? sandbox.chainId : foundry.id;
export const LOCAL_RPC_URL = SANDBOX
  ? `${sandboxBase}/rpc`
  : development.localRpc;
export const NETWORK_NAME = SANDBOX
  ? `Payfold sandbox (${LOCAL_CHAIN_ID})`
  : "local Anvil (31337)";
const chain = SANDBOX
  ? defineChain({
      id: sandbox.chainId,
      name: "Payfold sandbox",
      nativeCurrency: { name: "Test HYPE", symbol: "HYPE", decimals: 18 },
      rpcUrls: { default: { http: [LOCAL_RPC_URL] } },
    })
  : foundry;

export const client = createPublicClient({
  chain,
  cacheTime: 0,
  transport: http(LOCAL_RPC_URL, {
    batch: SANDBOX ? { batchSize: 16 } : true,
    retryCount: 0,
    fetchOptions: { redirect: "error" },
  }),
});

export function requireCheck(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) throw new Error(message);
}

function positiveId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[1-9]\d{0,77}$/.test(value) &&
    BigInt(value) <= maxUint256
  );
}

function localAddress(value: unknown): Address {
  requireCheck(
    typeof value === "string" && isAddress(value) && value !== zeroAddress,
    "Invalid local address.",
  );
  return getAddress(value);
}

export async function loadConfig(): Promise<Config> {
  const response = await fetch(
    SANDBOX ? `${sandboxBase}/sandbox.json` : "/local.json",
    { cache: "no-store" },
  );
  requireCheck(
    response.ok &&
      response.headers.get("content-type")?.includes("application/json"),
    "Local fork configuration unavailable.",
  );
  const data: Record<string, unknown> = await response.json();
  return parseConfig(data);
}

function parseConfig(data: Record<string, unknown>): Config {
  // Accept the previous generated session format until the next local restart.
  const deploymentBlockHash = data?.deploymentBlockHash ?? data?.genesisHash;
  requireCheck(
    data &&
      data.codeHash === settlementHash &&
      typeof deploymentBlockHash === "string" &&
      isHash(deploymentBlockHash) &&
      deploymentBlockHash !== zeroHash,
    "Unrecognized local deployment.",
  );
  requireCheck(
    positiveId(data.invoiceId) && positiveId(data.deploymentBlock),
    "Invalid fork identifiers.",
  );
  const address = localAddress(data.address);
  const config: Config = {
    address,
    codeHash: data.codeHash,
    invoiceId: data.invoiceId,
    deploymentBlockHash,
    deploymentBlock: data.deploymentBlock,
  };
  if (SANDBOX)
    return { ...config, computePurchases: data.computePurchases === true };
  const recipient = localAddress(data.recipient);
  const payer = localAddress(data.payer);
  requireCheck(
    new Set([address, recipient, payer]).size === 3,
    "Invalid local accounts.",
  );
  return {
    ...config,
    recipient,
    payer,
    computePurchases: true,
    ...(data.fixedTerm === true && !data.lendingOracle
      ? { fixedTerm: true as const }
      : {}),
    ...(data.lendingOracle
      ? { lendingOracle: localAddress(data.lendingOracle) }
      : {}),
  };
}

export async function checkCode(
  address: Address,
  expected: Hex,
  blockNumber: bigint,
) {
  const code = await client.getCode({ address, blockNumber });
  requireCheck(
    code && keccak256(code) === expected,
    "Contract code changed. Signing disabled.",
  );
}

export async function checkLocalChain(config: Config, blockNumber: bigint) {
  requireCheck(
    config.codeHash === settlementHash &&
      blockNumber >= BigInt(config.deploymentBlock),
    "Unknown settlement deployment.",
  );
  requireCheck(
    (await client.getChainId()) === LOCAL_CHAIN_ID,
    "Wrong network. Select the local fork.",
  );
}

export async function checkLocalDeployment(
  config: Config,
  blockNumber: bigint,
) {
  const [deployment] = await Promise.all([
    client.getBlock({ blockNumber: BigInt(config.deploymentBlock) }),
    checkCode(config.address, settlementHash, blockNumber),
  ]);
  requireCheck(
    deployment.hash === config.deploymentBlockHash,
    "Local fork changed. Reload the current invoice link.",
  );
}
