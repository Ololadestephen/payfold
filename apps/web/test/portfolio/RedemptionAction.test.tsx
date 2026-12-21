// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RedemptionAction } from "../../src/contributor/portfolio/RedemptionAction";
import { verifyRedemption } from "../../src/contributor/portfolio/redemption";
import { redemptionCall } from "../../src/contributor/portfolio/redemption";
import { redemptionKey } from "../../src/settlement/journal";
import { loadConfig } from "../../src/network/local";
import { config } from "../localFixture";

vi.mock("../../src/network/local", async (original) => ({
  ...(await original<typeof import("../../src/network/local")>()),
  loadConfig: vi.fn(),
}));
vi.mock("../../src/contributor/portfolio/redemption", async (original) => ({
  ...(await original<
    typeof import("../../src/contributor/portfolio/redemption")
  >()),
  verifyRedemption: vi.fn(),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("recovers and verifies an existing request from an empty portfolio", async () => {
  const snapshot = {
    holder: config.recipient,
    shares: 0n,
    holdings: [1n, 2n, 3n, 4n],
    estimates: undefined,
    block: 21n,
    blockHash: config.deploymentBlockHash,
  };
  const terms = {
    holder: config.recipient,
    shares: 100n,
    floors: [1n, 2n, 3n, 4n],
  };
  const key = redemptionKey(config, config.recipient);
  localStorage.setItem(
    key,
    JSON.stringify({ data: redemptionCall(terms).data, hash: config.codeHash }),
  );
  vi.mocked(loadConfig).mockResolvedValue(config);
  vi.mocked(verifyRedemption).mockResolvedValue({
    status: "verified",
    block: 20n,
    amounts: terms.floors,
  });
  render(<RedemptionAction snapshot={snapshot} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Check previous redemption" }),
  );
  expect(await screen.findByText("Redemption verified")).toBeTruthy();
  expect(verifyRedemption).toHaveBeenCalledWith(config, terms, config.codeHash);
  expect(localStorage.getItem(key)).toBeNull();
});
