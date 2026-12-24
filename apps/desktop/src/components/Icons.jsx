import React from 'react';

function Svg({ size = 14, strokeWidth = 1.5, className, children }) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function FolderIcon(props) {
  return (
    <Svg {...props}>
      <path d="M2.2 4.5A1.3 1.3 0 0 1 3.5 3.2h2.7l1.3 1.5h5A1.3 1.3 0 0 1 13.8 6v5.7a1.3 1.3 0 0 1-1.3 1.3h-9a1.3 1.3 0 0 1-1.3-1.3V4.5Z" />
    </Svg>
  );
}

export function ChevronDownIcon(props) {
  return (
    <Svg {...props}>
      <path d="M4.5 6.2 8 9.8l3.5-3.6" />
    </Svg>
  );
}

export function ChevronUpIcon(props) {
  return (
    <Svg {...props}>
      <path d="M4.5 9.8 8 6.2l3.5 3.6" />
    </Svg>
  );
}

export function RefreshIcon(props) {
  return (
    <Svg {...props}>
      <path d="M13 7.8A5 5 0 1 1 11.4 4.2" />
      <path d="M11.6 2.2v2.4H9.2" />
    </Svg>
  );
}

export function EditIcon(props) {
  return (
    <Svg {...props}>
      <path d="M9.8 3.2 12.8 6.2 5.9 13.1H2.9v-3L9.8 3.2Z" />
    </Svg>
  );
}

export function PinIcon({ filled = false, ...props }) {
  return (
    <Svg {...props}>
      <path
        d="M9.8 2.4 13.6 6.2l-2.3 1.3-2.6 2.6-.3 2.5-2.6-2.6-3 3 .5-0-3 .5 3-3L.8 7.9"
        style={{ display: 'none' }}
      />
      <path
        d="M8 2.2 12.5 8 8 13.8 3.5 8 8 2.2Z"
        fill={filled ? 'currentColor' : 'none'}
      />
    </Svg>
  );
}

export function ArchiveIcon(props) {
  return (
    <Svg {...props}>
      <rect x="2.2" y="3" width="11.6" height="2.8" rx="0.8" />
      <path d="M3.4 5.8v6.2a1 1 0 0 0 1 1h7.2a1 1 0 0 0 1-1V5.8" />
      <path d="M6.3 8.8h3.4" />
    </Svg>
  );
}

export function RestoreIcon(props) {
  return (
    <Svg {...props}>
      <path d="M3.2 7.2H8a4.2 4.2 0 1 1 0 8.4" style={{ display: 'none' }} />
      <path d="M3 6.6h6.4a3.6 3.6 0 1 1 0 7.2H6" />
      <path d="M5.6 4 3 6.6l2.6 2.6" />
    </Svg>
  );
}

export function SettingsIcon({ size = 18, strokeWidth = 1.8, className }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  );
}

export function SparkleIcon(props) {
  return (
    <Svg {...props}>
      <path d="M8 2.2 9.4 6.6 13.8 8 9.4 9.4 8 13.8 6.6 9.4 2.2 8l4.4-1.4L8 2.2Z" />
    </Svg>
  );
}

export function CloseIcon(props) {
  return (
    <Svg {...props}>
      <path d="M4.2 4.2 11.8 11.8M11.8 4.2 4.2 11.8" />
    </Svg>
  );
}

export function PlusIcon(props) {
  return (
    <Svg {...props} strokeWidth={1.6}>
      <path d="M8 3.2v9.6M3.2 8h9.6" />
    </Svg>
  );
}

export function SidebarIcon(props) {
  return (
    <Svg {...props}>
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M6 2.5v11" />
    </Svg>
  );
}

export function SearchIcon(props) {
  return (
    <Svg {...props}>
      <circle cx="7.2" cy="7.2" r="4.3" />
      <path d="m10.5 10.5 3 3" />
    </Svg>
  );
}

export function BranchIcon(props) {
  return (
    <Svg {...props}>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="11.5" cy="3.5" r="1.5" />
      <circle cx="8" cy="12.5" r="1.5" />
      <path d="M4.5 5v1.5A2 2 0 0 0 6.5 8.5h3a2 2 0 0 0 2-2V5M8 8.5V11" />
    </Svg>
  );
}

export function StopIcon({ size = 12, className }) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
    >
      <rect x="3.5" y="3.5" width="9" height="9" rx="1.8" />
    </svg>
  );
}

export function SteerIcon(props) {
  return (
    <Svg {...props} strokeWidth={1.6}>
      <path d="M3 4.5v3.5a2 2 0 0 0 2 2h7.5" />
      <path d="m9.5 7 3 3-3 3" />
    </Svg>
  );
}
