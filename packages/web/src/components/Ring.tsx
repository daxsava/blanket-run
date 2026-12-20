import type { ReactNode } from 'react';

/** A circular progress ring with content in the middle (countdowns, urgency scores). */
export function Ring({
  value,
  size = 96,
  stroke = 8,
  tone = 'ember',
  children,
}: {
  value: number; // 0..1
  size?: number;
  stroke?: number;
  tone?: 'ember' | 'frost' | 'danger' | 'ok';
  children?: ReactNode;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <span className={`ring ring-${tone}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-track" strokeWidth={stroke} fill="none" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          className="ring-fill"
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - v)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="ring-body">{children}</span>
    </span>
  );
}
