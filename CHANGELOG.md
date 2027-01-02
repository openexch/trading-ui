# Changelog

All notable changes to `trading-ui` (the Open Exchange trading and admin web
interface) are documented here. The stack (`match`, `oms`, `admin-gateway`,
`trading-ui`, `assets`) is versioned together; one version spans all five repos.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- 1022 assets show their logo, up from seven. The files are served with the page;
  sources and licences are in `public/currencies/README.md`. Any other asset
  shows its first letter as before.
- When the exchange is closed for a planned time the page says until when, on your
  clock too, and shows the steps while it closes and opens. It says that the
  closing is planned, how long it still takes and what closing hours are. Off unless
  `VITE_EXCHANGE_STATUS_URL` is set.
- A market added while the page is open appears in the market list without a
  reload, when the exchange first names it or after a reconnect. The chosen
  market, the open order form and the connections stay as they are.

### Changed
- The market list is ready for an exchange with hundreds of markets: a search
  shows first the markets that start with the text, and with more than three
  quote currencies the less common ones are in a menu.
- The page is dark and moves with the market: the last price is large and its
  digits roll, a price lights up when a trade hits it, new trades slide in with
  a bar for their size, and the chart has a pulsing dot at the last price and
  marks the trades of your order.
- The price list marks the prices where you have an order, and says how many of
  your orders stand beyond the prices on screen.
- What became of an order has a panel of its own under the form, "Your order",
  with its way through the exchange as a few stops and its log positions. When
  its trades are known a light replays that way across the page. The page no
  longer says how long an answer took.
- The Engines page draws every node's log as a tape that moves with the clock:
  who led, who was away and caught up, and where the snapshots are, for the last
  100 seconds. Between the clusters lights show orders going down and trades
  coming back. The two-minute rate charts are gone.
- Balances move the moment the user stream says so. They were read every five
  seconds, and one failed read took them off the screen; now the last amounts
  stay until both the stream and the gateway are out of reach.
- The cost and average price of an order come with its fills, without a read of
  the history.
- A new trade page built around the order form: it is always on screen, says in
  a sentence what an order will do and then what became of it. Prices, recent
  trades, the chart, orders and balances stand around it in four layouts, from
  the phone to very wide screens. A demo account opens with one button, the
  market list has a search, each order opens its path through the core and the
  matching engine, and the engines have a page of their own. The depth ladder,
  the movable panels, the themes and one-click trading are gone.
- Every refusal is said in the page's own words: what happened, whether the
  order was taken, and what to do. No text of an answer reaches the screen.
- The form says why the exchange takes no new orders: trading is paused, orders
  cannot be traded for now, the exchange is closed, or it is checking itself. An
  order that could not be done in time says so.

## [0.5.0-beta] - 2026-07-27

The durability release. For the trading UI the change is a subtraction: the
admin console leaves the trading surface entirely.

### Changed
- The duplicate admin console is retired from the trading UI and the last of
  its leftovers deleted (#82, #84). It lives in its own repo behind its own
  access control; keeping a second copy here meant the two had to be designed
  as one, which is why the admin surface never got a design of its own.
- The UI points at `openexchange.dev` (#81).

### Fixed
- Deposit and withdraw used 1-based asset ids against a 0-based API, so the
  wrong asset was credited (#80).
- The react-router CSRF advisory is closed (#83).

## [0.4.0-beta] - 2026-07-22

Trader-first UI on a version-chained order book; the admin console moves out
to admin-gateway.

### Added
- Trader-first desktop layout: always-visible order rail, stable chart,
  smooth market switching (#39); full 20+20 order book always on screen
  (#40); brand-ink dark theme visual identity — hero price, spread-row
  signature (#41).
- Version-chained order book synchronization (v4 protocol) (#35).
- Tick-aware order form + visible order rejections (#37); friendly text for
  engine/OMS reject reasons (#72); sign-in with backend-scoped orders,
  working history, taker-side tape colors (#36).
- Persistent cluster activity log in the topbar (#71).

### Fixed
- Order book depth and staleness after tab switches (#34).
- Chart: candle times rendered in the local timezone — was 3h behind (#57);
  settled candle keeps its final value on rollover (#69); single
  current-price label on the axis (#70).
- Tick arrows no longer flicker — persistent direction, reserved width (#42);
  scrolling over a focused number input no longer changes its value (#38);
  stable seq key for the trade tape (#63).
- Footer shows the real stack version, not a hardcoded v1.0.0 (#59).

### Changed
- The admin console (built up here through #43-#45, #52-#56, #64-#68) was
  extracted into a standalone subproject under admin-gateway
  (openexch/admin-gateway#91); this repo is now the trading UI proper.
- tsc emit artifacts dropped from the repo and ignored (#46).
- Contact email is info@openexch.io (#58).

## [0.3.0-beta] - 2026-07-05

The beta hardening release: authenticated requests, a precision-safe wire,
and the first app-level test suite.

### Added
- Bearer-token authentication; `userId` is no longer sent in request bodies
  (identity comes from the token) (#26).
- App smoke test suite: renders the real `<App/>` under jsdom and asserts
  mount, market WebSocket connection, and exact order-submit wire format
  (#31).
- Trivy dependency and secret scanning in CI (#31).

### Changed
- Adopted the openexch.io design system: blue AA-contrast palette, OS-level
  theme detection, chrome FX (#23).
- Market-data WebSocket messages are conflated and dispatched once per
  animation frame (#29).
- Consumes the frozen OMS wire: money as exact decimal strings, ids as JSON
  strings end to end (#30).

### Fixed
- Open Orders cancel/edit uses `omsOrderId` with precision-safe big-id
  handling (#28).

## [0.2.0-alpha] - 2026-06-28

- First tagged release, aligned with the Open Exchange v0.2.0-alpha stack.
- Modernized trading and admin UI: Tailwind v4, dual light/dark theme (#16);
  React 19 plus Vite 8 major upgrade (#15).

[0.3.0-beta]: https://github.com/openexch/trading-ui/compare/v0.2.0-alpha...v0.3.0-beta
[0.2.0-alpha]: https://github.com/openexch/trading-ui/releases/tag/v0.2.0-alpha
