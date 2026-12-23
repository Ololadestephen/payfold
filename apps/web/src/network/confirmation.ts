import { isHash, zeroHash, type Hex } from "viem";

type ConfirmationPolicy = "local" | "finalized";
type BlockReference =
  { blockTag: "latest" | "finalized" } | { blockNumber: bigint };
type Header = { number: bigint | null; hash: Hex | null };
export type MinedHeader = { number: bigint; hash: Hex };
type ReadHeader = (reference: BlockReference) => Promise<Header | null>;

function isMined(header: Header | null): header is MinedHeader {
  return (
    header !== null &&
    typeof header.number === "bigint" &&
    header.number >= 0n &&
    typeof header.hash === "string" &&
    isHash(header.hash) &&
    header.hash !== zeroHash
  );
}

async function readFinalized(read: ReadHeader): Promise<MinedHeader> {
  let header: Header | null;
  try {
    header = await read({ blockTag: "finalized" });
  } catch {
    throw new Error("Finalized block unavailable. Recheck settlement.");
  }
  if (!isMined(header))
    throw new Error("Finalized block unavailable. Recheck settlement.");
  return header;
}

export async function verifyAtConfirmationHead<T>(
  policy: ConfirmationPolicy,
  settlementBlock: bigint,
  read: ReadHeader,
  verifyEvidence: (head: MinedHeader) => Promise<T>,
): Promise<T> {
  const head =
    policy === "finalized"
      ? await readFinalized(read)
      : await read({ blockTag: "latest" });
  if (!isMined(head)) throw new Error("Couldn’t verify the latest block.");
  if (head.number < settlementBlock)
    throw new Error(
      policy === "finalized"
        ? "Waiting for finalized confirmation."
        : "Waiting for local confirmation.",
    );

  const evidence = await verifyEvidence(head);
  if (policy === "finalized") {
    const current = await readFinalized(read);
    if (
      current.number < head.number ||
      (current.number === head.number && current.hash !== head.hash)
    )
      throw new Error("Finalized head changed during receipt verification.");
  }
  const canonical = await read({ blockNumber: head.number });
  if (canonical?.number !== head.number || canonical.hash !== head.hash)
    throw new Error(
      policy === "finalized"
        ? "Finalized block is no longer canonical. Recheck settlement."
        : "Local chain changed during receipt verification. Recheck settlement.",
    );

  return evidence;
}
