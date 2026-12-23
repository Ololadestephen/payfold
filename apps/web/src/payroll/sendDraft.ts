import type { AmountMode } from "./destination";

export type SendDraft = {
  recipient: string;
  amount: string;
  mode: AmountMode;
  giftEnabled: boolean;
  giftText: string;
};

const key = "payfold:send-draft";
const lifetime = 10 * 60_000;
export const googleRedirectEvent = "payfold:google-redirect";
let resumed: { scope: string; draft: SendDraft; expires: number } | undefined;

// Only an explicit Google redirect needs persistence. Never store a quote,
// resolved email wallet, approval, signature, or anything that can submit.
export function stashDraft(scope: string, draft: SendDraft) {
  try {
    sessionStorage.removeItem(key);
    if (!draft.recipient && !draft.amount && !draft.giftEnabled) return;
    sessionStorage.setItem(
      key,
      JSON.stringify({ scope, draft, expires: Date.now() + lifetime }),
    );
  } catch {
    /* Browser storage is optional. */
  }
}

export function restoreDraft(googleReturn: boolean) {
  resumed = undefined;
  try {
    const raw = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    if (!raw || !googleReturn || raw.length > 4096) return false;
    const { scope, draft, expires } = JSON.parse(raw);
    if (
      typeof scope !== "string" ||
      !Number.isSafeInteger(expires) ||
      expires <= Date.now() ||
      expires > Date.now() + lifetime ||
      typeof draft.recipient !== "string" ||
      draft.recipient.length > 254 ||
      typeof draft.amount !== "string" ||
      !["USD", "Compute"].includes(draft.mode) ||
      typeof draft.giftEnabled !== "boolean" ||
      typeof draft.giftText !== "string"
    )
      return false;
    resumed = { scope, draft, expires };
    return true;
  } catch {
    return false;
  }
}

export function takeDraft(scope: string): SendDraft | undefined {
  const saved = resumed;
  resumed = undefined;
  return saved?.scope === scope && saved.expires > Date.now()
    ? saved.draft
    : undefined;
}
