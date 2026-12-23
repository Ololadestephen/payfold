import { expect, it, vi } from "vitest";
import { privyRecipient } from "../../scripts/teams/recipient.mjs";
const email = "test@example.org",
  wallet = "0x1111111111111111111111111111111111111111";
const embedded = {
  type: "wallet",
  address: wallet,
  chain_type: "ethereum",
  wallet_client_type: "privy",
};
const user = {
  id: "did:privy:test",
  linked_accounts: [{ type: "email", address: email }, embedded],
};
function fixture(...responses) {
  const request = vi.fn(async () => Response.json(responses.shift()));
  return { request, resolve: privyRecipient("test", "fixture", request) };
}
it("creates one user-owned wallet only after a complete lookup", async () => {
  const { request, resolve } = fixture({ data: [], next_cursor: null }, user);
  expect(await resolve(email)).toEqual({ id: user.id, wallet });
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
    linked_accounts: [{ type: "email", address: email }],
    wallets: [{ chain_type: "ethereum" }],
  });
});
it("reuses an existing Google wallet on a later page", async () => {
  const { request, resolve } = fixture(
    { data: [], next_cursor: "abc" },
    {
      data: [
        {
          ...user,
          linked_accounts: [{ type: "google_oauth", email }, embedded],
        },
      ],
    },
  );
  expect((await resolve(email)).wallet).toBe(wallet);
  expect(request.mock.calls.map(([, options]) => options.method)).toEqual([
    "GET",
    "GET",
  ]);
});
it("stops on ambiguity, delegated wallets, missing wallets or lookup errors", async () => {
  for (const data of [
    [user, user],
    ...[[], [embedded, embedded], [{ ...embedded, delegated: true }]].map(
      (wallets) => [
        { ...user, linked_accounts: [user.linked_accounts[0], ...wallets] },
      ],
    ),
    null,
  ]) {
    const { request, resolve } = fixture({ data });
    await expect(resolve(email)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  }
});
it("checks every page for larger teams and rejects looping cursors", async () => {
  const pages = Array.from({ length: 6 }, (_, i) => ({
    data: [],
    next_cursor: String(i + 1),
  }));
  const { resolve } = fixture(...pages, { data: [user] });
  expect((await resolve(email)).wallet).toBe(wallet);
  const loop = fixture(pages[0], pages[0]);
  await expect(loop.resolve(email)).rejects.toThrow();
  expect(loop.request).toHaveBeenCalledTimes(2);
});
