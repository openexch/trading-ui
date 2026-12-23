// SPDX-License-Identifier: Apache-2.0
// Brand mark: the three-chevron motif from the logo in its own blue-to-cyan
// gradient, the one place where colour is not a token.
export function LogoMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 31" fill="none" aria-hidden className="flex-none">
      <defs>
        <linearGradient id="oe-mark" x1="0" x2="1">
          <stop offset="0" stopColor="#1f6fe0" />
          <stop offset="1" stopColor="#2ec5ee" />
        </linearGradient>
      </defs>
      <g stroke="url(#oe-mark)" strokeWidth="5.4">
        <path d="M5 3 17 15.5 5 28" />
        <path d="M14 3 26 15.5 14 28" />
        <path d="M23 3 35 15.5 23 28" />
      </g>
    </svg>
  );
}
