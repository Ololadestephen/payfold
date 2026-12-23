import { receiptWait } from "../../network/release";
import {
  decodeFunctionResult,
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  isHash,
  parseAbi,
  parseEventLogs,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type Log,
} from "viem";
import {
  checkChain,
  client,
  compute,
  assets,
  type Config,
} from "../../network/protocol";
import { verifyAtConfirmationHead } from "../../network/confirmation";
import { assertSufficientGas, checkNativeFeeFunds } from "../../network/gas";

export const redemptionAbi = parseAbi([
  "function redeem(uint256 shares,address to,uint256 skipMask,uint256[] minOut) returns (uint256[] amounts)",
]);

export type RedemptionTerms = {
  holder: Address;
  shares: bigint;
  floors: readonly bigint[];
};

export type RedemptionOrigin = { block: bigint; hash: Hex; nonce: number };

export function redemptionCall({ holder, shares, floors }: RedemptionTerms) {
  if (
    shares <= 0n ||
    holder === zeroAddress ||
    floors.length !== assets.length ||
    floors.some((floor) => floor <= 0n)
  )
    throw Error("Invalid redemption terms.");
  return {
    to: compute,
    data: encodeFunctionData({
      abi: redemptionAbi,
      functionName: "redeem",
      args: [shares, holder, 0n, floors],
    }),
  };
}

export async function prepareRedemption(
  config: Config,
  terms: RedemptionTerms,
  atBlock?: { number: bigint; hash: Hex },
) {
  const block = atBlock ?? (await client.getBlock());
  if (!isHash(block.hash) || block.hash === zeroHash)
    throw Error("Invalid block. Review again.");
  await checkChain(config, block.number);
  const call = redemptionCall(terms);
  const request = { ...call, account: terms.holder, blockNumber: block.number };
  const { data } = await client.call(request);
  if (!data) throw Error("Redemption simulation returned no output.");
  const amounts = decodeFunctionResult({
    abi: redemptionAbi,
    functionName: "redeem",
    data,
  });
  if (
    amounts.length !== terms.floors.length ||
    amounts.some((amount, index) => amount < terms.floors[index])
  )
    throw Error("Redemption output is below the reviewed minimum.");
  const gas = await client.estimateGas(request);
  const feeCheck = await checkNativeFeeFunds(
    terms.holder,
    gas,
    0n,
    block.number,
  );
  assertSufficientGas(feeCheck.status);
  return { blockHash: block.hash, blockNumber: block.number, call, gas };
}

export function redemptionDelivery(
  logs: readonly Log[],
  terms: RedemptionTerms,
) {
  function transfers(token: Address) {
    return parseEventLogs({
      abi: erc20Abi,
      eventName: "Transfer",
      logs: logs.filter((log) => isAddressEqual(log.address, token)),
    }).map((log) => log.args);
  }
  const burned = transfers(compute).reduce(
    (total, event) =>
      isAddressEqual(event.from, terms.holder) && event.to === zeroAddress
        ? total + event.value
        : total,
    0n,
  );
  if (burned !== terms.shares)
    throw Error("Share burn does not match the reviewed amount.");
  return assets.map(({ address, symbol }, index) => {
    const credit = transfers(address).reduce(
      (total, { from, to, value }) =>
        total +
        (isAddressEqual(to, terms.holder) ? value : 0n) -
        (isAddressEqual(from, terms.holder) ? value : 0n),
      0n,
    );
    if (credit < terms.floors[index])
      throw Error(symbol + " delivery is below the reviewed minimum.");
    return credit;
  });
}

export async function verifyRedemption(
  config: Config,
  terms: RedemptionTerms,
  hash: Hex,
  origin?: RedemptionOrigin,
) {
  const receipt = await client.waitForTransactionReceipt({
    hash,
    timeout: 8000,
    ...receiptWait(500),

    checkReplacement: false,
  });
  const tx = await client.getTransaction({ hash });
  if (origin) {
    const originalBlock = await client.getBlock({ blockNumber: origin.block });
    if (
      originalBlock.hash !== origin.hash ||
      receipt.blockNumber <= origin.block ||
      tx.nonce !== origin.nonce
    )
      throw Error(
        "The transaction does not match the saved redemption request.",
      );
  }
  const call = redemptionCall(terms);
  return verifyAtConfirmationHead(
    "local",
    receipt.blockNumber,
    (ref) => client.getBlock(ref),
    async (head) => {
      await checkChain(config, head.number);
      const block = await client.getBlock({ blockNumber: receipt.blockNumber });
      if (
        block.hash !== receipt.blockHash ||
        tx.blockHash !== block.hash ||
        (block.number === head.number && block.hash !== head.hash) ||
        block.transactions[receipt.transactionIndex] !== hash ||
        tx.hash !== hash ||
        receipt.transactionHash !== hash ||
        !tx.to ||
        !isAddressEqual(tx.to, call.to) ||
        !isAddressEqual(tx.from, terms.holder) ||
        tx.input !== call.data ||
        tx.value !== 0n
      )
        throw Error("Redemption transaction could not be verified.");
      if (receipt.status === "reverted") return { status: "reverted" as const };
      return {
        status: "verified" as const,
        block: receipt.blockNumber,
        amounts: redemptionDelivery(receipt.logs, terms),
      };
    },
  );
}
