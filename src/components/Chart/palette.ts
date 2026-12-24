// SPDX-License-Identifier: Apache-2.0
// The chart draws on a canvas and cannot read CSS variables, so its colours
// live here as copies of the tokens in index.css. The token test fails when
// the two drift.
export const CHART_PALETTE = {
  background: '#0f1722', // surface
  text: '#93a4b9', // secondary
  grid: '#1c2838', // rule
  crosshair: '#93a4b9', // secondary
  crosshairLabel: '#2b3b50', // edge
  up: '#35d6b6', // buy
  down: '#ff7a70', // bad
  last: '#2a6fe8', // blue
  mark: '#7db2ff', // link
} as const;

export const CHART_FONT_FAMILY = "'IBM Plex Sans', Arial, sans-serif";
