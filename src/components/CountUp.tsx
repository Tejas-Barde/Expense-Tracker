import { useEffect, useRef, useState } from "react";
import { money } from "../lib/utils";

/** A number that glides to its new value instead of jumping. Ends on the exact value; skipped for reduced-motion users. */
export default function CountUp({ value, format = money, className = "" }: { value: number; format?: (n: number) => string; className?: string }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce || from.current === value) { from.current = value; setShown(value); return; }
    const start = performance.now(), begin = from.current, duration = 650;
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(t === 1 ? value : begin + (value - begin) * eased);
      if (t < 1) frame = requestAnimationFrame(tick); else from.current = value;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <span className={`num ${className}`}>{format(shown)}</span>;
}
