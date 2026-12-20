// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CopyValue, Delivery } from "../src/ui";

const initialClipboard = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  if (initialClipboard)
    Object.defineProperty(navigator, "clipboard", initialClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

it("labels estimates and confirms mixed-decimal delivery quantities precisely", () => {
  const floors = [99n, 99n, 99n, 99n];
  const values = [100n, 98n, 100n, 99n];
  const { rerender } = render(
    <Delivery kind="estimate" floors={floors} values={values} block={101n} />,
  );
  expect(
    screen.getByRole("columnheader", { name: "Estimated now" }),
  ).toBeDefined();
  const row = within(screen.getByRole("row", { name: /EQANT/ }));
  expect(row.getByText("0.00000099")).toBeDefined();
  expect(row.getByText("Short by 0.00000001")).toBeDefined();
  rerender(
    <Delivery kind="settlement" floors={floors} values={floors} block={102n} />,
  );
  expect(
    screen.getByRole("columnheader", { name: "Actually received" }),
  ).toBeDefined();
  expect(screen.queryByText(/Short by/)).toBeNull();
});

it.each([
  { failure: false, message: "Copied" },
  { failure: true, message: "Select to copy" },
])(
  "copies the full amount even if it is truncated visually ($message)",
  async ({ failure, message }) => {
    const value = "0x0000000000000000000000000000000000000002";
    const writeText = failure
      ? vi.fn().mockRejectedValue(Error("Denied"))
      : vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(<CopyValue value={value} label="recipient" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy recipient" }));
    expect(writeText).toHaveBeenCalledWith(value);
    expect(await screen.findByText(message)).toBeDefined();
  },
);

it("keeps the latest copy feedback visible for its own timeout", async () => {
  vi.useFakeTimers();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(Error("Denied")),
    },
  });
  render(<CopyValue value="test invoice" label="invoice" />);
  const copy = screen.getByRole("button", { name: "Copy invoice" });
  await act(async () => {
    fireEvent.click(copy);
  });
  expect(screen.getByText("Copied")).toBeDefined();
  act(() => vi.advanceTimersByTime(1000));
  await act(async () => {
    fireEvent.click(copy);
  });
  act(() => vi.advanceTimersByTime(1200));
  expect(screen.getByText("Select to copy")).toBeDefined();
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.queryByText("Select to copy")).toBeNull();
});

it("uses prior and new minimums for a replacement without depicting either as actual delivery", () => {
  render(
    <Delivery
      kind="replacement"
      previous={[100n, 100n, 100n, 100n]}
      floors={[80n, 80n, 80n, 80n]}
      block={101n}
    />,
  );
  expect(
    screen.getByRole("columnheader", { name: "Previous minimum" }),
  ).toBeDefined();
  expect(
    screen.getByRole("columnheader", { name: "New minimum" }),
  ).toBeDefined();
  const row = within(screen.getByRole("row", { name: /EQANT/ }));
  expect(row.getByText("0.000001")).toBeDefined();
  expect(row.getByText("0.0000008")).toBeDefined();
  expect(screen.queryByText(/Short by/)).toBeNull();
});
