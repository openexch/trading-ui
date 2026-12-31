// SPDX-License-Identifier: Apache-2.0
/**
 * The geometry of the night screen: a piece of a true circle over the horizon,
 * from the closing on the left to the opening on the right. Time runs evenly
 * from left to right.
 */
export interface Arc {
  cx: number;
  /** The horizon. */
  base: number;
  /** Half the width at the horizon. */
  half: number;
  rise: number;
}

/** What the words over the arc need. */
const WORDS = { phone: 236, large: 330 } as const;

export function arcFor(phone: boolean, width: number, height: number): Arc {
  const half = Math.min(width / 2 - (phone ? 34 : 90), 700);
  const base = height - (phone ? 190 : 130);
  const room = base - WORDS[phone ? 'phone' : 'large'];
  return { cx: width / 2, base, half, rise: Math.max(40, Math.min(half * (phone ? 0.62 : 0.42), 260, room)) };
}

/** Height of the arc over the horizon at `x`. */
export function heightAt(a: Arc, x: number): number {
  const r = (a.half ** 2 + a.rise ** 2) / (2 * a.rise);
  return Math.max(0, Math.sqrt(Math.max(0, r * r - (x - a.cx) ** 2)) - r + a.rise);
}

/** The arc between two points in time, 0 the closing and 1 the opening. */
export function arcPath(a: Arc, from = 0, to = 1, lift = 0): string {
  const x = (p: number) => a.cx - a.half + 2 * a.half * p;
  const point = (p: number) => `${x(p).toFixed(1)} ${(a.base - lift - heightAt(a, x(p))).toFixed(1)}`;
  const r = ((a.half ** 2 + a.rise ** 2) / (2 * a.rise)).toFixed(1);
  return `M${point(from)}A${r} ${r} 0 0 1 ${point(to)}`;
}

/** Where the words over the point at `x` stand: further out than the point, and
 *  over the highest part of the arc under them, so that they never cross it. */
export function labelAt(a: Arc, x: number, halfWidth: number, width: number): { x: number; y: number } {
  const edge = halfWidth + 8;
  const at = Math.min(width - edge, Math.max(edge, x + (halfWidth * (x - a.cx)) / a.half));
  const highest = Math.min(at + halfWidth, Math.max(at - halfWidth, a.cx));
  return { x: at, y: a.base - heightAt(a, highest) - 20 };
}

export const inner = (a: Arc, scale: number): Arc => ({ ...a, half: a.half * scale, rise: a.rise * scale });
