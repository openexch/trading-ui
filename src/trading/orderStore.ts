// SPDX-License-Identifier: Apache-2.0
/**
 * The draft and the order on its way, outside React: the form can be taken
 * off the screen (a tab on the phone, another page) while an order has no
 * answer yet, and must come back to the same state.
 *
 * The rules for a sent order:
 * - One press makes one order, with one clientOrderId and one idempotency
 *   key. `press` refuses while another order is undecided.
 * - An order without an answer may exist. It stays "unknown" until it is
 *   found, or until the person sends the SAME order again with the SAME key
 *   and that is answered. The core remembers a key for a limited time and
 *   answers a repeat with the first decision; after that time a repeat would
 *   be a second order, so the offer ends before it does.
 * - Neither a reload, another tab nor another person's sign-in decides an
 *   order: it is written down before the request leaves, every tab of its
 *   owner shows it as unknown, and only its settlement removes it
 *   (undecidedOrder.ts).
 * - Nothing here ever sends by itself.
 */
import { useSyncExternalStore } from 'react';
import { EV, track } from '../analytics';
import { newIdempotencyKey } from '../api/gateway';
import { getSession, subscribeSession } from '../auth/session';
import type { ApiResponse } from '../hooks/useApi';
import type { NewOrder, OrderProgress } from '../page/ports';
import type { Market } from '../types/market';
import { forMarket, newDraft } from './draft';
import type { Draft } from './draft';
import { findOrder, idempotencyWindow } from './orderLookup';
import type { OrderFields } from './plan';
import type { OrderKind } from './orderKinds';
import { further } from './result';
import type { SentOrder } from './result';
import { rawRefusal } from '../words/refusals';
import type { Refusal } from '../words/refusals';
import { readUndecided, saveUndecided, settledAs, settleUndecided, undecidedId, undecidedKey } from './undecidedOrder';

/** The signal ends a request that must not reach the core any more. */
export type Submit = (order: NewOrder, signal?: AbortSignal) => Promise<ApiResponse>;

export interface Sending {
  readonly sent: SentOrder;
  readonly phase: 'sending' | 'accepted' | 'refused' | 'unknown';
  /** A short while after the press the button stays closed whatever the
   *  answer: a double click must not become two orders. */
  readonly settling: boolean;
  readonly orderId: string | null;
  /** The furthest state of the order that is known, whoever brought it. It
   *  outlives a sign-out, which the order stream's memory does not. */
  readonly found: OrderProgress | null;
  readonly refusal: Refusal | null;
  /** Unknown only. Looked for long enough to say so. */
  readonly notFound: boolean;
  /** Unknown only. The key's window is known and still open. */
  readonly canResend: boolean;
  /** Unknown only. The window is over: only the person can go on. */
  readonly expired: boolean;
  readonly resending: boolean;
  /** Nothing was typed since the press. */
  readonly untouched: boolean;
}

export interface FormState {
  readonly draft: Draft | null;
  readonly sending: Sending | null;
  /** The button asked for an account and nothing was typed since. */
  readonly askedForAccount: boolean;
}

export const SETTLE_MS = 1000;
/** The gateway answers within 5 s; past this the answer counts as lost. */
export const ANSWER_MS = 15_000;
export const NOT_FOUND_MS = 30_000;
/** A repeat must reach the core well before the window closes. */
export const WINDOW_MARGIN_MS = 20_000;
/** A repeat still on its way this long before the window closes is ended. */
export const REPEAT_END_MS = 10_000;
/** The documented window. Only used to let the person go on when the real
 *  one cannot be read; a repeat is never offered on it. */
const ASSUMED_WINDOW_MS = 900_000;

const READ_MS = 8000;

const EMPTY: FormState = { draft: null, sending: null, askedForAccount: false };

let state: FormState = EMPTY;
const listeners = new Set<() => void>();

/** What belongs to the current order but not to the screen. */
interface Flight {
  sent: SentOrder;
  pressedAt: number;
  /** `performance.now()` when this tab took the order up, and the order's age
   *  then: the wall clock can be moved, this one only runs forward. */
  since: number;
  ageThen: number;
  owner: number;
  windowMs: number | null;
  attempts: number;
  resent: boolean;
  props: Record<string, unknown>;
  timers: Set<ReturnType<typeof setTimeout>>;
  /** Ends the lookups. */
  abort: AbortController;
  /** The requests of this tab that carry the order and have no answer. */
  posts: Set<AbortController>;
  /** Which run of the lookups is the current one. */
  look: number;
  /** Another tab settled it without an order id: refused, or checked by the
   *  person. */
  settledElsewhere: boolean;
}
let flight: Flight | null = null;
let formStarted = false;
let lastPick: number | null = null;

function set(next: Partial<FormState>): void {
  state = { ...state, ...next };
  for (const l of [...listeners]) l();
}

function patch(f: Flight, next: Partial<Sending>): void {
  if (flight !== f || !state.sending) return;
  set({ sending: { ...state.sending, ...next } });
}

function later(f: Flight, ms: number, run: () => void): void {
  const t = setTimeout(() => {
    f.timers.delete(t);
    if (flight === f) run();
  }, ms);
  f.timers.add(t);
}

function land(f: Flight): void {
  f.abort.abort();
}

function drop(): void {
  if (flight) {
    land(flight);
    for (const t of flight.timers) clearTimeout(t);
  }
  flight = null;
}

export function getFormState(): FormState {
  return state;
}

export function subscribeForm(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useFormState(): FormState {
  return useSyncExternalStore(subscribeForm, getFormState);
}

const userNow = () => getSession()?.userId ?? null;

/** Another person's order is not this one's to see or to repeat; it stays
 *  written down for its owner. */
subscribeSession(() => {
  const user = userNow();
  if (flight && user !== null && user !== flight.owner) {
    drop();
    set({ sending: null });
  }
  restore();
});

/** Bring back an order that had no answer when the page was reloaded, or that
 *  another tab sent. Waits for the market list and for somebody to be signed
 *  in. True: there is one, and it is shown. */
function restore(): boolean {
  if (undecided(state.sending)) return false;
  const saved = readUndecided(userNow());
  if (!saved) return false;
  drop();
  const f = newFlight(saved.sent, saved.pressedAt, saved.owner, false);
  f.resent = saved.resent;
  flight = f;
  set({ sending: { ...newSending(f.sent), phase: 'unknown', settling: false, untouched: false } });
  watch(f);
  return true;
}

/** What another tab of this browser wrote or removed. */
function otherTab(e: StorageEvent): void {
  const user = userNow();
  if (user === null || e.key !== undecidedKey(user)) return;
  const f = flight;
  const about = undecidedId(e.newValue ?? e.oldValue);
  if (f && undecided(state.sending) && about === f.sent.order.clientOrderId) {
    const orderId = settledAs(e.newValue);
    if (orderId !== null) {
      accept(f, orderId, null);
    } else if (e.newValue !== null) {
      f.resent ||= readUndecided(user)?.resent === true;
    } else {
      f.settledElsewhere = true;
      // Our own request, if it is still out, gives its answer first.
      if (state.sending?.phase === 'unknown') look(f, 0);
    }
    return;
  }
  if (e.newValue !== null) restore();
}
if (typeof window !== 'undefined') window.addEventListener('storage', otherTab);

// ---- the draft ----

const undecided = (s: Sending | null) => s !== null && (s.phase === 'sending' || s.phase === 'unknown');

/** True while another order must not be sent. */
export function isBusy(s: Sending | null = state.sending): boolean {
  return s !== null && (undecided(s) || s.settling);
}

/** The form is on this market. A result of another market goes; an order
 *  without an answer stays. */
export function enterMarket(market: Market): void {
  if (!flight && !state.sending) restore();
  const { draft, sending } = state;
  if (draft?.marketId === market.id) return;
  const next = draft ? forMarket(draft, market) : newDraft(market);
  if (draft && !undecided(sending)) drop();
  set({
    draft: next,
    askedForAccount: draft ? false : state.askedForAccount,
    sending: undecided(sending) || !draft ? sending && { ...sending, untouched: false } : null,
  });
}

/** Change the draft. `resultSeen`: the shown result is final, so the edit
 *  takes it away. */
export function editDraft(change: (d: Draft) => Draft, resultSeen: boolean): void {
  if (!state.draft) return;
  const draft = change(state.draft);
  if (draft === state.draft) return;
  const { sending } = state;
  const clear = sending !== null && !isBusy(sending) && (sending.phase === 'refused' || resultSeen);
  if (clear) drop();
  if (!formStarted) {
    formStarted = true;
    track(EV.form_start, { side: draft.side, kind: draft.kind });
  }
  set({ draft, askedForAccount: false, sending: clear ? null : sending && { ...sending, untouched: false } });
}

/** Snapping what is already typed is not an edit. */
export function settleDraft(change: (d: Draft) => Draft): boolean {
  if (!state.draft) return false;
  const draft = change(state.draft);
  if (draft === state.draft) return false;
  set({ draft });
  return true;
}

/** A pick is applied once, also when the form was not on the screen. */
export function isNewPick(nonce: number | null): boolean {
  if (nonce === lastPick) return false;
  lastPick = nonce;
  return nonce !== null;
}

export function accountAsked(): void {
  set({ askedForAccount: true });
}

// ---- the order ----

export interface Press {
  market: Market;
  kind: OrderKind;
  fields: OrderFields;
  picked: boolean;
}

function newFlight(sent: SentOrder, pressedAt: number, owner: number, picked: boolean): Flight {
  const { order } = sent;
  return {
    sent, pressedAt, owner, windowMs: null, attempts: 0, resent: false,
    since: performance.now(), ageThen: Date.now() - pressedAt, posts: new Set(), look: 0, settledElsewhere: false,
    // Shape only, no amounts.
    props: {
      market: order.market, order_type: order.type, side: order.side, time_in_force: order.timeInForce,
      priced: order.price !== undefined, from_book_click: picked,
    },
    timers: new Set(),
    abort: new AbortController(),
  };
}

function newSending(sent: SentOrder): Sending {
  return {
    sent, phase: 'sending', settling: true, orderId: null, found: null, refusal: null,
    notFound: false, canResend: false, expired: false, resending: false, untouched: true,
  };
}

/** Send one new order. False: another one is not decided yet, in this tab or
 *  in another one, or nobody is signed in. */
export function press({ market, kind, fields, picked }: Press, submit: Submit): boolean {
  const owner = userNow();
  if (isBusy() || owner === null || restore()) return false;
  drop();
  const order: NewOrder = Object.freeze({
    ...fields,
    marketId: market.id,
    market: market.symbol,
    clientOrderId: newIdempotencyKey(),
    idempotencyKey: newIdempotencyKey(),
  });
  const sent: SentOrder = { order, kind, market };
  const f = newFlight(sent, Date.now(), owner, picked);
  flight = f;
  // Closes the button at once, also while the lock is waited for.
  set({ askedForAccount: false, sending: newSending(sent) });
  later(f, SETTLE_MS, () => patch(f, { settling: false }));
  exclusively(owner, () => send(f, submit));
  return true;
}

/** Run with no other tab of this user between its look at the entry and its
 *  write. Without locks the look and the write follow each other directly. */
function exclusively(owner: number, run: () => void): void {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) {
    run();
    return;
  }
  let ran = false;
  const once = () => {
    if (ran) return;
    ran = true;
    run();
  };
  // Refused where storage is blocked: go on as without locks.
  locks.request(undecidedKey(owner), once).catch(once);
}

/** The first request of an order leaves here, or the order does not exist. */
function send(f: Flight, submit: Submit): void {
  if (flight !== f) return;
  if (userNow() !== f.owner || readUndecided(f.owner) !== null) {
    // Signed out meanwhile, or another tab was first. Nothing was sent.
    drop();
    set({ sending: null });
    restore();
    return;
  }
  // Before the request leaves; without storage the order is sent all the same.
  saveUndecided(f);
  track(EV.order_submit, f.props);
  later(f, ANSWER_MS, () => {
    if (state.sending?.phase === 'sending') becomeUnknown(f);
  });
  void attempt(f, submit);
}

/** Send the same order again with its own key. Only a press calls this. */
export function resend(submit: Submit): boolean {
  const f = flight;
  const s = state.sending;
  if (!f || !s || s.phase !== 'unknown' || !s.notFound || s.resending || userNow() !== f.owner) return false;
  if (f.settledElsewhere || !windowOpen(f)) {
    checkWindow(f);
    return false;
  }
  const held = readUndecided(f.owner);
  if (held && held.sent.order.clientOrderId !== f.sent.order.clientOrderId) {
    // This one was settled in another tab, and a newer order is written down.
    letGo(f);
    restore();
    return false;
  }
  f.resent = true;
  saveUndecided(f);
  patch(f, { resending: true });
  later(f, ANSWER_MS, () => patch(f, { resending: false }));
  void attempt(f, submit, f.windowMs! - REPEAT_END_MS - age(f));
  return true;
}

/** The person has checked My orders after the window: the form opens. */
export function confirmChecked(): void {
  const f = flight;
  if (!f || state.sending?.phase !== 'unknown' || !state.sending.expired) return;
  settleUndecided(f.owner, f.sent.order.clientOrderId, null);
  letGo(f);
}

/** The order is over for this tab: a request of it that is still out must
 *  not arrive after the next order. */
function letGo(f: Flight): void {
  for (const post of f.posts) post.abort();
  drop();
  set({ sending: null });
}

/** The order was seen, on the stream or by a lookup. */
export function orderSeen(clientOrderId: string, progress: OrderProgress): void {
  const f = flight;
  if (!f || f.sent.order.clientOrderId !== clientOrderId || !undecided(state.sending)) return;
  accept(f, progress.orderId, progress);
}

/** What the stream says of the accepted order, kept with the result. */
export function orderProgressed(progress: OrderProgress): void {
  const { sending } = state;
  if (!flight || sending?.phase !== 'accepted' || sending.orderId !== progress.orderId) return;
  const found = further(sending.found, progress);
  if (found !== sending.found) patch(flight, { found });
}

/** The accepted order the form follows, and null while there is none or
 *  while its owner is not the one signed in. */
export function acceptedOrder(): { orderId: string; kind: OrderKind } | null {
  const { sending } = state;
  if (!flight || sending?.phase !== 'accepted' || sending.orderId === null || userNow() !== flight.owner) return null;
  return { orderId: sending.orderId, kind: sending.sent.kind };
}

/** `endMs`: when to end the request if it has no answer by then. */
async function attempt(sender: Flight, submit: Submit, endMs?: number): Promise<void> {
  const startedAt = Date.now();
  const { clientOrderId } = sender.sent.order;
  const post = new AbortController();
  const end = endMs === undefined ? undefined : setTimeout(() => post.abort(), endMs);
  sender.attempts += 1;
  sender.posts.add(post);
  let res: ApiResponse;
  try {
    res = await submit(sender.sent.order, post.signal);
  } catch {
    res = { success: false, outcomeUnknown: true };
  }
  clearTimeout(end);
  sender.attempts -= 1;
  sender.posts.delete(post);
  // Another person may have been here meanwhile: the order is then followed
  // by a new flight, or by none until its owner comes back.
  const f = flight?.sent.order.clientOrderId === clientOrderId ? flight : null;
  if (f && !undecided(state.sending)) return;
  if (!f) {
    // An accepted order stays written down: its owner has not seen it yet.
    if (isRefusal(res, sender)) settleUndecided(sender.owner, clientOrderId, null);
    return;
  }
  f.props = { ...f.props, round_trip_ms: Date.now() - startedAt };

  if (res.success && res.orderId) {
    accept(f, res.orderId, null);
    return;
  }
  if (isRefusal(res, sender) && (!f.resent || res.keyFinal === true)) {
    land(f);
    settleUndecided(f.owner, clientOrderId, null);
    patch(f, { phase: 'refused', refusal: res, resending: false });
    track(EV.order_rejected, { ...f.props, reason: rawRefusal(res) });
    return;
  }
  if (state.sending?.phase === 'unknown') patch(f, { resending: false });
  else becomeUnknown(f);
}

/** Whether this answer decides that the order does not exist. */
function isRefusal(res: ApiResponse, f: Flight): boolean {
  // No status and not refused before sending: the request may have left.
  if (res.success || res.outcomeUnknown || (res.status === undefined && !res.notSent)) return false;
  // Once the order was repeated, here or in another tab, a refusal of one
  // attempt says nothing about the other, unless it is the decision the core
  // keeps under the key.
  const resent = f.resent || readUndecided(f.owner)?.resent === true;
  return resent ? res.keyFinal === true : f.attempts === 0;
}

function accept(f: Flight, orderId: string, found: OrderProgress | null): void {
  land(f);
  settleUndecided(f.owner, f.sent.order.clientOrderId, orderId);
  patch(f, { phase: 'accepted', orderId, found, notFound: false, canResend: false, expired: false, resending: false });
  track(EV.order_accepted, f.props);
}

function becomeUnknown(f: Flight): void {
  patch(f, { phase: 'unknown' });
  track(EV.order_unknown, f.props);
  watch(f);
}

function watch(f: Flight): void {
  later(f, NOT_FOUND_MS, () => {
    patch(f, { notFound: true });
    checkWindow(f);
  });
  look(f, 1000);
}

/** Time since the press; the core cannot have decided earlier. */
function age(f: Flight): number {
  // The clock was moved back: how old the order is cannot be told any more,
  // so it counts as too old, and stays so.
  if (Date.now() < f.pressedAt) f.pressedAt = 0;
  return Math.max(Date.now() - f.pressedAt, f.ageThen + performance.now() - f.since);
}

function windowOpen(f: Flight): boolean {
  return f.windowMs !== null && age(f) < f.windowMs - WINDOW_MARGIN_MS;
}

/** No repeat is possible any more, by the real window or the assumed one. */
function windowOver(f: Flight): boolean {
  return f.windowMs === null ? age(f) >= ASSUMED_WINDOW_MS : !windowOpen(f);
}

function checkWindow(f: Flight): void {
  const s = state.sending;
  if (flight !== f || !s || s.phase !== 'unknown') return;
  const canResend = windowOpen(f);
  if (s.canResend !== canResend) patch(f, { canResend });
}

/** Look for the order after `wait`, then again, slower each time up to 5 s,
 *  until it is found, or until it is not found after the window is over. A
 *  read that failed says nothing, so it never ends the looking. */
function look(f: Flight, wait: number): void {
  const run = ++f.look;
  later(f, wait, () => {
    if (f.look !== run) return;
    void (async () => {
      // A read that hangs must not stop the looking.
      const read = new AbortController();
      const stop = () => read.abort();
      const timeout = setTimeout(stop, READ_MS);
      f.abort.signal.addEventListener('abort', stop);
      const { signal } = read;
      const isOwner = () => userNow() === f.owner;
      // Only what is asked after these moments can say "not found".
      const { settledElsewhere } = f;
      let last = false;
      // Only as the person who sent it.
      if (isOwner()) {
        const known = f.windowMs === null ? idempotencyWindow(signal) : f.windowMs;
        if (windowOver(f)) last = true;
        const [windowMs, { found, answered }] = await Promise.all([
          known, findOrder(f.sent.order.marketId, f.sent.order.clientOrderId, signal),
        ]);
        f.windowMs = windowMs;
        if (flight === f && isOwner()) {
          if (found) orderSeen(f.sent.order.clientOrderId, found);
          else if (!answered) last = false;
          else if (settledElsewhere && f.look === run && state.sending?.phase === 'unknown') letGo(f);
        } else {
          last = false;
        }
      }
      clearTimeout(timeout);
      f.abort.signal.removeEventListener('abort', stop);
      if (flight !== f || f.look !== run || state.sending?.phase !== 'unknown') return;
      checkWindow(f);
      if (last && windowOver(f)) patch(f, { expired: true, canResend: false });
      else look(f, Math.min(Math.max(wait, 500) * 2, 5000));
    })();
  });
}

/** Tests only. The page's memory goes, as in a reload; the storage stays. */
export function resetFormStore(): void {
  drop();
  formStarted = false;
  lastPick = null;
  state = EMPTY;
  for (const l of [...listeners]) l();
}
