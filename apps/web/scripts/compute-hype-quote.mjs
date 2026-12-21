import assert from "node:assert/strict";
import { formatEther, formatUnits, parseEther } from "viem";
import {
  openConversionMarket,
  usdcDecimals,
} from "../src/network/conversionQuote.ts";

const withUsdc = process.argv.includes("--usdc");
assert(
  process.argv.slice(2).every((arg) => arg === "--usdc"),
  "Only --usdc is supported.",
);
const { quote, confirmBlock, block, timestamp, ...market } =
  await openConversionMarket(withUsdc);
const quotes = [];
for (const input of ["0.01", "0.04", "1", "10"]) {
  const { hypeOut, quoterGasUnits, usdcOut, pathQuoterGasUnits } = await quote(
    parseEther(input),
  );
  quotes.push({
    computeIn: input,
    hypeOut: formatEther(hypeOut),
    quoterGasUnits: quoterGasUnits.toString(),
    ...(usdcOut === undefined
      ? {}
      : {
          usdcOut: formatUnits(usdcOut, usdcDecimals),
          pathQuoterGasUnits: pathQuoterGasUnits.toString(),
        }),
  });
}
await confirmBlock();
console.log(
  JSON.stringify(
    {
      ...market,
      block: block.toString(),
      timestamp: timestamp.toString(),
      quotes,
    },
    null,
    2,
  ),
);
