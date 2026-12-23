// Browser-only fixture. Playwright intercepts every request, including /api/team.
import { createRoot } from "react-dom/client";
import { useSyncExternalStore } from "react";
import { config } from "../localFixture";
import "../../src/styles/index.css";
import "../../src/team/team.css";
import { TeamDirectory } from "../../src/team/directory/TeamDirectory";
import { TeamInvitation } from "../../src/team/directory/TeamInvitation";
import {
  captureInvite,
  pendingInvite,
  subscribeInvite,
} from "../../src/team/directory/link";
import { WalletContext } from "../../src/contributor/portfolio/WalletContext";
import type { Account } from "../../src/account";

captureInvite();
const address = location.search === "?member" ? config.recipient : config.payer;
const account = {
  address,
  team: { identityToken: async () => address },
} as unknown as Account;
function Fixture() {
  const token = useSyncExternalStore(subscribeInvite, pendingInvite);
  return (
    <main className="team">
      <WalletContext.Provider value={{ account, setAccount: () => {} }}>
        {token ? (
          <TeamInvitation
            {...{ account, config, token }}
            manage={() => {}}
            disabled={false}
          />
        ) : (
          <TeamDirectory config={config} />
        )}
      </WalletContext.Provider>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
