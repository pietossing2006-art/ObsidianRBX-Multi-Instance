import React, { useId } from "react";

interface IconProps {
  className?: string;
}

/** Custom faceted ObsidianRBX isometric diamond emblem (pure vector SVG, theme-driven). */
export const ObsidianLogoSvg: React.FC<IconProps> = ({ className = "w-6 h-6" }) => {
  const uid = useId();
  const gradId = `orb-logo-grad-${uid}`;
  const facetId = `orb-logo-facet-${uid}`;
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--accent-text)" />
          <stop offset="48%" stopColor="var(--accent-primary)" />
          <stop offset="100%" stopColor="var(--accent-secondary)" />
        </linearGradient>
        <linearGradient id={facetId} x1="16" y1="12" x2="48" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.45" />
          <stop offset="100%" stopColor="var(--accent-primary)" stopOpacity="0.2" />
        </linearGradient>
      </defs>
      {/* Tilted faceted obsidian square */}
      <path
        d="M25.6 7.4L56.6 15.7L48.3 46.7L38.4 56.6L7.4 48.3L15.7 17.3L25.6 7.4Z"
        fill={`url(#${gradId})`}
      />
      {/* Upper specular facet */}
      <path
        d="M25.6 7.4L56.6 15.7L32 32L15.7 17.3L25.6 7.4Z"
        fill={`url(#${facetId})`}
      />
      {/* Crisp edge bevel */}
      <path
        d="M25.6 7.4L56.6 15.7L48.3 46.7L38.4 56.6L7.4 48.3L15.7 17.3L25.6 7.4Z"
        stroke="rgba(255,255,255,0.38)"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {/* Tilted inner obsidian core cutout */}
      <rect
        x="24.5"
        y="24.5"
        width="15"
        height="15"
        rx="2.6"
        transform="rotate(15 32 32)"
        fill="var(--surface-bg)"
        stroke="var(--accent-text)"
        strokeOpacity="0.72"
        strokeWidth="1.5"
      />
    </svg>
  );
};

/** Custom octagonal Robux vector SVG icon (replaces generic Coins / R$ text). */
export const RobuxSvg: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M12 2.2L20.4 7.05V16.95L12 21.8L3.6 16.95V7.05L12 2.2Z"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinejoin="round"
    />
    <path
      d="M12 5.4L17.6 8.65V15.35L12 18.6L6.4 15.35V8.65L12 5.4Z"
      stroke="currentColor"
      strokeOpacity="0.45"
      strokeWidth="1.2"
      strokeLinejoin="round"
    />
    <rect x="9.35" y="9.35" width="5.3" height="5.3" rx="0.9" fill="currentColor" />
  </svg>
);

/** Custom tilted-square Roblox experience vector SVG icon (replaces plain RBX text tiles). */
export const RobloxTileSvg: React.FC<IconProps> = ({ className = "w-5 h-5" }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M6.8 2.6L21.4 6.5L17.2 21.4L2.6 17.5L6.8 2.6Z"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      fill="currentColor"
      fillOpacity="0.18"
    />
    <rect
      x="9.9"
      y="9.9"
      width="4.2"
      height="4.2"
      rx="0.6"
      transform="rotate(15 12 12)"
      fill="var(--surface-bg)"
      stroke="currentColor"
      strokeWidth="1.2"
    />
  </svg>
);

/** Custom faceted shield + keyhole vector SVG for encrypted Vault views (theme-driven). */
export const VaultCrystalSvg: React.FC<IconProps> = ({ className = "w-8 h-8" }) => {
  const uid = useId();
  const gradId = `vault-shield-g-${uid}`;
  return (
    <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="8" y1="6" x2="40" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--accent-text)" />
          <stop offset="52%" stopColor="var(--accent-primary)" />
          <stop offset="100%" stopColor="var(--accent-secondary)" />
        </linearGradient>
      </defs>
      <path
        d="M24 4L40 10.5V22.8C40 33.4 33.1 40.9 24 44C14.9 40.9 8 33.4 8 22.8V10.5L24 4Z"
        fill={`url(#${gradId})`}
        fillOpacity="0.18"
        stroke={`url(#${gradId})`}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M24 4L40 10.5L24 23L8 10.5L24 4Z"
        fill="#ffffff"
        fillOpacity="0.08"
      />
      <circle cx="24" cy="21" r="4" stroke="var(--accent-text)" strokeWidth="2" />
      <path d="M24 25V31.5" stroke="var(--accent-text)" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
};

/** Custom orbital sync vector SVG for Auto-Updater status & banners. */
export const UpdateOrbitSvg: React.FC<IconProps> = ({ className = "w-4 h-4" }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M19.5 12A7.5 7.5 0 0 1 6.7 17.3M4.5 12A7.5 7.5 0 0 1 17.3 6.7"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
    />
    <path
      d="M17.6 3.8V7.2H14.2M6.4 20.2V16.8H9.8"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="12" cy="12" r="2.2" fill="currentColor" />
  </svg>
);

/** Crisp vector checkmark SVG (replaces Unicode checkmarks). */
export const CheckSvg: React.FC<IconProps> = ({ className = "w-3.5 h-3.5" }) => (
  <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
    <path
      d="M3.2 8.4L6.4 11.6L12.8 4.6"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Crisp vector right arrow SVG (replaces Unicode arrows). */
export const ArrowRightSvg: React.FC<IconProps> = ({ className = "w-3.5 h-3.5" }) => (
  <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
    <path
      d="M3 8H12.5M9 4.5L12.8 8L9 11.5"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
