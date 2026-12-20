// @vitest-environment jsdom
import {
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
  if (initialClipboard)
    Object.defineProperty(navigator, "clipboard", initialClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

it("labels estimates and confirms mixed-decimal delivery quantities precisely", () => {
  const floors = [99n, 99n, 99n, 99n];
  const values = [100n, 98n, 100n, 99n];
  const { rerender } = render(
    <Delivery floors={floors} values={values} block={101n} />,
  );
  expect(
    screen.getByRole("columnheader", { name: "Estimated now" }),
  ).toBeDefined();
  const row = within(screen.getByRole("row", { name: /EQANT/ }));
  expect(row.getByText("0.00000099")).toBeDefined();
  expect(row.getByText("Short by 0.00000001")).toBeDefined();
  rerender(<Delivery floors={floors} values={floors} block={102n} paid />);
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
