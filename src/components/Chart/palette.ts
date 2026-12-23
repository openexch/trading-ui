// SPDX-License-Identifier: Apache-2.0
// The chart draws on a canvas and cannot read CSS variables, so its colours
// live here as copies of the tokens in index.css. The token test fails when
// the two drift.
export const CHART_PALETTE = {
  background: '#ffffff', // surface
  text: '#536174', // secondary
  grid: '#dfe6ef', // rule
  crosshair: '#c8d3e0', // edge
  crosshairLabel: '#47576c', // heading
  up: '#0a7d72', // buy
  down: '#b3261e', // bad
  last: '#1f63d6', // blue
} as const;

export const CHART_FONT_FAMILY = "'IBM Plex Sans', Arial, sans-serif";
