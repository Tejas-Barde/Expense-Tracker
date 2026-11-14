import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/** A small "i" that opens a short explanation. Keeps definitions one tap away instead of cluttering the screen. */
export default function InfoTip({ children, label = "More information", align = "left" }: { children: ReactNode; label?: string; align?: "left" | "right" | "center" }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | TouchEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) { if (event.key === "Escape") setOpen(false); return; }
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close); document.addEventListener("touchstart", close); document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("touchstart", close); document.removeEventListener("keydown", close); };
  }, [open]);
  const position = align === "right" ? "right-0" : align === "center" ? "left-1/2 -translate-x-1/2" : "left-0";
  return (
    <span ref={box} className="relative inline-flex align-middle">
      <button type="button" aria-label={label} aria-expanded={open} aria-controls={id} onClick={(event) => { event.stopPropagation(); setOpen((value) => !value); }}
        className="grid size-5 place-items-center rounded-full border border-white/15 text-[11px] font-semibold leading-none text-mute transition hover:border-accent/60 hover:text-accent">i</button>
      {open && <span id={id} role="tooltip" className={`expand-in glass-strong absolute top-full z-30 mt-2 w-64 max-w-[78vw] rounded-xl p-3 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-text ${position}`}>{children}</span>}
    </span>
  );
}
