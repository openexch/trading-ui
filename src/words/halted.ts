// SPDX-License-Identifier: Apache-2.0
/** Why new orders are closed, before somebody tries to send one. */
import type { HaltCause } from '../hooks/useAdmission';

export interface HaltedWords {
  /** The one sentence of the market row, also on the phone. */
  readonly head: string;
  readonly sentence: string;
  readonly note: string;
  /** On the button that is closed. */
  readonly button: string;
}

const KEPT = 'What you typed stays here.';
const CANCEL = 'You can still cancel open orders.';

export const HALTED: Readonly<Record<HaltCause | 'night', HaltedWords>> = {
  paused: {
    head: 'Trading is paused on this market',
    sentence: `New orders are closed until trading starts again. ${KEPT}`,
    note: `Trading is paused on this market. ${CANCEL}`,
    button: 'Trading is paused',
  },
  'no-matching': {
    head: 'No new orders right now',
    sentence: `The exchange cannot trade orders right now, so it takes no new ones. ${KEPT}`,
    note: `You can order again when it is back. ${CANCEL}`,
    button: 'No new orders right now',
  },
  closed: {
    head: 'The exchange is closed right now',
    sentence: `New orders are closed until the exchange opens again. ${KEPT}`,
    note: `The exchange is closed right now. ${CANCEL}`,
    button: 'The exchange is closed',
  },
  night: {
    head: 'Closing for the night',
    sentence: `New orders are closed until the exchange opens again. ${KEPT}`,
    note: 'The exchange is closing for the night. Your open orders stay.',
    button: 'Closing for the night',
  },
  checking: {
    head: 'The exchange is checking itself',
    sentence: `New orders open again when the check is done. ${KEPT}`,
    note: `The exchange is checking itself. ${CANCEL}`,
    button: 'Checking the exchange',
  },
};
