import { createRoot } from "react-dom/client";
import { lazy, Suspense, useState, useSyncExternalStore } from "react";
import { isHash, type Hex } from "viem";
import { Brand } from "../site/Brand";
import {
  captureInvite,
  pendingInvite,
  subscribeInvite,
} from "../team/directory/link";
import "@fontsource/figtree/latin-400.css";
import "@fontsource/figtree/latin-600.css";
import "./pilot.css";

const Session = lazy(() => import("./session"));
const root = createRoot(document.getElementById("root")!);
captureInvite();
window.addEventListener("hashchange", captureInvite);
function Pilot({
  appId,
  origin,
  scope,
}: {
  appId: string;
  origin: string;
  scope: Hex;
}) {
  const invitation = useSyncExternalStore(subscribeInvite, pendingInvite);
  const [started, start] = useState(
    new URLSearchParams(location.search).has("privy_oauth_state"),
  );
  return (
    <main>
      <header>
        <Brand />
        <span>Team pilot</span>
      </header>
      <article>
        <h1>{invitation ? "Review your invitation" : "Team wallet setup"}</h1>
        <p>
          Confirm a receiving wallet or invite someone to your team. Payments
          are disabled in this pilot.
        </p>
        {origin !== location.origin ? (
          <a className="action" href={origin}>
            Open Payfold at payfold.heclab.xyz
          </a>
        ) : started ? (
          <Suspense fallback={<p role="status">Opening secure sign-in…</p>}>
            <Session appId={appId} scope={scope} />
          </Suspense>
        ) : (
          <>
            <button className="action" onClick={() => start(true)}>
              Continue with Privy
            </button>
            <small>
              Use the invited email or its Google account. Payfold will never
              ask for a wallet key.
            </small>
          </>
        )}
      </article>
    </main>
  );
}
fetch("/pilot.json", { cache: "no-store" })
  .then((r) => r.json())
  .then((data) => {
    if (
      !isHash(data.scope) ||
      data.origin !== "https://payfold.heclab.xyz" ||
      !data.appId
    )
      throw Error();
    root.render(<Pilot {...data} />);
  })
  .catch(() =>
    root.render(
      <main role="alert">
        Payfold is temporarily unavailable. Refresh to try again.
      </main>,
    ),
  );
