// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ToleranceField } from "../../src/contributor/portfolio/controls/ToleranceField";

afterEach(cleanup);

it("keeps the redemption and conversion labels and percentages independent", () => {
  const redeem = vi.fn(),
    convert = vi.fn();
  render(
    <>
      <ToleranceField label="Quantity tolerance" value="1" onChange={redeem} />
      <ToleranceField
        label="Conversion tolerance"
        value="0.5"
        onChange={convert}
      />
    </>,
  );
  const quantity =
    screen.getByLabelText<HTMLSelectElement>("Quantity tolerance");
  const conversion = screen.getByLabelText<HTMLSelectElement>(
    "Conversion tolerance",
  );
  expect(quantity.value).toBe("1");
  expect(conversion.value).toBe("0.5");
  fireEvent.change(conversion, { target: { value: "2" } });
  expect(convert).toHaveBeenCalledWith("2");
  expect(redeem).not.toHaveBeenCalled();
});
