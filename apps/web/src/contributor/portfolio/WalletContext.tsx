import { createContext, useContext, useState } from "react";
import type { Account } from "../../account";

type WalletSession = {
  account?: Account;
  session?: import("../../settlement/session").Session;
  setAccount: (account?: Account) => void;
};

export const WalletContext = createContext<WalletSession | undefined>(
  undefined,
);

export function usePortfolioWallet(): WalletSession {
  const shared = useContext(WalletContext);
  const [account, setAccount] = useState<Account>();
  return shared ?? { account, setAccount };
}
