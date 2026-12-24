// SPDX-License-Identifier: Apache-2.0
/** Whether the reader wants things to move. Where the browser does not say,
 *  nothing does. */
export const wantsMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === false;

/** How strong a price row lights up. More, and its green or red price could not
 *  be read on it. */
export const FLASH_PEAK = 0.4;

const playing = new WeakMap<Element, Animation>();

/** Plays one short animation on an element, in place of the one that may still
 *  run there: a burst of events never queues them. */
export function play(el: Element | null | undefined, frames: Keyframe[], options: KeyframeAnimationOptions): void {
  if (!el || typeof el.animate !== 'function' || !wantsMotion()) return;
  playing.get(el)?.cancel();
  playing.set(el, el.animate(frames, options));
}
