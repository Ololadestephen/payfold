import { it, expect, vi } from "vitest";
import { type EIP1193Provider } from "viem";
import { embeddedAccount, receivingWallet } from "../src/auth/embedded";
import { config } from "./localFixture";

it("never replaces an existing wallet on missing, ambiguous or changed links", () => {
  expect(receivingWallet([], null)).toBeUndefined();
  expect(receivingWallet([config.payer], config.payer)).toBe(config.payer);
  for (const addresses of [
    [],
    [config.recipient],
    [config.payer, config.recipient],
  ])
    expect(() => receivingWallet(addresses, config.payer)).toThrow();
});
function session() {
  const answers = {
    eth_accounts: [config.payer],
    eth_chainId: "0x7a69",
    eth_getBlockByNumber: { hash: config.deploymentBlockHash },
  };
  const provider = {
    request: vi.fn(
      async ({ method }: { method: keyof typeof answers }) => answers[method],
    ),
    on: vi.fn(),
    removeListener: vi.fn(),
  };
  const send = vi.fn(async () => config.codeHash);
  const current = vi.fn(() => true);
  return {
    config,
    address: config.payer,
    provider: provider as unknown as EIP1193Provider,
    current,
    send,
    answers,
  };
}
const tx = { from: config.payer, to: config.address, data: "0x12" as const };
it("connects read-only, verifies every write and refuses stale sessions", async () => {
  const state = session();
  const { provider } = await embeddedAccount(state);
  const sign = () =>
    provider.request({ method: "eth_sendTransaction", params: [tx] });
  expect(state.send).not.toHaveBeenCalled();
  expect(await sign()).toBe(config.codeHash);
  expect(state.send).toHaveBeenCalledWith(tx);
  state.answers.eth_getBlockByNumber.hash = config.codeHash;
  await expect(sign()).rejects.toThrow(/verify/);
  state.current.mockReturnValue(false);
  await expect(sign()).rejects.toThrow(/Sign in/);
  expect(state.send).toHaveBeenCalledTimes(1);
});
it("rejects wrong chains, accounts and requests outside the Payfold flow", async () => {
  const state = session();
  const { provider } = await embeddedAccount(state);
  await expect(
    provider.request({
      method: "personal_sign",
      params: ["0x12", config.payer],
    }),
  ).rejects.toThrow(/Unsupported/);
  await expect(
    provider.request({
      method: "eth_sendTransaction",
      params: [{ ...tx, from: config.recipient }],
    }),
  ).rejects.toThrow(/sending/);
  state.answers.eth_chainId = "0x1";
  await expect(embeddedAccount(state)).rejects.toThrow(/verify/);
  state.answers.eth_chainId = "0x7a69";
  state.answers.eth_accounts = [config.recipient];
  await expect(embeddedAccount(state)).rejects.toThrow(/verify/);
  expect(state.send).not.toHaveBeenCalled();
});
