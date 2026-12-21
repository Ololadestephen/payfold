// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://127.0.0.1:5173/"}
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Invitation } from "../src/contributor/Invitation";
import { invoiceDefaults } from "../src/contributor/proposal";
import { loadConfig } from "../src/network/local";
import { config } from "./localFixture";

vi.mock("../src/network/local", async (original) => ({
  ...(await original<typeof import("../src/network/local")>()),
  loadConfig: vi.fn(),
}));
const token = "a".repeat(64);
const proposal = {
  email: "test@team.test",
  shares: "0.025",
  payer: config.payer,
  deploymentBlockHash: config.deploymentBlockHash,
};

beforeEach(() => {
  history.replaceState(null, "", "/#/invite/" + token);
  vi.mocked(loadConfig).mockReset().mockResolvedValue(config);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function reviewForm() {
  render(<Invitation token={token} />);
  fireEvent.change(screen.getByLabelText("Mailbox verification code"), {
    target: { value: "12345678" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review invitation" }));
}

it("hands over editable defaults without putting email or a credential in history state", async () => {
  const api = vi.fn(async () => Response.json(proposal));
  vi.stubGlobal("fetch", api);
  reviewForm();
  await screen.findByText(proposal.email);
  fireEvent.click(
    screen.getByRole("button", { name: "Accept and open editor" }),
  );
  await waitFor(() => expect(location.hash).toBe("#/create"));
  expect(history.state.invoiceProposal).toEqual({
    shares: proposal.shares,
    payer: proposal.payer,
    deploymentBlockHash: config.deploymentBlockHash,
  });
  expect(invoiceDefaults(config.deploymentBlockHash)).toEqual({
    shares: proposal.shares,
    payer: proposal.payer,
  });
  expect(invoiceDefaults(config.codeHash)).toBeUndefined();
});

it("checks the deployment again before accepting an invitation", async () => {
  const api = vi.fn(async () => Response.json(proposal));
  vi.stubGlobal("fetch", api);
  reviewForm();
  await screen.findByText(proposal.email);
  vi.mocked(loadConfig).mockResolvedValue({
    ...config,
    deploymentBlockHash: config.codeHash,
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Accept and open editor" }),
  );
  await screen.findByText("This invitation belongs to a previous fork.");
  expect(api).toHaveBeenCalledTimes(1);
  expect(location.hash).not.toBe("#/create");
});
