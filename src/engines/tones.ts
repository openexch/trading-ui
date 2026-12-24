// SPDX-License-Identifier: Apache-2.0
import type { Tone } from './engineView';

/** The round mark beside a name. Never the only sign: the words say it too. */
export const DOT: Readonly<Record<Tone, string>> = {
  ok: 'bg-buy',
  warn: 'bg-caution',
  bad: 'bg-bad',
  none: 'bg-edge',
  update: 'bg-link',
};
