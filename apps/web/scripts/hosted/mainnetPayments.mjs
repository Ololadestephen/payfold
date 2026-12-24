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
  function isMissingFinalized(error) {
    return (
      error instanceof Error &&
      /finalized block not found/i.test(error.message)
    );
  }
  async function readOptionalFinalized(reader) {
    try {
      return await reader.getBlock({ blockTag: "finalized" });
    } catch (error) {
      if (isMissingFinalized(error)) return null;
      throw error;
    }
  }
  async function check(reader) {
    const [chain, block, finalized, code, asset, latest] = await Promise.all([
      reader.getChainId(),
      reader.getBlock({ blockNumber }),
      readOptionalFinalized(reader),
      reader.getCode({ address }),
      reader.getCode({ address: compute }),
      reader.getBlockNumber({ cacheTime: 0 }),
    ]);
    const validFinalized =
      finalized === null ||
      (finalized.number >= blockNumber &&
        finalized.number <= latest &&
        isHash(finalized.hash) &&
        finalized.hash !== zeroHash &&
        (finalized.number !== blockNumber || finalized.hash === scope));
    requireTeam(
      chain === 99901 &&
        block.number === blockNumber &&
        block.hash === scope &&
        latest >= blockNumber &&
        validFinalized &&
        code &&
        keccak256(code) === runtime &&
        asset &&
        keccak256(asset) === computeHash,
      "Elysium deployment not verified. No email sent.",
      503,
    );
    return { reader, latest, finalized };
  }
  async function checkAll() {
    const [a, b] = await Promise.all(readers.map(check));
    if (a.finalized && b.finalized) return [a, b];
    const anchor = a.finalized ? a : b.finalized ? b : null;
    const missing = a.finalized ? b : a;
    requireTeam(
      anchor !== null,
      "Elysium deployment not verified. No email sent.",
      503,
    );
    const matched = await missing.reader.getBlock({
      blockNumber: anchor.finalized.number,
    });
    requireTeam(
      missing.latest >= anchor.finalized.number &&
        matched.number === anchor.finalized.number &&
        matched.hash === anchor.finalized.hash,
      "Elysium deployment not verified. No email sent.",
      503,
    );
    missing.finalized = anchor.finalized;
    return [a, b];
  }
  async function head(session) {
    requireTeam(session === scope);
    const [a, b] = await checkAll();
    return a.latest > b.latest ? a.latest : b.latest;
  }
  async function verify(session, draft, hash) {
    requireTeam(session === scope);
    const [checks, proofs] = await Promise.all([
      checkAll(),
      Promise.all(
        readers.map(async (reader) => {
          try {
            return await verifyTransfer(reader, draft, hash, address);
          } catch (error) {
            if (
              error instanceof Error &&
              /could not be found|not found/i.test(error.message)
            ) {
              requireTeam(
                false,
                "Payment confirmation pending. Do not send again.",
                409,
              );
            }
            throw error;
          }
        }),
      ),
    ]);
    checks.forEach(({ latest }, i) => {
      const proof = proofs[i];
      requireTeam(
        proof.blockNumber <= latest,
        "Payment confirmation pending. Do not send again.",
        409,
      );
    });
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
  async function hasActivity(wallet) {
    if (!isAddress(wallet) || wallet === zeroAddress) return false;
    const counts = await Promise.all(
      readers.map((reader) =>
        reader.getTransactionCount({ address: wallet }).catch(() => null),
      ),
    );
    return counts.some((count) => typeof count === "number" && count > 0);
  }
  return { head, verify, hasCompute, hasActivity };
}
