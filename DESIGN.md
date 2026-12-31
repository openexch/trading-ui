# Trading UI: design

What this page is for, the rules it keeps, and why. The code shows how; read
this before changing a layout, a text or a colour.

## What it is for

A visitor should be able to send a first order within a minute, without
knowing how an exchange works, and then see what the exchange did with it.
Everything on the page serves one of those two things:

1. **The order form comes first.** It is always on screen, always the same
   size and always in the same place. Prices, chart and orders are there to
   help fill it in.
2. **The system is visible.** The top bar shows both engine clusters running:
   who leads, how many nodes are up, how far the log has got. Every order
   opens its own path through the core and the matching engine, with times and
   log positions. The Engines page shows the rest.

It is a demo with money that is not real, and the page says so wherever
somebody could wonder.

## Words

- Plain English, short sentences. "People selling" and "People buying", not
  asks and bids. "Now" and "At my price", not market and limit.
- The form says in one sentence what the order will do before it is sent. The
  panel under it, "Your order", says what became of it after.
- No durations. The page shows what happened to an order and where, not how long
  it took. Clock times and log positions are in the order's log table under My
  orders.
- Say only what is known. An accepted order is "accepted", not "done". An
  accepted cancel is "cancelling" until the order's own final report. When an
  answer is lost, the order may exist, and the page says that.
- An unknown value is a dash, never a zero, a guess or an old number.
- An error says what is wrong and what to do. It is never only a code.

## Layout

One tree of elements in four arrangements. The widths are in
`src/page/widths.ts`, the heights in `src/page/layout.ts`.

| Size | From | Arrangement |
|---|---|---|
| phone | up to 768 px | one part at a time, tabs at the bottom, the form first |
| base | 769 px | chart over my orders, then prices or recent trades, then the form over the order |
| wide | 1840 px | the same, and the market is the head of the chart's box |
| huge | 2400 px | recent trades get a column of their own |

- Text is 14 px, 13 px for what stands beside it; 16 px is for a typed number
  and a title. Chosen buttons are medium, only prices, titles and the main
  button are semibold.
- A log position counts up to its new value and never past it. A node's row
  shows the position that node has applied, never the one its leader announced.
- **The form never changes size.** It needs 520 px (536 on the phone, where its
  buttons are higher). Under it, 16 px apart, stands "Your order": 112 px high
  while the column is lower than 836 px, and from there on at least 290 px. The
  column is never lower than 648 px. The chart and the lists take what a higher
  window has to give. A lower window scrolls; nothing covers anything.
- My balance has a box under the order on the two larger sizes, when at least
  200 px are left for it. Otherwise it is the tab beside My orders.
- The last price is the largest thing on the page: 56, 40, 28 and 24 px from
  huge to phone. Its digits roll, each in a place of its own width.
- Under 1200 px the price list gets narrower, and under 1024 px it moves below
  the chart and the form. Where the orders table has no room for its columns
  it uses the two-line rows of the phone.
- **Nothing moves when a text changes.** Every text that can appear has its
  place from the start: the result of an order, an error, a notice, an empty
  list. Numbers use digits of equal width.
- The number of price rows depends on the window, never on the data. The best
  prices stand next to the gap row. A side without offers says so in the same
  space.

## The order form is never lost

The trade page stays mounted while the Engines page is open, behind the phone
tabs, under the account windows and through a resize. What somebody typed is
still there when they come back, also after opening an account from the form.

A click on a price writes it into the form. It never sends an order. Only the
Buy and Sell button does that, once per press.

## Your order

- The large line says what the order did, or that it waits and for which price.
  The words come from `src/trading/result.ts`, and the panel is the form's only
  live region. What the reader can do about an order without an answer is a
  button in the same place.
- The stops are those of `src/orders/life.ts`, the same as under My orders, with
  their labels only. At the foot of the large panel stand the newest log
  position of the core and the newest entry of the matching engine's journal.
  The small panel names only the stop the order is at.

## Motion

- Motion shows something that happened: a digit of the price, the depth of the
  book, a trade that hit a price, a new trade in the list, a stop reached.
  Nothing lights up for a first book or tape, or for one after a reconnect.
- When the trades of an order are known, a light goes from the button to the
  price, to the trade and to the balance. It is a replay of about two seconds,
  and the panel says that it is slower than it happened. A place that is not in
  sight is left out. No word, number or button waits for it.
- Only transform and opacity move, but for the light that runs along the arc of
  the night screen. A new animation takes the place of the one
  that runs on the same element, so a burst never queues them.
- With less motion asked for nothing moves, and on the phone there is no light.

## When something is wrong

- **The market feed is down.** The last prices stay on screen with the time
  they are from, and the form is closed. A new connection is not enough to
  open it: it opens with the first current book.
- **New orders are closed.** The form says why in one of four ways: trading is
  paused, no new orders are taken because they cannot be traded, the exchange
  is closed, or it is checking itself. A check of less than a second closes the
  button without a word. Cancelling stays open. A reason the page does not know
  reads as a pause; no code of the exchange is ever shown.
- **The exchange is closed for the night.** An open page closes the form at once
  and says so in the market row, and stays until the prices stop. Then, or when
  the page is opened during the night, the night screen stands in its place: that
  the closing is planned, the opening time on the exchange's clock and the
  reader's, how long it still takes, a sentence on what closing hours are, and an arc over the
  horizon with a point where the night is now. While the exchange closes and
  opens, its four steps stand on the arc. Every time comes from the exchange;
  without one there is no arc. An answer never covers an exchange that works. A fault is never called planned:
  without an answer, or with "open", the page says that the markets are
  unavailable, and a late opening is only "Closed".
- **An order is refused after it was accepted.** The matching engine decides
  after the core. The form says so for the order it follows. Any other
  refusal, or one that arrives while the form is out of sight, becomes a
  notice in the market row that stays until it is closed. An accepted order
  never disappears in silence.
- **A leader election.** The top bar says it; the waiting is part of what
  there is to see.

## The engines

- A node away for a planned update is "Updating", in blue. Only the server says
  that an update runs; any other node that is away stays "down".
- Only the clusters' own positions are called log positions. The matching
  engine's journal and egress sequences are named as what they are.
- A difference between two times is shown only when one clock measured both.
- A stream that is down leaves dashes, not the last values.
- A state hash that differs is shown and names the node.
- Every node's log is a tape of the last 100 seconds. A bar is what the node
  applied between two readings, as wide as the time between them and as high as
  the bytes per second. A node that did not answer has a thin line, a stretch
  the page did not see is empty. The tape starts empty when the page is opened:
  the stream has no history, and nothing is made up for it.
- A full lane is a little over twice the usual rate. A node that reads what it
  missed fills its lane and leaves the scale alone. The numbers are under the
  pointer.
- Green on a tape is the node that led then. Snapshots, a new leader and a time
  without one are named above the lanes.
- The lights between the clusters show a direction and how much goes there, not
  single orders. Without a reading there are none.
- The page has no buttons: it shows real engines and does nothing to them.
- With less motion asked for the tapes step once a second, and nothing else
  moves.

## Colour, type and shape

One dark theme. The tokens are in the `@theme` block of `src/index.css`, and
components use nothing else: no colour values in a component.

- Blue is for what can be pressed or is selected: `blue` as a ground under white
  text, `link` where the blue itself is read or has to be seen. Green and red are
  for buying and selling, and red also for what failed. Yellow marks a state
  that closes the form.
- Colour is never the only sign: there is always a word with it. The reader's
  own trades in the list say "You"; only a trade id both feeds carry makes one
  theirs. In the price list "You" stands at every price where
  the reader has a resting order, and the title of a side counts the ones beyond
  its last row. A stop order that has not started is not in the book and has no
  mark.
- The chart draws on a canvas and cannot read the tokens, so
  `src/components/Chart/palette.ts` repeats them. A test compares the two.
- IBM Plex Sans in 400, 500 and 600, served with the page.

## Accessibility

- Text has a contrast of at least 4.5:1 on every background it stands on. The
  token test lists the pairs; a new pair goes into that list.
- Everything works with the keyboard. Each side of the price list is one tab
  stop and the arrow keys walk it. In the market list the keyboard stays in
  the search field.
- A window takes the focus, keeps it, closes with Esc and gives it back.
- Touch targets on the phone are at least 44 px, also where the drawn button
  is smaller.
- The result of an order is announced. Moving prices are not.

## Data

- Money is decimal text from the field to the gateway, never a floating point
  number. Prices on screen may be numbers; nothing is sent from them without
  going through the form.
- Personal numbers carry `data-ph-mask`. Analytics events say what somebody
  did, never an amount.
- Signed out, the page asks for no personal data and sends no credential.

## Adding something

1. Say which of the two purposes it serves.
2. Find its place in all four sizes, with its longest text, and what it says
   when the value is unknown.
3. Do not take the space from the form.
