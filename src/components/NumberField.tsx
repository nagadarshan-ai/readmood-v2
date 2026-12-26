import React, { useEffect, useRef, useState } from 'react';
import { clampInt } from '../../shared/limits.ts';

interface NumberFieldProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'min' | 'max' | 'step'> {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max: number;
  /** How far the up and down arrow keys move. */
  step?: number;
  /** What the reader sees when they go past `max`. */
  limitMessage: string;
  /** Show the limit message elsewhere instead of under the field; null when it no longer applies. */
  onLimit?: (message: string | null) => void;
}

/**
 * A whole-number box that can't hold more than `max`. It accepts digits only (a
 * number input also takes "e", "-" and any length), drops leading zeros, and can be
 * emptied while typing: `min` comes back when the reader leaves it.
 */
export const NumberField: React.FC<NumberFieldProps> = ({
  value,
  onChange,
  min = 0,
  max,
  step = 1,
  limitMessage,
  onLimit,
  onBlur,
  onKeyDown,
  ...props
}) => {
  const [text, setText] = useState(String(value));
  const [overLimit, setOverLimit] = useState(false);
  /** The last value this field reported, to tell the reader's typing from outside changes. */
  const reported = useRef(value);

  useEffect(() => {
    if (value !== reported.current) {
      reported.current = value;
      setText(String(value));
      setOverLimit(false);
    }
  }, [value]);

  const showLimit = (over: boolean) => {
    setOverLimit(over);
    onLimit?.(over ? limitMessage : null);
  };

  const report = (next: number) => {
    reported.current = next;
    onChange(next);
  };

  // The limit can drop while the field is open, e.g. when a shorter book is picked.
  useEffect(() => {
    if (value > max) onChange(max);
  }, [value, max, onChange]);

  const handleChange = (raw: string) => {
    const digits = raw.replace(/,/g, '').match(/\d+/)?.[0] ?? '';
    const typed = digits ? Number(digits) : min;
    const over = typed > max;
    setText(digits ? String(Math.min(typed, max)) : '');
    report(clampInt(typed, min, max));
    showLimit(over);
  };

  return (
    <>
      <input
        {...props}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        role="spinbutton"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          const next = clampInt(value + (e.key === 'ArrowUp' ? step : -step), min, max);
          setText(String(next));
          report(next);
          showLimit(false);
        }}
        onBlur={(e) => {
          setText(String(value));
          showLimit(false);
          onBlur?.(e);
        }}
      />
      {overLimit && !onLimit && (
        <p role="status" className="mt-1 text-[11px] text-[#B8472C]">
          {limitMessage}
        </p>
      )}
    </>
  );
};
