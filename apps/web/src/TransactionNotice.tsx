import type { Hex } from "viem";
import { MAINNET } from "./network/release";
import { CopyValue, explorerTxUrl, short } from "./ui";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CircleCheck, CircleAlert, ExternalLink, X } from "lucide-react";
import "./styles/transactionNotice.css";

type Tone = "success" | "attention";
type Notice = { message: string; tone: Tone; hash?: Hex };
type Notify = (message: string, tone?: Tone, hash?: Hex) => void;
const Notifications = createContext<Notify>(() => {});
export const useTransactionNotice = () => useContext(Notifications);
const lifetimeMs = 5000;

export function TransactionNotices({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<Notice>();
  const [paused, setPaused] = useState(false);
  const notify = useCallback<Notify>((message, tone = "success", hash) => {
    setPaused(false);
    setNotice({ message, tone, hash });
  }, []);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!notice) return;
    // A manual popover can appear above dialogs without taking focus.
    const element = panel.current;
    try {
      if (element?.showPopover && !element.matches(":popover-open"))
        element.showPopover();
    } catch {
      // Fall back to fixed positioning if the popover API rejects the call.
    }
    if (paused) return;
    const timer = window.setTimeout(() => setNotice(undefined), lifetimeMs);
    return () => window.clearTimeout(timer);
  }, [notice, paused]);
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
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null))
              setPaused(false);
          }}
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
                {MAINNET && (
                  <a
                    href={explorerTxUrl(notice.hash)}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={"View " + notice.hash + " on Elysium explorer"}
                  >
                    {short(notice.hash)}
                    <ExternalLink size={14} aria-hidden />
                  </a>
                )}
                <a
                  href={"#/transaction/" + notice.hash}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View transaction
                </a>
                <CopyValue
                  iconOnly={MAINNET}
                  label="transaction hash"
                  value={notice.hash}
                />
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
