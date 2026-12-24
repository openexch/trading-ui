// SPDX-License-Identifier: Apache-2.0
/**
 * The order form: buy or sell, now or at my price, how much. It says what the
 * order will do before it is sent; what became of it stands in the panel under
 * it (OrderPanel). The rules live in src/trading; this file draws them and
 * wires the presses.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EV, track } from '../analytics';
import { useBalances } from '../hooks/useBalances';
import { FORM_HEIGHT, PHONE_FORM_HEIGHT } from '../page/layout';
import type { OrderFormProps, OrderProgress } from '../page/ports';
import { forMarket, movesPrice, newDraft, settleFields, withAmount, withKind, withMaxSell, withPickedPrice, withSide } from '../trading/draft';
import type { Draft } from '../trading/draft';
import { fundsNote, fundsOf, shortNote } from '../trading/funds';
import { kindName } from '../trading/orderKinds';
import type { OrderKind } from '../trading/orderKinds';
import {
  accountAsked, confirmChecked, editDraft, enterMarket, isBusy, isNewPick, orderProgressed, orderSeen, press, resend, settleDraft,
  useFormState,
} from '../trading/orderStore';
import type { Sending } from '../trading/orderStore';
import { planOrder } from '../trading/plan';
import type { FieldName } from '../trading/plan';
import { SENDING_TEXT, UNKNOWN_TEXT, acceptedText, further, isSettled, refusedText } from '../trading/result';
import type { ResultText } from '../trading/result';
import { gridOf, numberUnits, quoteText, readText, unitsText } from '../trading/units';
import { NumberField } from './NumberField';
import { OrderPanel } from './OrderPanel';
import type { Followed, ResultAction } from './OrderPanel';
import { TypeMenu } from './TypeMenu';

export function OrderForm(props: OrderFormProps) {
  const { market, orderBook, lastPrice, size, panel, signedIn, block, pickedPrice, onNeedAccount, onSubmit, useProgress, onMarks } = props;
  const phone = size === 'phone';
  const ids = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const { assets, refresh } = useBalances();
  const { draft: stored, sending: tracked, askedForAccount } = useFormState();

  useLayoutEffect(() => enterMarket(market), [market]);
  const draft = useMemo(() => (stored ? forMarket(stored, market) : newDraft(market)), [stored, market]);

  // ---- the order on its way ----
  const sending = signedIn ? tracked : null;
  const clientOrderId = tracked?.sent.order.clientOrderId ?? null;
  const orderId = tracked?.orderId ?? null;
  const looking = tracked?.phase === 'unknown' || tracked?.phase === 'sending';
  const find = useMemo(
    () => (orderId !== null ? { orderId } : looking && clientOrderId !== null ? { clientOrderId } : null),
    [orderId, looking, clientOrderId],
  );
  const stream = useProgress(find);
  const progress = tracked?.phase === 'accepted' ? further(tracked.found, stream) : null;
  useEffect(() => {
    // Seen on the stream before its answer, or without one.
    if (looking && stream !== null && clientOrderId !== null) orderSeen(clientOrderId, stream);
    else if (stream !== null) orderProgressed(stream);
  }, [looking, stream, clientOrderId]);

  // Money moves when an order is accepted and with each report after it.
  const accepted = tracked?.phase === 'accepted';
  const status = progress?.status;
  const filled = progress?.filledQuantity;
  useEffect(() => {
    if (accepted) void refresh();
  }, [accepted, status, filled, refresh]);

  // ---- the draft ----
  const resultSeen = tracked?.phase === 'accepted' && isSettled(tracked.sent, progress);
  const edit = (change: (d: Draft) => Draft) => editDraft(change, resultSeen);
  const pickNonce = pickedPrice?.nonce ?? null;
  useEffect(() => {
    if (isNewPick(pickNonce) && pickedPrice) edit(d => withPickedPrice(d, market, pickedPrice.price));
    // One pick is applied once, to the market it was made in.
  }, [pickNonce]);

  const buy = draft.side === 'BID';
  const { kind } = draft;
  const { baseAsset: base, quoteAsset: quote } = market;
  const funds = fundsOf(signedIn ? assets : [], buy ? quote : base);
  const { free } = funds;
  const plan = useMemo(
    () => planOrder(market, draft, orderBook, lastPrice, buy ? null : free),
    [market, draft, orderBook, lastPrice, buy, free],
  );

  // After a send the free amount is already smaller by that order: the same
  // text in the field is not a mistake until somebody touches the form.
  const quiet = sending !== null && sending.untouched && sending.phase !== 'refused';
  const tooMuch = funds.free !== null && plan.need !== null && plan.need > funds.free;
  const fundsOk = !signedIn || (funds.free !== null && !tooMuch);
  const busy = isBusy(sending);
  const loading = orderBook.lastUpdate === 0;
  // A block of less than a second closes the form without a word or a colour
  // changing: nothing may flash when somebody comes back to the page.
  const said = block?.kind === 'offline' && block.brief ? null : block;
  const looksClosed = said !== null || loading || busy || plan.fields === null || !fundsOk;
  const closed = block !== null || looksClosed;

  const settle = () => settleDraft(d => settleFields(d, market));

  const submit = () => {
    if (closed || plan.fields === null || stored?.marketId !== market.id) return;
    // Enter does not leave the field: the price moves to its tick in sight
    // first, and the next press sends what is shown.
    const moves = movesPrice(draft, market);
    settle();
    if (moves) return;
    if (!signedIn) {
      accountAsked();
      onNeedAccount();
      return;
    }
    press({ market, kind, fields: plan.fields, picked: draft.picked }, onSubmit);
  };

  const pickKind = (next: OrderKind) => {
    setMenuOpen(false);
    if (next === kind) return;
    track(EV.order_type_change, { market: market.symbol, kind: next });
    edit(d => withKind(d, next));
  };

  // ---- the words ----
  const bestBid = orderBook.bids[0] ? numberUnits(orderBook.bids[0].price) : null;
  const best = (buy ? orderBook.asks[0] : orderBook.bids[0])?.price;
  let sentence = plan.sentence;
  let note: string;
  let wrong: FieldName | null = null;
  // An empty book before its first snapshot says nothing about the market.
  if (loading) sentence = 'Loading prices.';
  if (said?.kind === 'halted') {
    sentence = 'New orders are closed until trading starts again. What you typed stays here.';
    note = 'Trading is paused on this market. You can still cancel open orders.';
  } else if (said?.kind === 'offline') {
    sentence = 'Prices may be out of date, so new orders are closed for now. What you typed stays here.';
    note = 'No connection. You can order again when it is back.';
  } else if (plan.error && !quiet) {
    note = plan.error.text;
    wrong = plan.error.field;
  } else if (tooMuch && !quiet) {
    note = shortNote(market, draft.side, funds.free!);
    wrong = 'amount';
  } else if (!signedIn) {
    note = 'This is a demo. The money is not real.';
  } else {
    const money = fundsOf(assets, quote).free;
    note = askedForAccount && money !== null && money > 0n
      ? `Your account is ready with ${quoteText(money, 'down')} ${quote} of demo money. Your order is still here.`
      : fundsNote(market, draft.side, funds, bestBid);
  }
  const goText = said?.kind === 'halted' ? 'Trading is paused'
    : said?.kind === 'offline' ? 'Reconnecting'
      : sending?.phase === 'unknown' ? 'Checking your order'
        : busy ? 'Sending' : `${buy ? 'Buy' : 'Sell'} ${base}`;

  const { result, action } = resultOf(sending, progress, block !== null, onSubmit);

  const sent = sending?.phase === 'accepted' ? sending.sent : null;
  const followed = useMemo<Followed | null>(
    () => (sent && orderId !== null ? { sent, orderId, progress } : null), [sent, orderId, progress]);

  const field = (name: FieldName, label: string, unit: string, small = false) => (
    <NumberField
      key={name}
      id={`${ids}${name}`}
      label={label}
      unit={unit}
      value={name === 'amount' && draft.max ? plan.worth : draft[name]}
      small={small}
      invalid={wrong === name}
      describedBy={`${ids}note`}
      onChange={text => edit(d => (name === 'amount' ? withAmount(d, text)
        : { ...d, [name]: text, picked: name === 'price' ? false : d.picked }))}
      onLeave={settle}
      onEnter={submit}
    />
  );

  const priceLabel = `Price for 1 ${base}`;

  // On the phone a control lower than 44 px gets the rest as a clear margin
  // that belongs to it.
  const reach = phone ? "relative after:absolute after:inset-x-0 after:-inset-y-2 after:content-['']" : '';
  const segment = (on: boolean, color: string) =>
    `${reach} rounded-sm border transition-colors ${on ? `border-edge bg-surface font-medium ${color}` : 'border-transparent font-medium text-secondary hover:bg-rule hover:text-ink'}`;
  const more = kindName(kind);

  return (
    <>
    <section
      aria-label="Place an order"
      className={`relative box-border flex w-full flex-none flex-col gap-3 bg-surface text-ink ${phone ? 'px-4 py-3' : 'rounded-lg border border-rule px-5 py-4'}`}
      style={{ height: phone ? PHONE_FORM_HEIGHT : FORM_HEIGHT }}
    >
      <div role="group" aria-label="Buy or sell" className="box-border flex h-10 flex-none gap-[3px] rounded-md bg-tint p-[3px] text-[14px]">
        <button type="button" aria-pressed={buy} onClick={() => edit(d => withSide(d, market, 'BID'))} className={`${segment(buy, 'text-buy')} flex-1`}>Buy</button>
        <button type="button" aria-pressed={!buy} onClick={() => edit(d => withSide(d, market, 'ASK'))} className={`${segment(!buy, 'text-bad')} flex-1`}>Sell</button>
      </div>

      <div className="h-14 flex-none text-[14px]">
        <div className="h-5 leading-5 text-secondary">When</div>
        <div role="group" aria-label="When" className="box-border flex h-9 gap-[3px] rounded-md bg-tint p-[3px]">
          <button type="button" aria-pressed={kind === 'now'} onClick={() => pickKind('now')} className={`${segment(kind === 'now', 'text-ink')} w-[52px] flex-none`}>Now</button>
          <button type="button" aria-pressed={kind === 'limit'} onClick={() => pickKind('limit')} className={`${segment(kind === 'limit', 'text-ink')} min-w-0 flex-1 whitespace-nowrap`}>At my price</button>
          <button
            ref={menuTrigger}
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? `${ids}menu` : undefined}
            aria-pressed={more !== null}
            onClick={() => setMenuOpen(o => !o)}
            className={`${segment(more !== null, 'text-ink')} flex w-[146px] flex-none items-center justify-center gap-1 whitespace-nowrap`}
          >
            {more ?? 'More types'}
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className={menuOpen ? 'rotate-180' : ''}>
              <path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </button>
        </div>
      </div>

      <div className={`flex-none ${phone ? 'h-[120px]' : 'h-[106px]'}`}>
        {field('amount', `How much do you want to ${buy ? 'spend' : 'sell'}?`, quote)}
        <div className="mt-2 flex gap-1.5">
          {['50', '100', '500', 'Max'].map(label => (
            <button
              key={label}
              type="button"
              disabled={label === 'Max' && free === null}
              onClick={() => edit(d => (label !== 'Max' ? withAmount(d, label)
                : buy ? withAmount(d, unitsText(free ?? 0n)) : withMaxSell(d)))}
              className={`flex-1 rounded-md border border-edge bg-surface text-[14px] text-ink transition-colors enabled:hover:border-secondary enabled:hover:bg-tint disabled:border-rule disabled:text-secondary ${phone ? 'h-11' : 'h-[30px]'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex h-[68px] flex-none gap-2">
        {kind === 'now' ? (
          <div className="min-w-0 flex-1">
            <div className="h-5 text-[14px] leading-5 text-secondary">{priceLabel}</div>
            <div className="box-border h-12 truncate rounded-md border border-rule bg-page px-3 text-[14px] leading-[46px] text-secondary tabular-nums">
              Best on offer, now {loading ? '–' : best === undefined ? 'none' : readText(numberUnits(best), gridOf(market).priceDecimals)}
            </div>
          </div>
        ) : kind === 'stopLimit' ? (
          [field('price', 'Start at', quote, true), field('price2', buy ? 'Never above' : 'Never below', quote, true)]
        ) : kind === 'iceberg' ? (
          [field('price', priceLabel, quote, true), field('price2', 'Show at a time', quote, true)]
        ) : (
          field('price', kind === 'stop' ? 'Start when the price reaches' : kind === 'trailing' ? 'Distance from the price' : priceLabel, quote)
        )}
      </div>

      <p data-ph-mask className={`m-0 flex-none overflow-hidden tabular-nums ${phone ? 'h-[72px] text-[16px] leading-6' : 'h-15 text-[14px] leading-5'}`}>{sentence}</p>

      <button
        type="button"
        data-beam="go"
        disabled={looksClosed}
        // Not `disabled` for a moment's block: that would drop the focus.
        aria-disabled={closed}
        onClick={submit}
        onKeyDown={e => {
          // A held Enter clicks a focused button again and again.
          if (e.repeat) e.preventDefault();
        }}
        className={`h-11 flex-none rounded-md border font-semibold transition-colors ${phone ? 'text-[16px]' : 'text-[14px]'} ${looksClosed ? 'cursor-not-allowed border-rule bg-page text-secondary' : 'border-blue bg-blue text-white shadow-glow hover:border-blue-strong hover:bg-blue-strong'}`}
      >
        {goText}
      </button>

      <p id={`${ids}note`} data-ph-mask className={`m-0 h-10 flex-none overflow-hidden text-[14px] leading-5 tabular-nums ${wrong ? 'text-bad' : 'text-secondary'}`}>{note}</p>

      {menuOpen && (
        <TypeMenu
          id={`${ids}menu`}
          triggerRef={menuTrigger}
          onPick={pickKind}
          onClose={() => setMenuOpen(false)}
          current={kind}
          className={phone ? 'inset-x-4 top-[124px]' : 'inset-x-5 top-[128px]'}
        />
      )}
    </section>
    <OrderPanel box={panel} phone={phone} result={result} action={action} followed={followed} onMarks={onMarks} />
    </>
  );
}

function resultOf(
  sending: Sending | null, progress: OrderProgress | null, blocked: boolean, onSubmit: OrderFormProps['onSubmit'],
): { result: ResultText | null; action: ResultAction | null } {
  if (sending === null) return { result: null, action: null };
  if (sending.phase === 'sending') return { result: SENDING_TEXT, action: null };
  if (sending.phase === 'refused') return { result: refusedText(sending.refusal ?? {}), action: null };
  if (sending.phase === 'accepted') return { result: acceptedText(sending.sent, progress), action: null };
  if (sending.expired) {
    return {
      result: { tone: 'caution', lines: ['Still not found', 'Check My orders before you order again.', ''] },
      action: { label: 'I checked My orders', disabled: false, run: confirmChecked },
    };
  }
  if (!sending.notFound) return { result: UNKNOWN_TEXT, action: null };
  if (!sending.canResend) {
    return {
      result: { tone: 'caution', lines: ['Not found yet', 'Your order may have gone through.', 'We are still checking.'] },
      action: null,
    };
  }
  return {
    result: { tone: 'caution', lines: ['Not found yet', 'Sent again, it still counts only once.', ''] },
    action: {
      label: 'Send the same order again',
      disabled: sending.resending || blocked,
      run: () => void resend(onSubmit),
    },
  };
}
