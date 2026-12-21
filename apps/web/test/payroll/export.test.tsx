// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { client } from "../../src/network/local";
import { compute } from "../../src/network/montra";
import { PayrollExport } from "../../src/team/PayrollExport";
import type { ReviewSnapshot } from "../../src/team/review";
import { config, openInvoice } from "../localFixture";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const snapshot: ReviewSnapshot = {
  block: 20n,
  blockHash: config.deploymentBlockHash,
  rows: [
    {
      id: 1n,
      status: "Verified payment",
      invoice: { ...openInvoice(compute), status: 1, paidBy: config.payer },
      receipt: {
        hash: config.deploymentBlockHash,
        blockHash: config.deploymentBlockHash,
        timestamp: 1_800_000_000n,
        logIndex: 3,
        amounts: [100n],
      },
    },
  ],
};

it("withholds downloads when the verified snapshot is no longer canonical", async () => {
  const getBlock = vi.spyOn(client, "getBlock");
  getBlock.mockRejectedValue(Error("Block disappeared"));
  render(<PayrollExport config={config} snapshot={snapshot} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Download verified payments CSV" }),
  );
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Refresh invoices",
  );
  expect(getBlock).toHaveBeenCalledWith({ blockNumber: 20n });
});

it("hides the export action when no invoice has verified evidence", () => {
  render(
    <PayrollExport
      config={config}
      snapshot={{ ...snapshot, rows: [{ id: 1n, status: "Unavailable" }] }}
    />,
  );
  expect(screen.queryByRole("button")).toBeNull();
});
