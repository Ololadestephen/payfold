import {
  getContract,
  isAddressEqual,
  maxUint256,
  padHex,
  parseAbi,
  stringToHex,
  type Address,
  type Hex,
} from "viem";
import { checkCode, client, requireCheck } from "./local";

// Pinned on Elysium 28,273,272. See contracts/test/ComputeIdentity.t.sol.
// These values must never be derived from a payment link or a wallet.
export const compute: Address = "0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1";
export const assets = [
  {
    address: "0x11265018bF2d5a99fb71EFaE73aD670203C1dF44",
    symbol: "wNVDAx",
    name: "Wrapped NVIDIA xStock",
    mark: "NV",
    decimals: 18,
  },
  {
    address: "0x529F5B123D6782f0A09f59587Bc87D86aDC65652",
    symbol: "EQANT",
    name: "EQX Tokenized ANT",
    mark: "AN",
    decimals: 8,
  },
  {
    address: "0x8264c91CedFE6CC078116083d5a3e198c16B1898",
    symbol: "EQSPCX",
    name: "EQX Tokenized SPCX",
    mark: "SX",
    decimals: 8,
  },
  {
    address: "0x85854E22a602FFF395240d0739D42E51f542018a",
    symbol: "EQMU",
    name: "EQX Tokenized MU",
    mark: "MU",
    decimals: 8,
  },
] as const;
export const basketAddresses = assets.map((asset) => asset.address);
const registry = "0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7";
const factory = "0x8263E6DA770ee872c48A57E934Fc633f519205ab";
const implementation = "0x8a9a58A362e829E5fb4c2f6e206ae86093AcA5d5";
const beacon = "0x659f40EFD07d70224B7Ac61E4721F6f3E11B625E";
const beaconOwner = "0xce4Ceced412aA9359840C7D52bbD99827a5d42b9";
const bridge = "0xbD080eeF044a3E6226757487C5cef33568AfEfD6";
const beaconSlot =
  "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";
const proxyHash =
  "0x487e3e7ba0f6ef76ccd39c373954f0edcdfe15c8817bdca4ef73f6df3963e694";
const dependencies: [Address, Hex][] = [
  [
    registry,
    "0xb74617829f4458f3229b6d49d92c4eb3863905aeb46df139c4c8d2fb8819163b",
  ],
  [
    factory,
    "0x2838f71d9da34617ef2654f038f04bdcd519127e6d984f559be4c42c94f17247",
  ],
  [
    compute,
    "0xb9435a6c6991b6213b6ee22c7867070b2f182c67d368dd84428031cf38f15c90",
  ],
  [
    implementation,
    "0x6023346f7b47727f5109add14f2021bf4a361e25295f0f2e5ca15e69cf56a437",
  ],
  [
    beacon,
    "0xc56839de3666971ce2ca986d3b5b7e43baf1049b79e51d5180bad2ff542afc3c",
  ],
  [
    bridge,
    "0xec38c2f07c2af086825cdfc7baa4d23d57fc0e802fca6b56073ecd8d87a56acd",
  ],
];

const montra = parseAbi([
  "function get(bytes32 key) view returns (address)",
  "function isComposite(address token) view returns (bool)",
  "function factory() view returns (address)",
  "function implementation() view returns (address)",
  "function owner() view returns (address)",
  "function assets() view returns (address[])",
  "function claimMask() view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function previewRedeem(uint256 shares) view returns (uint256[])",
]);

const registryContract = getContract({
  address: registry,
  abi: montra,
  client,
});
const factoryContract = getContract({ address: factory, abi: montra, client });
const computeContract = getContract({ address: compute, abi: montra, client });
const beaconContract = getContract({ address: beacon, abi: montra, client });
const factoryEntry = stringToHex("compositeFactory", { size: 32 });

export function sameAssets(
  actual: readonly Address[],
  expected: readonly Address[],
) {
  return (
    actual.length === expected.length &&
    actual.every((address, i) => isAddressEqual(address, expected[i]))
  );
}

async function checkConstituent(
  asset: (typeof assets)[number],
  blockNumber: bigint,
) {
  const { address } = asset;
  const [slot, decimals] = await Promise.all([
    client.getStorageAt({ address, slot: beaconSlot, blockNumber }),
    client.readContract({
      address,
      abi: montra,
      functionName: "decimals",
      blockNumber,
    }),
    checkCode(address, proxyHash, blockNumber),
  ]);
  requireCheck(
    slot?.toLowerCase() === padHex(beacon).toLowerCase() &&
      decimals === asset.decimals,
    "Constituent configuration changed.",
  );
}

async function checkConfiguration(blockNumber: bigint) {
  const block = { blockNumber };
  const [
    entry,
    recognized,
    origin,
    logic,
    order,
    claims,
    precision,
    bridgeLogic,
    owner,
  ] = await Promise.all([
    registryContract.read.get([factoryEntry], block),
    factoryContract.read.isComposite([compute], block),
    computeContract.read.factory(block),
    factoryContract.read.implementation(block),
    computeContract.read.assets(block),
    computeContract.read.claimMask(block),
    computeContract.read.decimals(block),
    beaconContract.read.implementation(block),
    beaconContract.read.owner(block),
  ]);
  requireCheck(
    entry === factory &&
      recognized &&
      origin === factory &&
      logic === implementation,
    "Montra factory verification failed.",
  );
  requireCheck(
    sameAssets(order, basketAddresses) && claims === 0n && precision === 18,
    "Compute composition changed.",
  );
  requireCheck(
    bridgeLogic === bridge && owner === beaconOwner,
    "Bridge implementation or owner changed.",
  );
}

export async function checkMontra(blockNumber: bigint) {
  await Promise.all([
    checkConfiguration(blockNumber),
    ...dependencies.map(([address, hash]) =>
      checkCode(address, hash, blockNumber),
    ),
    ...assets.map((asset) => checkConstituent(asset, blockNumber)),
  ]);
}

export async function preview(
  shares: bigint,
  blockNumber: bigint,
): Promise<readonly bigint[]> {
  requireCheck(
    shares > 0n && shares <= maxUint256,
    "Enter a positive share amount.",
  );
  const amounts = await computeContract.read.previewRedeem([shares], {
    blockNumber,
  });
  requireCheck(
    amounts.length === basketAddresses.length &&
      amounts.every((value) => value > 0n),
    "Every estimated amount must be positive. Increase the share amount.",
  );
  return amounts;
}
