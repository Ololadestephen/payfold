import { expect, it } from "vitest";
import { settings } from "../scripts/release/package.mjs";
const env = {
  VITE_PRIVY_APP_ID: "production-fixture",
  VITE_PAYFOLD_ADDRESS: "0x" + "12".repeat(20),
  VITE_PAYFOLD_BLOCK: "1234",
  VITE_PAYFOLD_BLOCK_HASH: "0x" + "34".repeat(32),
  VITE_PAYFOLD_MAX_FEE_WEI: "100",
  VITE_PAYFOLD_MAX_GAS_PRICE_WEI: "1",
};
it("only exports public settings and rejects partial release metadata", () => {
  const release = settings({
    ...env,
    PRIVY_APP_SECRET: "omitted",
    VITE_UNUSED: "ignored",
  });
  expect(Object.keys(release).sort()).toEqual(
    [
      ...Object.keys(env).map((key) => key.slice(5)),
      "PAYFOLD_RUNTIME_HASH",
      "PAYFOLD_ORIGIN",
    ].sort(),
  );
  for (const key of Object.keys(env))
    expect(() => settings({ ...env, [key]: undefined })).toThrow();
  for (const [key, value] of [
    ["ADDRESS", "0x" + "00".repeat(20)],
    ["BLOCK", "0"],
    ["BLOCK_HASH", "0x" + "00".repeat(32)],
    ["MAX_FEE_WEI", "-1"],
  ])
    expect(() =>
      settings({ ...env, ["VITE_PAYFOLD_" + key]: value }),
    ).toThrow();
});
