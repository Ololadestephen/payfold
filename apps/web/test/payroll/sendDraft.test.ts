// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { resumeGoogleRoute } from "../../src/auth/access";
import {
  stashDraft,
  takeDraft,
  restoreDraft,
} from "../../src/payroll/sendDraft";

const draft = {
  recipient: "worker@example.com",
  amount: "0.01",
  mode: "Compute",
  giftEnabled: false,
  giftText: "",
} as const;
afterEach(() => {
  vi.useRealTimers();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
});
it("restores an unsigned tab draft only once after the Google callback", () => {
  stashDraft("a", draft);
  history.replaceState(
    null,
    "",
    "/?privy_oauth_provider=google&privy_oauth_state=example",
  );
  resumeGoogleRoute("public-id");
  expect(location.hash).toBe("#/send");
  expect(location.href).not.toContain("worker");
  expect(sessionStorage.length).toBe(0);
  expect(takeDraft("a")).toEqual(draft);
  expect(takeDraft("a")).toBeUndefined();
});
it("drops ordinary reloads, expired drafts and other deployments", () => {
  stashDraft("a", draft);
  expect(restoreDraft(false)).toBe(false);
  expect(takeDraft("a")).toBeUndefined();
  stashDraft("a", draft);
  restoreDraft(true);
  expect(takeDraft("b")).toBeUndefined();
  vi.useFakeTimers();
  stashDraft("a", draft);
  vi.advanceTimersByTime(601000);
  expect(restoreDraft(true)).toBe(false);
  expect(takeDraft("a")).toBeUndefined();
});
