// @vitest-environment jsdom
// SPDX-License-Identifier: Apache-2.0
/** "Your order" with real timers replaced; the network and the page around it
 *  are stand-ins. */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderProgress } from '../page/ports';
import { asResponse } from '../test/wire';
import { acceptedText, refusedText, UNKNOWN_TEXT } from '../trading/result';
import type { SentOrder } from '../trading/result';
import { BTC } from '../trading/testMarket';
import { OrderPanel } from './OrderPanel';
import type { OrderPanelProps } from './OrderPanel';

const FULL = { full: true, width: 420, height: 356 };
const COMPACT = { full: false, width: 340, height: 112 };
const sent: SentOrder = {
  kind: 'limit', market: BTC,
  order: { marketId: 1, market: 'BTC-USD', side: 'BID', type: 'LIMIT', timeInForce: 'GTC', quantity: '0.002', price: '44000', clientOrderId: 'c', idempotencyKey: 'k' },
};
const progress = (over: Partial<OrderProgress>): OrderProgress => ({
  orderId: '7', clientOrderId: 'c', status: 'NEW', reason: null, filledQuantity: '0', filledQuote: null, averagePrice: null, ...over,
});
const DONE = progress({ status: 'FILLED', filledQuantity: '0.002', filledQuote: '88', averagePrice: '44000' });
const T = 1_763_373_600_000_000;
const RECORDS = [
  { eventSeq: 1, event: 'ACCEPTED', status: 'PENDING_NEW', coreLogPosition: 5000, at: T },
  { eventSeq: 2, event: 'ACK_NEW', status: 'NEW', coreLogPosition: 5010, me: { journalSeq: 90, at: T + 4000 }, at: T + 9000 },
  { eventSeq: 3, event: 'FILL', status: 'FILLED', coreLogPosition: 5020, me: { journalSeq: 91, at: T + 5000 }, at: T + 12_000, tradeId: '55', lastQty: '0.002', lastPrice: '44000' },
];

let records: object[] = [];
const network = vi.fn(async () => asResponse({ status: 200, body: { items: records, nextCursor: null } }));

const panel = (over: Partial<OrderPanelProps>) => (
  <OrderPanel box={FULL} phone={false} result={null} action={null} followed={null} {...over} />
);
const following = (p: OrderProgress | null, over: Partial<OrderPanelProps> = {}, orderId = '7') =>
  panel({ result: acceptedText(sent, p), followed: { sent, orderId, progress: p }, ...over });
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const status = () => screen.getByRole('status').textContent;
const region = () => screen.getByRole('region', { name: 'Your order' });
const stops = () => [...document.querySelectorAll('[data-stop]')].map(e => e.getAttribute('data-state'));
/** A length of time in any unit a page could write it in. */
const DURATION = /\d\s*(ms|µs|us|s|sec|seconds?|milliseconds?)\b|\+\s*\d/i;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', network);
  network.mockClear();
  records = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the words', () => {
  for (const [name, box] of [['full', FULL], ['compact', COMPACT]] as const) {
    it(`${name}: no state shows a duration, and the panel keeps its height`, async () => {
      records = RECORDS;
      const view = render(panel({ box }));
      expect(status()).toBe('');
      expect(region().textContent).toContain('No order yet');
      const states = [
        panel({ box, result: UNKNOWN_TEXT }),
        panel({ box, result: refusedText({ status: 422, code: 'REJECTED', reason: 'PRICE_COLLAR' }) }),
        following(null, { box }), following(progress({}), { box }), following(DONE, { box }),
      ];
      for (const state of states) {
        view.rerender(state);
        await settle(50);
        expect(region().textContent).not.toMatch(DURATION);
        expect(region().style.height).toBe(`${box.height}px`);
        expect(stops()).toHaveLength(4);
      }
      expect(status()).toBe('Bought 0.00200 BTCPaid 88.00 USD, at 44,000.00 for 1 BTCIt is in your balance.');
      expect(stops()).toEqual(['past', 'past', 'past', 'past']);
    });
  }

  it('a resting order says it waits and at which price; its later stops are ahead', async () => {
    records = RECORDS.slice(0, 2);
    render(following(progress({})));
    await settle();
    expect(status()).toBe('Your order is waiting0.00200 BTC at 44,000.00 USDYou can cancel it under My orders.');
    expect(stops()).toEqual(['past', 'now', 'ahead', 'ahead']);
  });

  it('cancelled and refused after it was taken end where they ended', async () => {
    records = [...RECORDS.slice(0, 2), { eventSeq: 3, event: 'CANCELLED', status: 'CANCELLED', coreLogPosition: 5012, at: T }];
    const view = render(following(progress({ status: 'CANCELLED' })));
    await settle();
    expect(status()).toContain('Your order was cancelled');
    expect(stops()).toEqual(['past', 'past', 'ahead', 'over']);
    view.rerender(following(progress({ status: 'REJECTED', reason: 'ME_REJECTED' })));
    expect(status()).toContain('The order could not be placed');
    expect(stops()[3]).toBe('bad');
  });

  it('the action stands beside its words in both sizes', () => {
    const run = vi.fn();
    const caution = { tone: 'caution' as const, lines: ['Not found yet', 'Sent again, it still counts only once.', ''] as [string, string, string] };
    const view = render(panel({ result: caution, action: { label: 'Send the same order again', disabled: false, run } }));
    for (const box of [FULL, COMPACT]) {
      view.rerender(panel({ box, result: caution, action: { label: 'Send the same order again', disabled: false, run } }));
      screen.getByRole('button', { name: 'Send the same order again' }).click();
      expect(status()).toBe('Not found yetSent again, it still counts only once.');
    }
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('the log positions', () => {
  const positions = () => [...document.querySelectorAll('dd')].map(d => d.textContent);

  it('are dashes until the records say them, and go with the order', async () => {
    records = RECORDS;
    const view = render(following(DONE));
    expect(positions()).toEqual(['–', '–']);
    await settle();
    expect(positions()).toEqual(['5,020', '91']);
    view.rerender(panel({}));
    expect(positions()).toEqual(['–', '–']);
  });

  it('the trades go to the chart with the core\'s own time, and are taken back', async () => {
    records = RECORDS;
    const onMarks = vi.fn();
    const view = render(following(DONE, { onMarks }));
    await settle();
    expect(onMarks).toHaveBeenLastCalledWith({ marketId: 1, buy: true, trades: [{ at: (T + 12_000) / 1000, price: 44000 }] });
    view.rerender(panel({ onMarks }));
    expect(onMarks).toHaveBeenLastCalledWith(null);
  });

  it('nothing is left running when the panel goes', async () => {
    records = RECORDS.slice(0, 1); // behind: it is read again
    const view = render(following(DONE));
    await settle(10);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the light', () => {
  let playing: { onfinish: (() => void) | null; cancel: () => void }[] = [];
  let reduced = false;
  const lit = () => document.querySelector('[data-beam-light]');

  beforeEach(() => {
    playing = [];
    reduced = false;
    records = RECORDS;
    vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
    Element.prototype.animate = vi.fn(() => {
      const a = { onfinish: null, cancel: vi.fn() };
      playing.push(a);
      return a as unknown as Animation;
    });
    // Three of the four places; the balance is not on the screen.
    document.body.insertAdjacentHTML('beforeend',
      '<div id="around"><button data-beam="go"></button><div data-side="sell"><i data-price="44000"></i></div><i data-trade="55"></i></div>');
    const places = [...document.querySelectorAll('#around button, #around i')];
    places.forEach((el, i) => {
      el.getBoundingClientRect = () => ({ left: 100 * i, top: 0, width: 10, height: 10 }) as DOMRect;
    });
    document.elementFromPoint = x => places[Math.floor(x / 100)] ?? null;
  });
  afterEach(() => {
    document.getElementById('around')!.remove();
    delete (Element.prototype as Partial<Element>).animate;
    delete (document as Partial<Document>).elementFromPoint;
  });

  it('goes once from place to place, says it is a replay, and leaves nothing', async () => {
    const view = render(following(DONE, {}, 'once'));
    // The words are there before the light is.
    expect(status()).toContain('Bought 0.00200 BTC');
    expect(lit()).toBeNull();
    await settle();
    expect(lit()!.children).toHaveLength(2);
    expect(screen.getByText('Shown slower than it happened')).toBeTruthy();
    expect(status()).toContain('Bought 0.00200 BTC');
    act(() => playing[playing.length - 1].onfinish!());
    expect(lit()).toBeNull();
    expect(screen.queryByText('Shown slower than it happened')).toBeNull();
    view.rerender(following({ ...DONE }, {}, 'once'));
    await settle();
    expect(lit()).toBeNull();
    // Nor when the reader comes back from another page.
    view.unmount();
    render(following(DONE, {}, 'once'));
    await settle();
    expect(lit()).toBeNull();
  });

  it('goes out when the page moves under it, or the panel goes', async () => {
    const view = render(following(DONE));
    await settle();
    expect(lit()).toBeTruthy();
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(lit()).toBeNull();
    view.unmount();
    const again = render(following(DONE, {}, '8'));
    await settle();
    expect(lit()).toBeTruthy();
    again.unmount();
    expect(lit()).toBeNull();
    for (const a of playing) expect(a.cancel).toHaveBeenCalled();
  });

  it('is not there for less motion or on the phone', async () => {
    reduced = true;
    const calm = render(following(DONE, {}, '9'));
    await settle();
    expect(lit()).toBeNull();
    calm.unmount();
    reduced = false;
    render(following(DONE, { phone: true, box: COMPACT }, '10'));
    await settle();
    expect(lit()).toBeNull();
    expect(playing).toHaveLength(0);
  });
});
