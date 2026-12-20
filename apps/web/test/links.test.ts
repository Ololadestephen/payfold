import { it, expect } from "vitest";
import { numberToHex, maxUint256 } from "viem";
import { invoiceLink, routeFor } from "../src/links";
const config = {
  address: numberToHex(1, { size: 20 }),
  deploymentBlockHash: numberToHex(7, { size: 32 }),
  recipient: numberToHex(3, { size: 20 }),
  payer: numberToHex(4, { size: 20 }),
  codeHash: numberToHex(2, { size: 32 }),
  invoiceId: "1",
  deploymentBlock: "100",
};
it("binds a link to one deployment, fork session, network and positive ID", () => {
  const link = invoiceLink(config, 5n);
  expect(routeFor(config, link)).toEqual({ page: "invoice", id: 5n });
  expect(routeFor(config, link + "/replace")).toEqual({
    page: "replace",
    id: 5n,
  });
  for (const bad of [
    link.replace("31337", "99901"),
    link.replace(config.deploymentBlockHash, config.codeHash),
    link.replace(config.address, config.payer),
    link + "?shares=1",
    invoiceLink(config, 0n),
    invoiceLink(config, maxUint256 + 1n),
  ]) {
    expect(routeFor(config, bad).page).toBe("invalid");
  }
});
