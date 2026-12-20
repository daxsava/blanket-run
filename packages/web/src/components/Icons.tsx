/** Hand-drawn line icons, so the app looks the same on every phone (emoji differ per OS). */
import type { ItemType } from '../lib/types';

type P = { size?: number; className?: string };
const base = (size = 22) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
});

export const Logo = ({ size = 28 }: P) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
    <defs>
      <linearGradient id="lg-ember" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ffc15e" />
        <stop offset="1" stopColor="#ff5e3a" />
      </linearGradient>
    </defs>
    <rect width="32" height="32" rx="9" fill="url(#lg-ember)" />
    {/* a folded blanket with a little flame of warmth */}
    <path d="M8 19.5h16M8 23h16M9.5 16h13a1.5 1.5 0 0 1 1.5 1.5V24a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 8 24v-6.5A1.5 1.5 0 0 1 9.5 16Z" stroke="#2a1205" strokeWidth="1.8" fill="none" strokeLinecap="round" />
    <path d="M16 6.5c2.2 2 3.2 3.6 3.2 5.2a3.2 3.2 0 0 1-6.4 0c0-.9.4-1.8 1.2-2.6.2 1 .8 1.6 1.4 1.6-.4-1.6 0-3 .6-4.2Z" fill="#2a1205" />
  </svg>
);

export const BlanketIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5V16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" />
    <path d="M4 11h16M4 14.5h16" />
    <path d="M7 18v1.5M10 18v1.5M13 18v1.5M16 18v1.5" />
  </svg>
);

export const KidsBlanketIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M5 8.5A1.5 1.5 0 0 1 6.5 7h11A1.5 1.5 0 0 1 19 8.5V16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2Z" />
    <path d="m12 9.6.9 1.8 2 .3-1.45 1.4.35 2-1.8-.95-1.8.95.35-2-1.45-1.4 2-.3Z" />
  </svg>
);

export const JacketIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M9 4h6l1.5 2L20 7.5V20h-3.5v-8M9 4 7.5 6 4 7.5V20h3.5v-8" />
    <path d="M9 4 12 8l3-4M12 8v12M7.5 20h9" />
  </svg>
);

export const KidsJacketIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M9.5 6h5l1.2 1.5L18.5 9v10h-2.8v-6M9.5 6 8.3 7.5 5.5 9v10h2.8v-6" />
    <path d="M9.5 6 12 9.2 14.5 6M12 9.2V19M8.3 19h7.4" />
    <circle cx="12" cy="3.6" r="1.1" />
  </svg>
);

export function ItemIcon({ type, size }: { type: ItemType; size?: number }) {
  const C = { BLANKET_ADULT: BlanketIcon, BLANKET_KIDS: KidsBlanketIcon, JACKET_ADULT: JacketIcon, JACKET_KIDS: KidsJacketIcon }[type];
  return <C size={size} />;
}

/** A coloured tile per item family, so the eye can sort the list without reading. */
export function ItemTile({ type, size = 22 }: { type: ItemType; size?: number }) {
  return (
    <span className={`tile tile-${type.toLowerCase()}`} style={{ width: size + 20, height: size + 20, borderRadius: Math.round((size + 20) * 0.31) }} aria-hidden>
      <ItemIcon type={type} size={size} />
    </span>
  );
}

export const BoxIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z" />
    <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
  </svg>
);

export const HomeIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M4 11 12 4l8 7v8.5a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 19.5Z" />
    <path d="M10 21v-5.5h4V21" />
  </svg>
);

export const RouteIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <circle cx="6" cy="18" r="2.2" />
    <circle cx="18" cy="6" r="2.2" />
    <path d="M8.2 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.8" strokeDasharray="0.1 3.2" strokeWidth="2.2" />
  </svg>
);

export const ThermoIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M10 13.5V5a2 2 0 1 1 4 0v8.5a4 4 0 1 1-4 0Z" />
    <path d="M12 9v7" />
  </svg>
);

export const PeopleIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <circle cx="9" cy="8" r="3" />
    <path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 5.2a3 3 0 0 1 0 5.6M17.5 13.6A5.5 5.5 0 0 1 20.5 19" />
  </svg>
);

export const ClockIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);

export const PinIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" />
    <circle cx="12" cy="10" r="2.3" />
  </svg>
);

export const BoltIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M13 3 5 13.5h6L10 21l8-10.5h-6Z" />
  </svg>
);

export const ShieldIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M12 3 5 6v5.5c0 4.4 3 8 7 9.5 4-1.5 7-5.1 7-9.5V6Z" />
    <path d="m9 12 2.2 2.2L15.5 10" />
  </svg>
);

export const CrownIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="m4 8 4 4 4-6 4 6 4-4-1.5 10h-13Z" />
  </svg>
);

export const ArrowIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

export const SnowflakeIcon = ({ size, className }: P) => (
  <svg {...base(size)} className={className}>
    <path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5" />
  </svg>
);
