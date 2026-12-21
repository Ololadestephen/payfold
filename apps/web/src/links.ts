import { maxUint256 } from "viem";
import { LOCAL_CHAIN_ID } from "./network/local";
import type { Config } from "./network/protocol";

export function invoiceLink(config: Config, id: bigint) {
  return `#/invoice/${LOCAL_CHAIN_ID}/${config.address}/${config.deploymentBlockHash}/${id}`;
}

export type Route =
  | { page: "invoice" | "replace"; id: bigint }
  | { page: "create" | "invalid"; id?: never };

export function routeFor(config: Config, hash: string): Route {
  if (!hash || hash === "#/app")
    return { page: "invoice", id: BigInt(config.invoiceId) };
  if (hash === "#/create") return { page: "create" };
  const match = hash.match(
    /^#\/invoice\/([1-9]\d*)\/(0x[a-fA-F0-9]{40})\/(0x[a-fA-F0-9]{64})\/([1-9]\d{0,77})(\/replace)?$/,
  );
  if (
    !match ||
    match[1] !== String(LOCAL_CHAIN_ID) ||
    match[2].toLowerCase() !== config.address.toLowerCase() ||
    match[3] !== config.deploymentBlockHash ||
    BigInt(match[4]) > maxUint256
  )
    return { page: "invalid" };
  return { page: match[5] ? "replace" : "invoice", id: BigInt(match[4]) };
}

// Accept only pasted links from this Payfold origin. Never fetch the given URL.
export function invoiceHashFromUrl(value: string) {
  try {
    const url = new URL(value);
    if (
      url.origin === location.origin &&
      url.pathname === "/" &&
      !url.search &&
      !url.username &&
      !url.password &&
      url.hash.startsWith("#/invoice/")
    )
      return url.hash;
  } catch {
    // Invalid URLs and foreign links share the same recovery path.
  }
}
