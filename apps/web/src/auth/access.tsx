import { restoreDraft } from "../payroll/sendDraft";
import { pendingInvite } from "../team/directory/link";
import { Component, lazy, Suspense, type ReactNode } from "react";
import type { Account } from "../account";
import type { Config } from "../network/local";
import { Modal } from "../ui";

const Hosted = lazy(() => import("./PrivyAccess"));
export const appId = import.meta.env.VITE_PRIVY_APP_ID?.trim();
export type LoginMethod = "email" | "google";
export type Intent = LoginMethod | "return" | "manage" | "restore";
export type AccessProps = {
  config: Config;
  intent?: Intent;
  connected?: Account;
  finish: (account?: Account) => void;
  close: () => void;
};

export function returningFromGoogle(id = appId) {
  const params = new URLSearchParams(location.search);
  return (
    !!id &&
    params.has("privy_oauth_state") &&
    params.get("privy_oauth_provider") === "google"
  );
}

export function resumeGoogleRoute(id = appId) {
  // Keep callback parameters intact until Privy validates them and cleans up the URL.
  const google = returningFromGoogle(id);
  const send = restoreDraft(
    google &&
      !pendingInvite() &&
      (!location.hash || location.hash === "#/send"),
  );
  if (location.pathname === "/" && !location.hash && google) {
    history.replaceState(
      history.state,
      "",
      location.pathname +
        location.search +
        (pendingInvite() ? "#/team" : send ? "#/send" : "#/dashboard"),
    );
  }
}

export function LoadingAccess({ close }: { close: () => void }) {
  return (
    <Modal title="Connecting to Privy" onClose={close}>
      <p role="status">Opening secure sign-in…</p>
      <button className="outline" onClick={close}>
        Cancel
      </button>
    </Modal>
  );
}

class AccessBoundary extends Component<{
  children: ReactNode;
  reset: () => void;
}> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Modal title="Sign-in unavailable" onClose={this.props.reset}>
        <p role="alert">
          We couldn’t open Privy. Try again or connect a browser wallet.
        </p>
        <button className="outline" onClick={this.props.reset}>
          Back to Payfold
        </button>
      </Modal>
    );
  }
}
export function Access(props: AccessProps) {
  return (
    <AccessBoundary reset={() => props.finish()}>
      <Suspense
        fallback={
          props.intent === "restore" ? null : (
            <LoadingAccess close={props.close} />
          )
        }
      >
        <Hosted {...props} />
      </Suspense>
    </AccessBoundary>
  );
}
