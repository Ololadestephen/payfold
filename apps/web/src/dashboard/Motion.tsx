import { useEffect, useRef, type ReactNode } from "react";

// Lightweight adaptations of React Bits CountUp and AnimatedContent.
// Only count records. Financial figures are always rendered in full.
// See /react-bits-license.txt.
export function CountUp({ count }: { count: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (
      !node ||
      count < 2 ||
      !window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches
    )
      return;
    const start = performance.now();
    let frame: number;
    const tick = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - start) / 320));
      node.textContent = String(Math.round(count * progress));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [count]);
  return (
    <>
      <span aria-hidden="true" ref={ref}>
        {count}
      </span>
      <span className="srOnly">{count}</span>
    </>
  );
}

export function AnimatedContent({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (
      !el ||
      !window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches
    )
      return;
    const animation = el.animate?.(
      [
        { transform: "translateY(5px)", opacity: 0.85 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 210, easing: "ease-out" },
    );
    return () => animation?.cancel();
  }, []);
  return (
    <div className="dashboardPage" ref={ref}>
      {children}
    </div>
  );
}
