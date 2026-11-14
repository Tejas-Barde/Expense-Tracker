import { useState, type Ref } from "react";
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
}

/**
 * Money field: a rupee prefix, grouped digits when idle, a calculator ("250+120" shows "= ₹370"), and optional one-tap
 * additions. The value it reports is always the plain text the user typed, so callers parse it with evaluateAmount.
 */
export default function AmountInput({ value, onChange, placeholder = "0", invalid, autoFocus, ariaLabel, quick, inputRef, size = "md", noPreview, className = "" }: Props) {
  const [focused, setFocused] = useState(false);
  const result = evaluateAmount(value);
  const isSum = result !== null && /[+\-*/x×÷]/i.test(value.replace(/^\s*-/, ""));
  const add = (amount: number) => onChange(String(round2((result ?? 0) + amount)));
  return (
    <div className={className}>
      <div className="relative">
        <span aria-hidden="true" className={`pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute ${size === "lg" ? "text-xl" : ""}`}>₹</span>
        <input ref={inputRef} className={`input num ${size === "lg" ? "!min-h-14 !text-[1.6rem] font-bold tracking-tight" : ""}`} style={{ paddingLeft: size === "lg" ? "2.4rem" : "2.1rem", paddingRight: isSum && !noPreview ? "6.75rem" : undefined }}
          type="text" inputMode="decimal" autoComplete="off" placeholder={placeholder} aria-label={ariaLabel} aria-invalid={invalid || undefined} autoFocus={autoFocus}
          value={focused ? value : groupIndian(value)} onChange={(event) => onChange(event.target.value)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
        {isSum && !noPreview && <span className="expand-in pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-accent/15 px-2.5 py-1 text-xs font-semibold text-accent num">= {money(result)}</span>}
      </div>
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
