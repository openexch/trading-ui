// SPDX-License-Identifier: Apache-2.0
import { useSyncExternalStore } from 'react';
import type { PageSize } from './ports';
import { HUGE_MIN, PHONE_MAX, WIDE_MIN } from './widths';

export function pageSizeFor(width: number): PageSize {
  if (width <= PHONE_MAX) return 'phone';
  if (width < WIDE_MIN) return 'base';
  if (width < HUGE_MIN) return 'wide';
  return 'huge';
}

function subscribe(changed: () => void): () => void {
  window.addEventListener('resize', changed);
  return () => window.removeEventListener('resize', changed);
}

export interface PageWindow {
  size: PageSize;
  width: number;
  height: number;
}

/** The window, read again when it changes. Rows and columns are counted from
 *  it, never measured from content, so data can not resize the page. */
export function usePageWindow(): PageWindow {
  const width = useSyncExternalStore(subscribe, () => window.innerWidth);
  const height = useSyncExternalStore(subscribe, () => window.innerHeight);
  return { size: pageSizeFor(width), width, height };
}
