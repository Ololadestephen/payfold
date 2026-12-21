import {
  decodeFunctionData,
  isAddressEqual,
  isHash,
  numberToHex,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import type { Account } from "../../account";
import { client, type Config } from "../../network/local";
import {
  attemptKey,
  conversionKey,
  readAttempt,
  redemptionKey,
} from "../../settlement/journal";
import { checkWallet } from "../../settlement/transactions";
import {
  prepareRedemption,
  redemptionAbi,
  redemptionCall,
  type RedemptionTerms,
  type RedemptionOrigin,
} from "./redemption";

const walletRejected = 4001;

export type RedemptionAttempt = {
  terms: RedemptionTerms;
  hash?: Hex;
  origin?: RedemptionOrigin;
  stored: string;
};

type StoredOrigin = { block: string; hash: Hex; nonce: number };

function parseOrigin(origin: StoredOrigin): RedemptionOrigin {
  if (
    typeof origin.block !== "string" ||
    !/^[0-9]{1,24}$/.test(origin.block) ||
    !isHash(origin.hash) ||
    origin.hash === zeroHash ||
    !Number.isSafeInteger(origin.nonce) ||
    origin.nonce < 0
  )
    throw Error("Invalid redemption origin.");
  return { ...origin, block: BigInt(origin.block) };
}

export function clearRedemption(config: Config, attempt: RedemptionAttempt) {
  const key = redemptionKey(config, attempt.terms.holder);
  if (localStorage.getItem(key) === attempt.stored)
    localStorage.removeItem(key);
}

export function readRedemption(
  config: Config,
  holder: Address,
): RedemptionAttempt | undefined {
  const stored = localStorage.getItem(redemptionKey(config, holder));
  if (!stored) return;
  try {
    const { data, hash, origin } = JSON.parse(stored) as {
      data: Hex;
      hash?: Hex;
      origin?: StoredOrigin;
    };
    const {
      args: [shares, to, skipMask, floors],
    } = decodeFunctionData({ abi: redemptionAbi, data });
    const terms = { holder, shares, floors };
    if (
      !isAddressEqual(holder, to) ||
      skipMask !== 0n ||
      redemptionCall(terms).data !== data ||
      (hash !== undefined && (!isHash(hash) || hash === zeroHash))
    )
      throw Error("The saved redemption request could not be read.");
    return {
      terms,
      hash,
      origin: origin === undefined ? undefined : parseOrigin(origin),
      stored,
    };
  } catch {
    throw Error("The saved redemption request could not be read.");
  }
}

export async function submitRedemption(
  config: Config,
  account: Account,
  terms: RedemptionTerms,
) {
  if (!isAddressEqual(account.address, terms.holder))
    throw Error("Connect the holder wallet.");
  const key = redemptionKey(config, terms.holder);
  async function send() {
    if (
      localStorage.getItem(key) ||
      localStorage.getItem(conversionKey(config, terms.holder)) ||
      readAttempt(config, terms.holder)
    )
      throw Error("Check the earlier wallet request before starting another.");
    const { call, gas, blockHash, blockNumber } = await prepareRedemption(
      config,
      terms,
    );
    await checkWallet(config, account.provider, terms.holder);
    const [head, nonce, pendingNonce] = await Promise.all([
      client.getBlock(),
      client.getTransactionCount({ address: terms.holder, blockNumber }),
      client.getTransactionCount({
        address: terms.holder,
        blockTag: "pending",
      }),
    ]);
    if (pendingNonce !== nonce)
      throw Error("This wallet already has a pending transaction.");
    if (head.hash !== blockHash)
      throw Error("The fork advanced during simulation. Review again.");
    const origin = { block: blockNumber.toString(), hash: blockHash, nonce };
    localStorage.setItem(key, JSON.stringify({ data: call.data, origin }));
    let hash: Hex;
    try {
      hash = await account.provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: terms.holder,
            ...call,
            nonce: numberToHex(nonce),
            gas: numberToHex(gas + gas / 5n),
          },
        ],
      });
    } catch (error) {
      if (
        error instanceof Object &&
        "code" in error &&
        error.code === walletRejected
      ) {
        localStorage.removeItem(key);
        throw Error("Wallet request rejected.");
      }
      return;
    }
    if (!isHash(hash) || hash === zeroHash) return;
    localStorage.setItem(
      key,
      JSON.stringify({ data: call.data, hash, origin }),
    );
  }
  if (!navigator.locks) return send();
  return navigator.locks.request(
    attemptKey(config, terms.holder),
    { ifAvailable: true },
    (lock) => {
      if (!lock) throw Error("Another wallet request is in progress.");
      return send();
    },
  );
}
