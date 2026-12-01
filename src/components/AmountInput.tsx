import { useRef, useState, type MutableRefObject, type Ref } from "react";
import { evaluateAmount, money, round2 } from "../lib/utils";

/** 1234567.5 typed as "1234567.5" is shown as "12,34,567.5" (Indian grouping) while the field is not being edited. */
export function groupIndian(text: string) {
  const match = /^(\d+)(\.\d*)?$/.exec(text.trim());
  if (!match) return text;
  return new Intl.NumberFormat("en-IN").format(Number(match[1])) + (match[2] ?? "");
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  invalid?: boolean;
  autoFocus?: boolean;
  ariaLabel?: string;
  /** One-tap additions shown under the field, e.g. [100, 500, 1000]. */
  quick?: number[];
  inputRef?: Ref<HTMLInputElement>;
  size?: "md" | "lg";
  /** Hide the "= ₹370" preview when a sum is typed. */
  noPreview?: boolean;
  className?: string;
  /** Show the + − × ÷ keys. Phone number pads have none. Defaults to always on for the large field, and while typing otherwise. */
  keys?: boolean;
}

const OPERATORS = ["+", "-", "×", "÷"] as const;
const OP_LABEL: Record<string, string> = { "+": "+", "-": "−", "×": "×", "÷": "÷" };
const OP_NAME: Record<string, string> = { "+": "Plus", "-": "Minus", "×": "Times", "÷": "Divided by" };

/**
 * Money field: a rupee prefix, grouped digits when idle, a calculator ("250+120" shows "= ₹370"), and optional one-tap
 * additions. The value it reports is always the plain text the user typed, so callers parse it with evaluateAmount.
 */
export default function AmountInput({ value, onChange, placeholder = "0", invalid, autoFocus, ariaLabel, quick, inputRef, size = "md", noPreview, className = "", keys }: Props) {
  const [focused, setFocused] = useState(false);
  const result = evaluateAmount(value);
  const isSum = result !== null && /[+\-*/x×÷]/i.test(value.replace(/^\s*-/, ""));
  const add = (amount: number) => onChange(String(round2((result ?? 0) + amount)));
  const inner = useRef<HTMLInputElement | null>(null);
  const setRef = (element: HTMLInputElement | null) => {
    inner.current = element;
    if (typeof inputRef === "function") inputRef(element);
    else if (inputRef) (inputRef as MutableRefObject<HTMLInputElement | null>).current = element;
  };
  const showKeys = keys ?? (size === "lg" || focused);
  /** Types an operator at the cursor. A second operator in a row replaces the first, and nothing happens before a number. */
  const insertOperator = (op: string) => {
    const element = inner.current;
    const active = !!element && document.activeElement === element;
    const start = active ? element!.selectionStart ?? value.length : value.length;
    const end = active ? element!.selectionEnd ?? value.length : value.length;
    let before = value.slice(0, start);
    const after = value.slice(end);
    if (/[+\-×÷*/]\s*$/.test(before)) before = before.replace(/\s*[+\-×÷*/]\s*$/, "");
    if (!/\d$/.test(before.trim())) return;
    onChange(`${before}${op}${after}`);
    const caret = before.length + 1;
    requestAnimationFrame(() => { element?.focus(); element?.setSelectionRange(caret, caret); });
  };
  const equals = () => { if (isSum && result !== null) { onChange(String(result)); requestAnimationFrame(() => inner.current?.focus()); } };
  return (
    <div className={className}>
      <div className="relative">
        <span aria-hidden="true" className={`pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute ${size === "lg" ? "text-xl" : ""}`}>₹</span>
        <input ref={setRef} className={`input num ${size === "lg" ? "!min-h-14 !text-[1.6rem] font-bold tracking-tight" : ""}`} style={{ paddingLeft: size === "lg" ? "2.4rem" : "2.1rem", paddingRight: isSum && !noPreview ? "6.75rem" : undefined }}
          type="text" inputMode="decimal" autoComplete="off" placeholder={placeholder} aria-label={ariaLabel} aria-invalid={invalid || undefined} autoFocus={autoFocus}
          value={focused ? value : groupIndian(value)} onChange={(event) => onChange(event.target.value)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
        {isSum && !noPreview && <span className="expand-in pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-accent/15 px-2.5 py-1 text-xs font-semibold text-accent num">= {money(result)}</span>}
      </div>
      {showKeys && (
        // Pointer-down is cancelled so the field keeps focus and the number pad stays open while a sum is built.
        <div className="mt-2 grid grid-cols-5 gap-2" role="group" aria-label="Calculator keys">
          {OPERATORS.map((op) => (
            <button key={op} type="button" aria-label={OP_NAME[op]} className="chip min-h-11 rounded-xl border border-line bg-white/5 text-lg font-semibold text-text hover:border-accent/50"
              onPointerDown={(event) => event.preventDefault()} onClick={() => insertOperator(op)}>{OP_LABEL[op]}</button>
          ))}
          <button type="button" aria-label="Calculate" disabled={!isSum} className="chip min-h-11 rounded-xl border border-accent/40 bg-accent/10 text-lg font-bold text-accent disabled:opacity-30"
            onPointerDown={(event) => event.preventDefault()} onClick={equals}>=</button>
        </div>
      )}
      {quick && quick.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {quick.map((amount) => (
            <button key={amount} type="button" className="chip min-h-9 rounded-full border border-line bg-white/5 px-3 text-xs font-medium text-mute hover:border-accent/50 hover:text-text" onClick={() => add(amount)}>+{groupIndian(String(amount))}</button>
          ))}
        </div>
      )}
    </div>
  );
}
