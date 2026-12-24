import {
  createPublicClient,
  erc20Abi,
  http,
  isAddress,
  isHash,
  keccak256,
  zeroAddress,
  zeroHash,
} from "viem";
import { verifyTransfer } from "../teams/forkPayment.mjs";
import { requireTeam } from "../teams/identity.mjs";
import { compute } from "../../src/lending/market.ts";
import { settlementHash } from "../../src/network/settlement.ts";
const computeHash =
  "0xb9435a6c6991b6213b6ee22c7867070b2f182c67d368dd84428031cf38f15c90";
const nodes = [
  "https://rpc.elysium.kinetiq.xyz",
  "https://rpc.montramarkets.xyz",
].map((url) =>
  createPublicClient({
    cacheTime: 0,
    transport: http(url, {
      retryCount: 0,
      timeout: 5000,
      fetchOptions: { redirect: "error" },
    }),
  }),
);

export function mainnetPayments(release, readers = nodes) {
  const {
    PAYFOLD_ADDRESS: address,
    PAYFOLD_BLOCK: height,
    PAYFOLD_BLOCK_HASH: scope,
    PAYFOLD_RUNTIME_HASH: runtime,
  } = release;
  requireTeam(
    readers.length === 2 &&
      isAddress(address) &&
      address !== zeroAddress &&
      /^[1-9]\d*$/.test(height) &&
      isHash(scope) &&
      scope !== zeroHash &&
      runtime === settlementHash,
    "Invalid Payfold release.",
  );
  const blockNumber = BigInt(height);
  async function check(reader) {
    const [chain, block, finalized, code, asset, latest] = await Promise.all([
      reader.getChainId(),
      reader.getBlock({ blockNumber }),
      reader.getBlock({ blockTag: "finalized" }),
      reader.getCode({ address }),
      reader.getCode({ address: compute }),
      reader.getBlockNumber({ cacheTime: 0 }),
    ]);
    requireTeam(
      chain === 99901 &&
        block.number === blockNumber &&
        block.hash === scope &&
        finalized.number >= blockNumber &&
        finalized.number <= latest &&
        isHash(finalized.hash) &&
        finalized.hash !== zeroHash &&
        (finalized.number !== blockNumber || finalized.hash === scope) &&
        code &&
        keccak256(code) === runtime &&
        asset &&
        keccak256(asset) === computeHash,
      "Elysium deployment not verified. No email sent.",
      503,
    );
    return { latest, finalized };
  }
  async function head(session) {
    requireTeam(session === scope);
    const [a, b] = await Promise.all(readers.map(check));
    return a.latest > b.latest ? a.latest : b.latest;
  }
  async function verify(session, draft, hash) {
    requireTeam(session === scope);
    const proofs = await Promise.all(
      readers.map(async (reader) => {
        const [{ finalized }, proof] = await Promise.all([
          check(reader),
          verifyTransfer(reader, draft, hash, address),
        ]);
        requireTeam(
          proof.blockNumber <= finalized.number &&
            (proof.blockNumber !== finalized.number ||
              proof.hash === finalized.hash),
          "Payment is awaiting finality. Check Activity and verify the original transaction later.",
          409,
        );
        return proof;
      }),
    );
    requireTeam(
      proofs[0].hash === proofs[1].hash &&
        proofs[0].blockNumber === proofs[1].blockNumber &&
        proofs[0].nativeGift === proofs[1].nativeGift,
      "Payment confirmation pending. Do not send again.",
      409,
    );
    return proofs[0];
  }
  async function hasCompute(wallet, minShares) {
    requireTeam(isAddress(wallet) && wallet !== zeroAddress);
    const balances = await Promise.all(
      readers.map((reader) =>
        reader
          .readContract({
            address: compute,
            abi: erc20Abi,
            functionName: "balanceOf",
            args: [wallet],
          })
          .catch(() => null),
      ),
    );
    const known = balances.filter((v) => typeof v === "bigint");
    requireTeam(
      known.length > 0,
      "Couldn’t check your Compute balance on Elysium. Try again.",
      503,
    );
    return known.some((value) => value >= minShares);
  }
  return { head, verify, hasCompute };
}
