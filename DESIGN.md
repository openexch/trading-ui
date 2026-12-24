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
- The form says in one sentence what the order will do before it is sent, and
  in one box what became of it after.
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
| base | 769 px | chart over my orders, then prices or recent trades, then the form |
| wide | 1840 px | the same, and my balance gets a box under the form |
| huge | 2400 px | recent trades get a column of their own |

- Text is 14 px, 13 px for what stands beside it; 16 px is for a typed number
  and a title. Chosen buttons are medium, only prices, titles and the main
  button are semibold.
- A log position counts up to its new value and never past it. A node's row
  shows the position that node has applied, never the one its leader announced.
- **The form never changes size.** It needs 648 px. The chart and the lists
  take what a higher window has to give. A lower window scrolls; nothing
  covers anything.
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

## When something is wrong

- **The market feed is down.** The last prices stay on screen with the time
  they are from, and the form is closed. A new connection is not enough to
  open it: it opens with the first current book.
- **New orders are closed.** The form says why in one of four ways: trading is
  paused, no new orders are taken because they cannot be traded, the exchange
  is closed, or it is checking itself. A check of less than a second closes the
  button without a word. Cancelling stays open. A reason the page does not know
  reads as a pause; no code of the exchange is ever shown.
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
- On a large screen the height left under the cards holds the write rates: each
  log in bytes per second, the journal in entries per second, for the last two
  minutes. The line holds only what the page has received since it was opened,
  and a stretch it did not see is a gap.

## Colour, type and shape

One light theme. The tokens are in the `@theme` block of `src/index.css`, and
components use nothing else: no colour values in a component.

- Blue is for what can be pressed or is selected. Green and red are for buying
  and selling, and red also for what failed. Yellow marks a state that closes
  the form.
- Colour is never the only sign: there is always a word with it.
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
