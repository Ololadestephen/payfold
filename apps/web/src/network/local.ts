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
  type Address,
  type Hex,
} from "viem";
import { foundry } from "viem/chains";

export type Config = {
  address: Address;
  codeHash: Hex;
  recipient: Address;
  payer: Address;
  invoiceId: string;
  deploymentBlockHash: Hex;
  deploymentBlock: string;
};
export const LOCAL_CHAIN_ID = foundry.id;
export const LOCAL_RPC_URL = "http://127.0.0.1:8547";

export const client = createPublicClient({
  chain: foundry,
  cacheTime: 0,
  transport: http(LOCAL_RPC_URL, {
    batch: true,
    retryCount: 0,
    fetchOptions: { redirect: "error" },
  }),
});

// Gate 1 runtime after substituting the factory, Compute and ordered asset commitment.
const settlementHash =
  "0xa12d25add37566a9ca568fb90ef8c26d42d06ddff8e1a176537873efe694dee8";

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
  const response = await fetch("/local.json", { cache: "no-store" });
  requireCheck(
    response.ok &&
      response.headers.get("content-type")?.includes("application/json"),
    "Local fork configuration unavailable.",
  );
  const data: Record<string, unknown> = await response.json();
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
  const recipient = localAddress(data.recipient);
  const payer = localAddress(data.payer);
  requireCheck(
    new Set([address, recipient, payer]).size === 3,
    "Invalid local accounts.",
  );
  return {
    address,
    codeHash: data.codeHash,
    recipient,
    payer,
    invoiceId: data.invoiceId,
    deploymentBlockHash,
    deploymentBlock: data.deploymentBlock,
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
