# Open Exchange — Trading UI

Web-based trading interface for the Open Exchange ultra-low-latency matching engine. Built with React, TypeScript, and Vite.

## Features

- An order form that says in one sentence what the order will do, and afterwards what became of it
- Orders for now or at your price, and stop, stop with a price, trailing stop, iceberg, post-only, IOC and FOK
- A demo account with one button: no e-mail and no password
- Live prices, recent trades and a candlestick chart, for any number of markets
- Every order opens its path through the core and the matching engine, with times and log positions
- Both engine clusters in the top bar, and an Engines page with their nodes, snapshots and elections
- Layouts for the phone, the laptop and very wide screens

[DESIGN.md](DESIGN.md) says why the page looks and behaves the way it does.

## Tech Stack

- **React 19** + **TypeScript**
- **Vite** — dev server and build tooling
- **lightweight-charts** — financial charting
- **WebSocket** — real-time market data streaming

## Getting Started

### Prerequisites

- Node.js 22+
- Running backend services: the REST gateway (`oe-gateway`, `/api/v2`), the user
  stream (`oe-stream`, `/ws/v2`) and the market-data service (`oe-marketdata`,
  `/ws` and `/api/candles`)

### Install & Run

```bash
npm install
npm run dev
```

The dev server starts on port 80 (override with `npm run dev -- --port 5173`
if you cannot bind privileged ports) with proxies configured for:

| Path | Target |
|------|--------|
| `/ws/v2` | `ws://localhost:8081` (user stream, `oe-stream`) |
| `/ws` | `ws://localhost:8083` (market data, `oe-marketdata`) |
| `/api/v2` | `http://localhost:8080` (REST gateway, `oe-gateway`) |
| `/api/candles` | `http://localhost:8083` (candles, `oe-marketdata`) |

### Build

```bash
npm run build
npm run preview
```

Build variables (unset means same origin, through the proxies above):

| Variable | Value |
|---|---|
| `VITE_ORDER_API_URL` | origin of the REST gateway (serves `/api/v2`) |
| `VITE_STREAM_WS_URL` | the full `/ws/v2` URL of the user stream; never derived from the REST origin |
| `VITE_MARKET_WS_URL` | origin of the market-data service (`/ws`); the `/api/candles` base is derived from it |

| `VITE_EXCHANGE_STATUS_URL` | optional: a public address that says when the exchange is closed for a planned time (see below) |

The gateway and the market-data service must list the UI's origin in
`GATEWAY_CORS_ORIGINS` and `MD_CORS_ORIGINS`. The market list (symbols, assets,
ticks, price ranges) comes from `GET /api/v2/markets`.

### Closed hours

An exchange whose servers are off cannot say that it is closed. With
`VITE_EXCHANGE_STATUS_URL` set, the page asks that address (`GET`, no
credentials) when it loads and when something is wrong, and shows a night screen
while the exchange is closed. The answer has five fields; all but `state` may be
`null`:

```json
{"state":"closed","since":"2026-12-27T21:00:00Z","opensAt":"2026-12-28T03:00:00Z","zone":"Europe/Istanbul","step":null}
```

`state` is `open`, `closing`, `closed`, `opening` or `late` (closed, and the
opening time is not known). For two minutes after a planned `opensAt` the page takes
`late` as the start of the opening. `since` is the moment trading stopped. `step` is the
step from 1 to 4 that runs while it closes or opens. The address must allow the
page's origin. Any other answer, or none, changes nothing on the page.

## Project Structure

```
src/
  page/        the trade page: layout, market data, market list, price list, chart card
  orderform/   the order form
  trading/     the form's rules: amounts, checks, what is sent, what became of it
  orders/      my orders, an order's path, my balance
  account/     the account window and menu
  engines/     the strip in the top bar and the Engines page
  components/  the chart
  ledger/      engine status and order trail from the wire
  hooks/       WebSocket and REST
  api/         decoding of what the services send
  markets/     the market list from the gateway
  ui/          popover and dialog
  analytics.ts
```

## Analytics (optional, off by default)

**A clone of this repository sends nothing anywhere.** `posthog-js` is behind a
dynamic import gated on `VITE_POSTHOG_KEY`; with no key it is not in the bundle at
all (verified in a keyless build: zero occurrences of the string `posthog`). We set
a key for the hosted demo at trade.openexchange.dev. If you deploy this UI, you get
analytics only if you configure your own project.

```bash
VITE_POSTHOG_KEY=phc_...   # write-only project key, safe in a public bundle
VITE_POSTHOG_HOST=         # optional; defaults to /ph (see functions/ph/)
VITE_POSTHOG_ALLOWED_HOSTS= # optional; comma-separated hostnames that may report, empty = all
```

Three rules the implementation enforces, in `src/analytics.ts`:

| Rule | How |
|---|---|
| **No money values in events** | Events carry the shape of an action, never its amounts: side, order type, market, reject reason, round-trip latency. `scrubMoney()` strips any property whose name looks monetary and runs again in `before_send`, so a forgetful call site cannot leak one. Covered by `src/__tests__/analytics.test.ts`. |
| **Anonymous** | `sessionStorage`, no cookie, and the signed-in user is never identified. The cost is real: "how many people who registered went on to trade" is not answerable from this data. |
| **Never break the app** | This is the front end of an exchange. Every entry point is guarded, failures are swallowed, and the SDK is lazily imported so a blocked CDN cannot delay the order form. |

Session recordings mask every input, and also every element tagged
`data-ph-mask`: balances, the amounts and prices of your orders, and the
sentence and result in the order form. `maskAllInputs` does not cover those, because they
are rendered as text rather than typed into a field. Do Not Track and Global
Privacy Control both switch analytics off before any request is made.

`functions/ph/[[path]].ts` is a Cloudflare Pages Function that proxies `/ph/*` to
PostHog's EU endpoints, so a content blocker does not silently skew the numbers.
It changes nothing about where data ends up.

## License

Licensed under the Apache License 2.0. See [LICENSE](LICENSE) for details.
