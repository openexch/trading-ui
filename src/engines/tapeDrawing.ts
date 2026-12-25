// SPDX-License-Identifier: Apache-2.0
/**
 * Draws the tapes and the band between the clusters. A canvas cannot read the
 * page's CSS variables: the colours repeat those of index.css.
 */
import type { ClusterKey } from '../ledger/engine';
import { TAPE_MS } from './engineTape';
import type { Reading } from './engineTape';

/** Where the lanes are, shared with the words beside them. */
export interface Lanes {
  height: number;
  top: number;
  /** From one node to the next, and from there to its lane. */
  pitch: number;
  offset: number;
  lane: number;
}

export const CLUSTER_RGB: Readonly<Record<ClusterKey, string>> = { core: '79,216,255', matchingEngine: '122,162,255' };
const LEAD = '53,214,182';
const CHOOSING = '242,189,83';
const INK = '#e8eef6';
const SECONDARY = '#93a4b9';
const FONT = "'IBM Plex Sans', Arial, sans-serif";

/** Room right of "now" for the marks of the nodes. */
const RIGHT = 24;
const GROW_MS = 500;
const SPREAD_MS = 520;

const ease = (k: number) => 1 - (1 - Math.min(1, Math.max(0, k))) ** 3;

export const bytesRate = (rate: number) => `${(rate / 1000).toFixed(rate < 10_000 ? 1 : 0)} KB/s`;

/** What a full lane stands for: a little over twice the usual rate, so a node
 *  that reads what it missed does not flatten everybody else. */
export function fullRate(readings: readonly Reading[]): number {
  const rates = readings.flatMap(r => (r.rate === null ? [] : [r.rate])).sort((a, b) => a - b);
  return Math.max(1, (rates[rates.length >> 1] ?? 0) * 2.3);
}

/** The canvas at the screen's own resolution; null where there is none. */
export function pen(canvas: HTMLCanvasElement): { g: CanvasRenderingContext2D; w: number; h: number } | null {
  const [w, h] = [canvas.clientWidth, canvas.clientHeight];
  if (w === 0 || h === 0) return null;
  const g = canvas.getContext('2d');
  if (!g) return null;
  const k = Math.min(2, window.devicePixelRatio || 1);
  const [pw, ph] = [Math.round(w * k), Math.round(h * k)];
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  g.setTransform(pw / w, 0, 0, ph / h, 0, 0);
  g.clearRect(0, 0, w, h);
  g.textBaseline = 'middle';
  return { g, w, h };
}

function box(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  if (w <= 0 || h <= 0) return;
  g.beginPath();
  g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
  g.fill();
}

export interface TapeScene {
  lanes: Lanes;
  rgb: string;
  readings: readonly Reading[];
  /** Rows in order; null for a node nobody has named yet. */
  ids: readonly (number | null)[];
  /** Who leads and who answers now; null and none without a stream. */
  leader: number | null;
  up: ReadonlySet<number>;
  now: number;
  full: number;
  moving: boolean;
  /** Pointer, px from the left. */
  hover: number | null;
}

export function drawTape(canvas: HTMLCanvasElement, s: TapeScene): void {
  const p = pen(canvas);
  if (!p) return;
  const { g, w } = p;
  const { top, pitch, offset, lane } = s.lanes;
  const end = w - RIGHT;
  const x = (t: number) => end - ((s.now - t) / TAPE_MS) * end;
  const y = (row: number) => top + row * pitch + offset;
  const rowOf = new Map(s.ids.flatMap((id, i) => (id === null ? [] : [[id, i] as const])));
  const rows = s.ids.map((_, i) => i);
  const shown = s.readings.filter(r => x(r.t) > 0);

  g.fillStyle = 'rgba(255,255,255,.03)';
  for (const i of rows) box(g, 0, y(i), end + 14, lane, 7);

  // Who led, and when. Two stretches with the same leader are one.
  g.font = `13px ${FONT}`;
  let labelled = -Infinity;
  const label = (text: string, at: number, ink: string) => {
    const width = g.measureText(text).width;
    const left = Math.min(at, end - width);
    if (left < labelled) return;
    g.fillStyle = ink;
    g.fillText(text, left, top - 14);
    labelled = left + width + 12;
  };
  for (let a = 0; a < shown.length;) {
    let b = a;
    while (b + 1 < shown.length && shown[b + 1].leader === shown[a].leader && shown[b + 1].from === shown[b].t) b++;
    const [x1, x2] = [Math.max(0, x(shown[a].from)), x(shown[b].t)];
    const { leader } = shown[a];
    const row = leader === null ? undefined : rowOf.get(leader);
    if (row !== undefined) {
      g.fillStyle = `rgba(${LEAD},.1)`;
      box(g, x1, y(row), x2 - x1, lane, 6);
      g.fillStyle = `rgb(${LEAD})`;
      g.fillRect(x1, y(row), x2 - x1, 2);
    } else if (leader === null) {
      g.fillStyle = `rgba(${CHOOSING},.12)`;
      for (const i of rows) g.fillRect(x1, y(i), x2 - x1, lane);
    }
    a = b + 1;
  }

  const newest = shown[shown.length - 1];
  for (const r of shown) {
    const [x1, x2] = [Math.max(0, x(r.from)), x(r.t)];
    const age = (s.now - r.t) / TAPE_MS;
    const grown = s.moving && r === newest ? ease((s.now - r.t) / GROW_MS) : 1;
    for (const [id, n] of r.nodes) {
      const row = rowOf.get(id);
      if (row === undefined) continue;
      const mid = y(row) + lane / 2;
      const width = Math.max(1, x2 - x1 - Math.min(3, (x2 - x1) * 0.35));
      if (n.away) {
        g.fillStyle = 'rgba(147,164,185,.45)';
        g.fillRect(x1, mid - 1, width, 2);
      } else if (n.rate !== null) {
        const height = Math.max(3, Math.min(1, n.rate / s.full) * (lane - 10)) * grown;
        g.fillStyle = `rgba(${s.rgb},${(1 - 0.65 * age) * (r.leader === id ? 1 : 0.62)})`;
        box(g, x1, mid - height / 2, width, height, 2.5);
      }
    }
  }

  // Marks go on top, and the newest is named first when two are close.
  shown.forEach((r, i) => {
    const before = shown[i - 1];
    if (r.leader === null) {
      if (before?.leader !== null) label('No leader', Math.max(0, x(r.from)), `rgb(${CHOOSING})`);
    } else if (before && before.leader !== r.leader) label(`Node ${r.leader} leads`, x(r.from), `rgb(${LEAD})`);
    if (!r.snapshot) return;
    const at = x(r.t);
    g.fillStyle = 'rgba(232,238,246,.75)';
    for (const row of rows) g.fillRect(at - 0.75, y(row), 1.5, lane);
    label('◆ Snapshot', at - 5, SECONDARY);
  });

  if (shown.length === 0) {
    g.fillStyle = SECONDARY;
    g.textAlign = 'center';
    g.fillText('Fills with the next readings', end / 2, y(0) + lane / 2);
  }

  const foot = y(rows.length - 1) + lane + 14;
  const hovered = s.hover === null ? undefined : shown.find(r => s.hover! >= x(r.from) && s.hover! < x(r.t));
  g.fillStyle = SECONDARY;
  if (hovered) {
    const at = (x(hovered.from) + x(hovered.t)) / 2;
    const right = at > end - 90;
    g.fillStyle = 'rgba(232,238,246,.6)';
    for (const row of rows) g.fillRect(at - 0.5, y(row), 1, lane);
    g.fillStyle = INK;
    g.textAlign = 'center';
    g.fillText(new Date(hovered.t).toLocaleTimeString('en-GB'), Math.min(end - 24, Math.max(28, at)), foot);
    g.textAlign = right ? 'right' : 'left';
    for (const [id, n] of hovered.nodes) {
      const row = rowOf.get(id);
      if (row === undefined) continue;
      const text = n.away ? 'No answer' : n.rate === null ? '–' : bytesRate(n.rate);
      const width = g.measureText(text).width;
      const tx = at + (right ? -8 : 8);
      g.fillStyle = 'rgba(8,13,20,.85)';
      box(g, right ? tx - width - 5 : tx - 5, y(row) + 4, width + 10, 20, 5);
      g.fillStyle = INK;
      g.fillText(text, tx, y(row) + 14.5);
    }
  } else {
    g.textAlign = 'center';
    for (const sec of [90, 60, 30]) g.fillText(`${sec} s ago`, x(s.now - sec * 1000), foot);
    g.textAlign = 'right';
    g.fillText('now', end + 14, foot);
  }
  g.textAlign = 'left';

  // The nodes as they are now, and the last stretch going from the leader out.
  const lead = s.leader === null ? undefined : rowOf.get(s.leader);
  const since = newest ? s.now - newest.t : Infinity;
  const dot = end + 5;
  // Where words stand between the lanes it would run over them.
  if (s.moving && offset === 0 && lead !== undefined && since < SPREAD_MS) {
    const k = ease(since / SPREAD_MS);
    for (const id of s.up) {
      const row = rowOf.get(id);
      if (row === undefined || row === lead) continue;
      const [y1, y2] = [y(lead) + lane / 2, y(row) + lane / 2];
      const [tail, head] = [y1 + (y2 - y1) * Math.max(0, k - 0.35), y1 + (y2 - y1) * k];
      const fade = g.createLinearGradient(0, tail, 0, head);
      fade.addColorStop(0, `rgba(${s.rgb},0)`);
      fade.addColorStop(1, `rgba(${s.rgb},${1 - k * 0.7})`);
      g.strokeStyle = fade;
      g.lineWidth = 3;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(dot, tail);
      g.lineTo(dot, head);
      g.stroke();
    }
  }
  for (const id of s.up) {
    const row = rowOf.get(id);
    if (row === undefined) continue;
    const leads = row === lead;
    const cy = y(row) + lane / 2;
    if (leads && s.moving) {
      const k = Math.min(1, since / 1000);
      g.fillStyle = `rgba(${LEAD},${0.35 * (1 - k)})`;
      g.beginPath();
      g.arc(dot, cy, 7 + k * 11, 0, 7);
      g.fill();
    }
    g.fillStyle = leads ? `rgb(${LEAD})` : `rgb(${s.rgb})`;
    g.beginPath();
    g.arc(dot, cy, leads ? 6 : 4.5, 0, 7);
    g.fill();
  }
}

/** One light between the clusters. It shows a direction and how much goes
 *  there, not a single order. */
export interface Light {
  down: boolean;
  /** Place across its half, 0 to 1. */
  x: number;
  born: number;
  ms: number;
}

export function drawFlow(canvas: HTMLCanvasElement, lights: readonly Light[], now: number): void {
  const p = pen(canvas);
  if (!p) return;
  const { g, w, h } = p;
  const LENGTH = 24;
  for (const l of lights) {
    const k = (now - l.born) / l.ms;
    if (k < 0 || k > 1) continue;
    const head = l.down ? k * h : h - k * h;
    const tail = l.down ? head - LENGTH : head + LENGTH;
    const rgb = l.down ? CLUSTER_RGB.core : LEAD;
    const fade = g.createLinearGradient(0, tail, 0, head);
    fade.addColorStop(0, `rgba(${rgb},0)`);
    fade.addColorStop(1, `rgba(${rgb},${Math.sin(k * Math.PI) * 0.95})`);
    g.fillStyle = fade;
    g.fillRect((l.down ? 0.02 : 0.52) * w + l.x * 0.46 * w, Math.min(head, tail), 2.5, LENGTH);
  }
}
