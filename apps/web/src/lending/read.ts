import { erc20Abi, keccak256, type Address } from "viem";
import {
  checkCode,
  checkLocalChain,
  checkLocalDeployment,
  client,
  requireCheck,
  MAINNET,
  SANDBOX,
  type Config,
} from "../network/local";
import {
  core,
  coreHash,
  marketFor,
  blue,
  irm,
  rateAbi,
  usdc,
  compute,
  oracleCode,
  pin,
  pinHash,
} from "./market";
import { position } from "./position";

export async function snapshot(config: Config, owner: Address) {
  requireCheck(
    !SANDBOX && config.lendingOracle,
    "Start the local lending fork.",
  );
  const block = await client.getBlock();
  const blockNumber = block.number;
  const { params, id } = marketFor(config.lendingOracle);
  await verifyFork(config, config.lendingOracle, blockNumber);
  const token = { abi: erc20Abi, blockNumber };
  const market = { address: core, abi: blue, blockNumber } as const;
  const [totals, user, cash, tokens, cashApproval, tokenApproval] =
    await Promise.all([
      client.readContract({ ...market, functionName: "market", args: [id] }),
      client.readContract({
        ...market,
        functionName: "position",
        args: [id, owner],
      }),
      client.readContract({
        ...token,
        address: usdc,
        functionName: "balanceOf",
        args: [owner],
      }),
      client.readContract({
        ...token,
        address: compute,
        functionName: "balanceOf",
        args: [owner],
      }),
      client.readContract({
        ...token,
        address: usdc,
        functionName: "allowance",
        args: [owner, core],
      }),
      client.readContract({
        ...token,
        address: compute,
        functionName: "allowance",
        args: [owner, core],
      }),
    ]);
  const rate = await borrowRate(blockNumber, params, totals);
  return {
    ...position(totals, user, rate, block.timestamp),
    cash,
    tokens,
    cashApproval,
    tokenApproval,
    block: blockNumber,
    timestamp: block.timestamp,
  };
}

export async function verifyFork(
  config: Config,
  oracle: Address | undefined,
  blockNumber: bigint,
) {
  requireCheck(
    oracle || (config.fixedTerm && !config.lendingOracle && !SANDBOX),
    "Unrecognized local payment profile.",
  );
  if (MAINNET) {
    requireCheck(!oracle && config.fixedTerm, "Select the fixed-term market.");
    await Promise.all([
      checkLocalChain(config, blockNumber),
      checkLocalDeployment(config, blockNumber),
    ]);
    return;
  }
  const [origin, version] = await Promise.all([
    client.getBlock({ blockNumber: pin }),
    client.request({ method: "web3_clientVersion" }),
    checkLocalChain(config, blockNumber),
    checkLocalDeployment(config, blockNumber),
    ...(oracle
      ? [
          checkCode(core, coreHash, blockNumber),
          checkCode(oracle, keccak256(oracleCode), blockNumber),
        ]
      : []),
  ]);
  requireCheck(
    origin.hash === pinHash && /^anvil\//i.test(version),
    "Unexpected lending fork.",
  );
}

function borrowRate(
  blockNumber: bigint,
  params: ReturnType<typeof marketFor>["params"],
  totals: readonly bigint[],
) {
  const [
    totalSupplyAssets,
    totalSupplyShares,
    totalBorrowAssets,
    totalBorrowShares,
    lastUpdate,
    fee,
  ] = totals;
  return client.readContract({
    address: irm,
    abi: rateAbi,
    blockNumber,
    functionName: "borrowRateView",
    args: [
      params,
      {
        totalSupplyAssets,
        totalSupplyShares,
        totalBorrowAssets,
        totalBorrowShares,
        lastUpdate,
        fee,
      },
    ],
  });
}
