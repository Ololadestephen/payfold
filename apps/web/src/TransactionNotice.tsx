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
type Notice = { message: string; tone: Tone };
type Notify = (message: string, tone?: Tone) => void;
const Notifications = createContext<Notify>(() => {});
export const useTransactionNotice = () => useContext(Notifications);
const lifetimeMs = 5000;

export function TransactionNotices({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<Notice>();
  const notify = useCallback<Notify>(
    (message, tone = "success") => setNotice({ message, tone }),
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
          <strong role="status" aria-atomic="true">
            {notice.message}
          </strong>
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
