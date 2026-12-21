// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePortfolioAction } from "../../src/contributor/portfolio/controls/usePortfolioAction";

afterEach(cleanup);

it("accepts only one portfolio request per pending action and permits review after failure", async () => {
  const { result } = renderHook(usePortfolioAction);
  const action = vi
    .fn()
    .mockRejectedValueOnce(Error("Check the wallet."))
    .mockResolvedValueOnce(undefined);
  await act(async () => {
    await Promise.all([result.current.run(action), result.current.run(action)]);
  });
  expect(action).toHaveBeenCalledTimes(1);
  expect(result.current.error).toBeTruthy();
  expect(result.current.busy).toBe(false);
  await act(() => result.current.run(action));
  expect(action).toHaveBeenCalledTimes(2);
  expect(result.current.error).toBe("");
});
