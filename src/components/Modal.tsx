import { ReactNode, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";

/**
 * Dialog on desktop, bottom sheet on phones. Escape or a tap on the backdrop closes it.
 * `footer` stays pinned at the bottom while the content scrolls, so the main action is always reachable.
 */
export default function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  // Rendered at the top of the page, not inside the screen that opened it: a page transition creates its own stacking
  // layer, which would otherwise trap the dialog underneath the tab bar and the add button.
  return createPortal(
    <div role="presentation" className="backdrop-in fixed inset-0 z-50 flex items-end justify-center overscroll-contain bg-black/70 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="dialog-in glass-strong flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl sm:max-w-md sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="shrink-0 px-5 pt-3 sm:pt-5">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20 sm:hidden" aria-hidden="true" />
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id={titleId} className="min-w-0 truncate text-lg font-bold tracking-tight">{title}</h2>
            <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 grid size-10 shrink-0 place-items-center rounded-full text-mute transition hover:bg-white/10 hover:text-text">✕</button>
          </div>
        </div>
        <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 ${footer ? "pb-4" : "pb-[calc(1.25rem+env(safe-area-inset-bottom))]"}`}>{children}</div>
        {footer && <div className="shrink-0 border-t border-white/10 bg-black/20 px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
