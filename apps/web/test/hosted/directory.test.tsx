// @vitest-environment jsdom
import { it, vi, expect, afterEach } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { Directory } from "../../src/hosted/directory";
import {
  captureInvite,
  dismissInvite,
  pendingInvite,
} from "../../src/team/directory/link";
import { config } from "../localFixture";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  dismissInvite();
  history.replaceState(null, "", "/");
});
function setup() {
  const calls: string[] = [];
  const account = {
    address: config.recipient,
    team: { identityToken: async () => "test", signInvitation: vi.fn() },
  };
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    const { action } = JSON.parse(String(init.body));
    calls.push(action);
    return Response.json(
      action === "review"
        ? { shares: "0.1", payer: config.payer }
        : { sent: [], received: [], canInvite: false },
    );
  });
  render(<Directory account={account} scope={config.deploymentBlockHash} />);
  return { calls, account };
}
it("keeps a non-treasury member out of the send form", async () => {
  setup();
  await screen.findByText("Your team");
  expect(screen.queryByLabelText("Recipient email")).toBeNull();
});
it("opens an invitation and confirms only the wallet", async () => {
  history.replaceState(null, "", "/#/join/" + "f".repeat(64));
  captureInvite();
  const { calls, account } = setup();
  fireEvent.click(await screen.findByText("Confirm receiving wallet"));
  await waitFor(() => expect(calls).toEqual(["review", "accept", "list"]));
  expect(account.team.signInvitation).not.toHaveBeenCalled();
  expect(pendingInvite()).toBeUndefined();
});
