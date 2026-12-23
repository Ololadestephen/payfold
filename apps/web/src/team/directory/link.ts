const key = "payfold:join";
let memory: string | undefined;
export function pendingInvite() {
  try {
    return memory ?? sessionStorage.getItem(key) ?? undefined;
  } catch {
    return memory;
  }
}
export function captureInvite() {
  const match = /^#\/join\/((?:team-)?[a-f0-9]{64})$/.exec(location.hash);
  const paid = /^#\/paid\/(0x[a-f0-9]{64})$/.exec(location.hash);
  if (!match && !paid) return;
  memory = (paid ?? match)![1];
  history.replaceState(
    null,
    "",
    location.pathname + location.search + "#/team",
  );
  try {
    sessionStorage.setItem(key, memory);
  } catch {
    /* In-memory review remains available. */
  }
  window.dispatchEvent(new Event("payfold:invite"));
}
export function dismissInvite() {
  memory = undefined;
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* Storage disabled. */
  }
  window.dispatchEvent(new Event("payfold:invite"));
}
export function subscribeInvite(change: () => void) {
  window.addEventListener("payfold:invite", change);
  return () => window.removeEventListener("payfold:invite", change);
}
