// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import type { ReactNode } from "react";
import { config } from "./localFixture";
import { installDialogShim } from "./dom";
import PrivyAccess from "../src/auth/PrivyAccess";
import { SignInMethods } from "../src/auth/methods";
import { LOCAL_CHAIN_ID } from "../src/network/local";
import type { Account } from "../src/account";

const sdk = vi.hoisted(() => ({
  login: vi.fn(),
  logout: vi.fn(),
  createWallet: vi.fn(),
  sendTransaction: vi.fn(),
  usePrivy: vi.fn(),
  useWallets: vi.fn(),
}));
vi.mock("@privy-io/react-auth", () => ({
  PrivyProvider: ({ children }: { children: ReactNode }) => children,
  useLogin: () => ({ login: sdk.login }),
  usePrivy: sdk.usePrivy,
  useWallets: sdk.useWallets,
  useSignMessage: () => ({ signMessage: vi.fn() }),
  getIdentityToken: async () => "identity",
  useSendTransaction: () => ({ sendTransaction: sdk.sendTransaction }),
}));
const props = {
  config,
  finish: vi.fn(),
  close: vi.fn(),
  intent: "email" as const,
};
const linked = {
  type: "wallet",
  chainType: "ethereum",
  walletClientType: "privy",
  address: config.recipient,
  recoveryMethod: "privy",
};
const auth = {
  ready: true,
  authenticated: true,
  createWallet: sdk.createWallet,
  logout: sdk.logout,
  user: { id: "test-user", linkedAccounts: [linked] },
};
beforeEach(() => {
  installDialogShim();
  vi.resetAllMocks();
  sdk.usePrivy.mockReturnValue(auth);
  sdk.useWallets.mockReturnValue({ ready: true, wallets: [] });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it.each(["email", "google"] as const)(
  "requests only the selected %s method",
  (intent) => {
    sdk.usePrivy.mockReturnValue({ ready: true, authenticated: false });
    render(<PrivyAccess {...props} intent={intent} />);
    expect(sdk.login).toHaveBeenCalledWith({ loginMethods: [intent] });
    expect(sdk.createWallet).not.toHaveBeenCalled();
  },
);

it("requires consent before creation and never creates twice while waiting for the account", async () => {
  sdk.usePrivy.mockReturnValue({
    ...auth,
    user: { id: "test-user", linkedAccounts: [] },
  });
  render(<PrivyAccess {...props} />);
  expect(sdk.createWallet).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Create embedded wallet"));
  await screen.findByText(/Waiting for your linked wallet/);
  expect(sdk.createWallet).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Create embedded wallet")).toBeNull();
  expect(props.finish).not.toHaveBeenCalled();
});

it("reconnects only the linked embedded wallet, prompts for writes and stops on logout", async () => {
  const provider = {
    on: vi.fn(),
    removeListener: vi.fn(),
    request: async ({ method }: { method: string }) => {
      if (method === "eth_accounts") return [config.recipient];
      if (method === "eth_chainId") return LOCAL_CHAIN_ID;
      if (method === "eth_getBlockByNumber")
        return { hash: config.deploymentBlockHash };
      throw Error("Unexpected provider write");
    },
  };
  const wallet = {
    ...linked,
    switchChain: vi.fn(),
    getEthereumProvider: async () => provider,
  };
  sdk.useWallets.mockReturnValue({
    ready: true,
    wallets: [
      { ...wallet, walletClientType: "metamask", address: config.payer },
      wallet,
    ],
  });
  const { rerender } = render(<PrivyAccess {...props} />);
  expect(sdk.sendTransaction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Use this wallet"));
  await waitFor(() => expect(props.finish).toHaveBeenCalledTimes(1));
  const account = props.finish.mock.calls[0][0] as Account;
  expect(wallet.switchChain).toHaveBeenCalledWith(LOCAL_CHAIN_ID);
  expect(account.address).toBe(config.recipient);
  expect(await account.team?.identityToken()).toBe("identity");
  await expect(account.team?.signInvitation("other")).rejects.toThrow(
    "Invalid invitation",
  );
  sdk.sendTransaction.mockResolvedValue({ hash: config.codeHash });
  const send = () =>
    account.provider.request({
      method: "eth_sendTransaction",
      params: [
        {
          from: account.address,
          to: config.address,
          data: "0x12",
          gas: "0x30",
        },
      ],
    });
  expect(await send()).toBe(config.codeHash);
  expect(sdk.sendTransaction).toHaveBeenCalledWith(
    expect.objectContaining({ gasLimit: "0x30", chainId: LOCAL_CHAIN_ID }),
    {
      address: config.recipient,
      uiOptions: { showWalletUIs: true },
      sponsor: false,
    },
  );
  rerender(<PrivyAccess {...props} connected={account} intent="manage" />);
  fireEvent.click(screen.getByText("Sign out"));
  await waitFor(() => expect(sdk.logout).toHaveBeenCalledOnce());
  await expect(send()).rejects.toThrow(/Sign in/);
  expect(await account.team?.identityToken()).toBeNull();
  sdk.usePrivy.mockReturnValue({
    ...auth,
    user: { id: "test-user", linkedAccounts: [] },
  });
  rerender(<PrivyAccess {...props} />);
  expect(screen.getByRole("alert").textContent).toMatch(/original wallet/);
  expect(screen.queryByText("Create embedded wallet")).toBeNull();
});

it("offers only enabled methods and preserves a wallet fallback during outages", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ email_auth: true, google_oauth: false }),
    })
    .mockRejectedValueOnce(Error("offline"));
  vi.stubGlobal("fetch", fetch);
  const methods = <SignInMethods disabled={false} signIn={vi.fn()} />;
  const view = render(methods);
  await screen.findByText("Continue with email");
  expect(screen.queryByText("Continue with Google")).toBeNull();
  view.unmount();
  render(methods);
  await screen.findByText(/still use an existing wallet/);
});

it("requires an app and a Google callback before resuming sign-in", async () => {
  const { returningFromGoogle, resumeGoogleRoute } =
    await import("../src/auth/access");
  const original = location.href;
  try {
    history.replaceState(
      null,
      "",
      "/?privy_oauth_state=sample&privy_oauth_provider=google",
    );
    expect(returningFromGoogle("test")).toBe(true);
    expect(returningFromGoogle("")).toBe(false);
    resumeGoogleRoute("test");
    expect(location.hash).toBe("#/dashboard");
    expect(location.search).toContain("privy_oauth_state=sample");
    history.replaceState(null, "", location.search + "#/create");
    resumeGoogleRoute("test");
    expect(location.hash).toBe("#/create");
    history.replaceState(null, "", "/?privy_oauth_state=sample");
    expect(returningFromGoogle("test")).toBe(false);
  } finally {
    history.replaceState(null, "", original);
  }
});
it("blocks duplicate wallet creation while the identity and wallet lists disagree", () => {
  sdk.usePrivy.mockReturnValue({
    ...auth,
    user: { id: "test-user", linkedAccounts: [] },
  });
  sdk.useWallets.mockReturnValue({ ready: true, wallets: [linked] });
  render(<PrivyAccess {...props} />);
  expect(screen.getByRole("alert").textContent).toMatch(/synced/);
  expect(screen.queryByText("Create embedded wallet")).toBeNull();
});

it("silently restores an authenticated Privy wallet on reload without showing a modal", async () => {
  const { savePrivySession, readPrivySession } = await import("../src/account");
  savePrivySession(config, config.recipient);
  const provider = {
    on: vi.fn(),
    removeListener: vi.fn(),
    request: async ({ method }: { method: string }) => {
      if (method === "eth_accounts") return [config.recipient];
      if (method === "eth_chainId") return LOCAL_CHAIN_ID;
      if (method === "eth_getBlockByNumber")
        return { hash: config.deploymentBlockHash };
      throw Error("Unexpected provider call: " + method);
    },
  };
  const wallet = {
    ...linked,
    switchChain: vi.fn(),
    getEthereumProvider: async () => provider,
  };
  sdk.useWallets.mockReturnValue({ ready: true, wallets: [wallet] });

  const finish = vi.fn();
  const close = vi.fn();
  const { unmount } = render(
    <PrivyAccess
      config={config}
      intent="restore"
      finish={finish}
      close={close}
    />,
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
  expect((finish.mock.calls[0][0] as Account).address).toBe(config.recipient);
  expect(close).not.toHaveBeenCalled();
  unmount();

  // If Privy session is no longer authenticated, clear saved session and close silently
  sdk.usePrivy.mockReturnValue({ ready: true, authenticated: false });
  const closeExpired = vi.fn();
  render(
    <PrivyAccess
      config={config}
      intent="restore"
      finish={vi.fn()}
      close={closeExpired}
    />,
  );
  await waitFor(() => expect(closeExpired).toHaveBeenCalledOnce());
  expect(readPrivySession(config)).toBeUndefined();
  sessionStorage.clear();
});
