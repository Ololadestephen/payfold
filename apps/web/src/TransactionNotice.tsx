import type { Hex } from "viem";
import { CopyValue } from "./ui";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CircleCheck, CircleAlert, X } from "lucide-react";
import "./styles/transactionNotice.css";

type Tone = "success" | "attention";
type Notice = { message: string; tone: Tone; hash?: Hex };
type Notify = (message: string, tone?: Tone, hash?: Hex) => void;
const Notifications = createContext<Notify>(() => {});
export const useTransactionNotice = () => useContext(Notifications);
const lifetimeMs = 5000;

export function TransactionNotices({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<Notice>();
  const notify = useCallback<Notify>(
    (message, tone = "success", hash) => setNotice({ message, tone, hash }),
    [],
  );
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!notice) return;
    // A manual popover can appear above the purchase dialog without taking focus.
    const element = panel.current;
    if (element?.showPopover && !element.matches(":popover-open"))
      element.showPopover();
    const timer = window.setTimeout(() => setNotice(undefined), lifetimeMs);
    return () => window.clearTimeout(timer);
  }, [notice]);
  return (
    <Notifications.Provider value={notify}>
      {children}
      {notice && (
        <div
          className="txNotice"
          ref={panel}
          popover={
            typeof HTMLElement.prototype.showPopover === "function"
              ? "manual"
              : undefined
          }
          data-tone={notice.tone}
        >
          {notice.tone === "success" ? (
            <CircleCheck aria-hidden />
          ) : (
            <CircleAlert aria-hidden />
          )}
          <div>
            <strong role="status" aria-atomic="true">
              {notice.message}
            </strong>
            {notice.hash && (
              <div className="txLinks">
                <a
                  href={"#/transaction/" + notice.hash}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View transaction
                </a>
                <CopyValue label="transaction hash" value={notice.hash} />
              </div>
            )}
          </div>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setNotice(undefined)}
          >
            <X size={18} aria-hidden />
          </button>
        </div>
      )}
    </Notifications.Provider>
  );
}
