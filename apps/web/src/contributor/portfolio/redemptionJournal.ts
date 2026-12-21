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
  readAttempt,
  redemptionKey,
} from "../../settlement/journal";
import { checkWallet } from "../../settlement/transactions";
import {
  prepareRedemption,
  redemptionAbi,
  redemptionCall,
  type RedemptionTerms,
} from "./redemption";

const walletRejected = 4001;

export type RedemptionAttempt = { terms: RedemptionTerms; hash?: Hex };

export function readRedemption(
  config: Config,
  holder: Address,
): RedemptionAttempt | undefined {
  const stored = localStorage.getItem(redemptionKey(config, holder));
  if (!stored) return;
  try {
    const { data, hash } = JSON.parse(stored) as { data: Hex; hash?: Hex };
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
    return { terms, hash };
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
    if (localStorage.getItem(key) || readAttempt(config, terms.holder))
      throw Error("Check the earlier wallet request before starting another.");
    const { call, gas, blockHash } = await prepareRedemption(config, terms);
    await checkWallet(config, account.provider, terms.holder);
    if ((await client.getBlock()).hash !== blockHash)
      throw Error("The fork advanced during simulation. Review again.");
    localStorage.setItem(key, JSON.stringify({ data: call.data }));
    let hash: Hex;
    try {
      hash = await account.provider.request({
        method: "eth_sendTransaction",
        params: [
          { from: terms.holder, ...call, gas: numberToHex(gas + gas / 5n) },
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
    localStorage.setItem(key, JSON.stringify({ data: call.data, hash }));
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
