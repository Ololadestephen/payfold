// Public reads and gas simulations only. No signer or transaction broadcast.
import { readFile } from "node:fs/promises";
import {
  createPublicClient,
  encodeDeployData,
  formatEther,
  http,
  keccak256,
} from "viem";
import { compute } from "../../src/lending/market.ts";
const factory = "0x8263E6DA770ee872c48A57E934Fc633f519205ab";
const { abi, bytecode } = JSON.parse(
  await readFile(
    new URL(
      "../../../../contracts/out/Payfold.sol/Payfold.json",
      import.meta.url,
    ),
  ),
);
const data = encodeDeployData({
  abi,
  bytecode: bytecode.object,
  args: [factory, [compute]],
});
console.log("Creation code", keccak256(bytecode.object));
for (const url of [
  "https://rpc.elysium.kinetiq.xyz",
  "https://rpc.montramarkets.xyz",
]) {
  const client = createPublicClient({
    transport: http(url, {
      retryCount: 0,
      timeout: 15000,
      fetchOptions: { redirect: "error" },
    }),
  });
  try {
    if ((await client.getChainId()) !== 99901) throw Error("Unexpected chain");
    const blockNumber = await client.getBlockNumber();
    const [gas, price] = await Promise.all([
      client.estimateGas({ data, blockNumber }),
      client.getGasPrice(),
    ]);
    console.log(
      url,
      "block",
      String(blockNumber),
      "gas",
      String(gas),
      "wei/gas",
      String(price),
      "indicative HYPE",
      formatEther(gas * price),
    );
  } catch (error) {
    console.error(url, error.shortMessage ?? error.message);
    process.exitCode = 1;
  }
}
