// SPDX-License-Identifier: Apache-2.0
/**
 * The Engines page: every node's log as a tape that moves with the clock, and
 * what goes between the two clusters. Everything comes from the `engine` and
 * `election` frames (engineStore). Without a current frame every value is a
 * dash, the tape stands empty from there on, and the rows keep their places.
 */
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { CLUSTER_KEYS, CLUSTER_NAME } from '../ledger/engine';
import type { ClusterKey, EngineBridge, EngineNode } from '../ledger/engine';
import { shownStatus, useEngine } from '../ledger/engineStore';
import { NONE, formatAgo, formatSeq, shortHash } from '../ledger/format';
import type { PageSize } from '../page/ports';
import { CountUp } from './CountUp';
import { Flow, Tape } from './Tape';
import { useEngineTapes } from './engineTape';
import type { Reading } from './engineTape';
import {
  STEP,
  behindText,
  clusterView,
  distance,
  electionText,
  isDown,
  machineText,
  nodeErrorText,
  smallMachinesText,
  snapshotText,
  stateCheckText,
  stepOf,
  verdict,
} from './engineView';
import type { ClusterView, Tone } from './engineView';
import { bytesRate } from './tapeDrawing';
import type { Lanes } from './tapeDrawing';
import { DOT } from './tones';

const WHAT: Readonly<Record<ClusterKey, string>> = {
  core: 'Holds the balances and checks every order.',
  matchingEngine: 'Matches buyers with sellers.',
};

/** Rows drawn before the first frame has named the nodes. */
const USUAL_NODES = 3;

const BADGE = {
  leader: 'bg-buy text-page font-semibold',
  plain: 'bg-rule text-ink',
  update: 'bg-selected text-link font-medium',
  warn: 'bg-caution-bg text-caution font-medium',
  bad: 'bg-bad-bg text-bad font-semibold',
} as const;

const ROLE: Readonly<Record<string, { word: string; badge: string }>> = {
  leader: { word: 'Leader', badge: BADGE.leader },
  follower: { word: 'Follower', badge: BADGE.plain },
  candidate: { word: 'Candidate', badge: BADGE.warn },
  unreachable: { word: 'Unreachable', badge: BADGE.bad },
};

/** Under this the words of a node stand over its lane, not beside it. */
const BESIDE_MIN = 1140;

const TOP_BAR = 56;
const HEAD: Readonly<Record<PageSize, number>> = { phone: 0, base: 64, wide: 72, huge: 92 };
const BAND: Readonly<Record<PageSize, number>> = { phone: 0, base: 72, wide: 88, huge: 112 };
/** The facts of a cluster need this much. */
const CLUSTER_MIN = 292;
const CLUSTER_MAX = 560;

/** The lanes of one cluster, counted from the window so no reading moves the
 *  page. */
export function lanesFor(size: PageSize, width: number, height: number, nodes: number): Lanes {
  const [top, foot] = [34, 30];
  if (size === 'phone' || width < BESIDE_MIN) {
    const [offset, lane] = [66, 46];
    const pitch = offset + lane + 14;
    return { height: top + nodes * pitch - 14 + foot, top, pitch, offset, lane };
  }
  const left = Math.floor((height - TOP_BAR - HEAD[size] - BAND[size] - 16) / 2);
  const total = Math.max(CLUSTER_MIN, top + foot + nodes * 76, Math.min(CLUSTER_MAX, left));
  const pitch = (total - top - foot + 12) / nodes;
  return { height: total, top, pitch, offset: 0, lane: pitch - 12 };
}

/** The browser's clock for "14 min ago", which grows without a frame. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function Big({ label, tone = '', children }: { label: string; tone?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[13px] leading-[18px] text-secondary">{label}</div>
      <div className={`truncate text-[20px] leading-7 font-semibold tabular-nums ${tone}`}>{children}</div>
    </div>
  );
}

function Fact({ label, tone = '', tall = false, children }: { label: string; tone?: string; tall?: boolean; children: string }) {
  return (
    <div className={`grid grid-cols-[92px_minmax(0,1fr)] gap-x-2 text-[13px] leading-[18px] tabular-nums ${tall ? 'h-9' : 'h-[21px]'}`}>
      <dt className="text-secondary">{label}</dt>
      <dd title={children} className={`m-0 ${tall ? 'line-clamp-2' : 'truncate'} ${tone}`}>
        {children}
      </dd>
    </div>
  );
}

/** One row's node: null values are a frame that does not say, or no frame. */
interface Row {
  id: number | null;
  node: EngineNode | null;
}

function hashTitle(n: EngineNode | null, now: number): string | undefined {
  if (n === null) return undefined;
  const { stateHash, kind, position, atMs } = n.snapshot;
  if (stateHash === null) return kind === 'stub' ? 'This snapshot holds no state' : undefined;
  const from = position === null ? '' : `, snapshot at ${formatSeq(position)}${atMs === null ? '' : `, ${formatAgo(atMs, now)}`}`;
  return `State hash ${stateHash}${from}`;
}

function NodeWords({ row, differs, updating, large, now }: { row: Row; differs: boolean; updating: boolean; large: boolean; now: number }) {
  const n = row.node;
  const step = n && !isDown(n) ? stepOf(n) : null;
  const role = updating ? { word: 'Updating', badge: BADGE.update } : step ? { word: STEP[step].word, badge: BADGE.warn } : n?.role ? ROLE[n.role] : { word: NONE, badge: BADGE.plain };
  // What the node itself has applied. A follower's commit position can be the
  // one its leader announced, which moves on while the node is catching up.
  const applied = n?.appliedPosition ?? null;
  const machine = machineText(n?.machine ?? null);
  return (
    <>
      <div className={`flex items-center gap-2.5 ${large ? 'h-7' : 'h-6'}`}>
        <h3 className={`m-0 flex-none font-semibold ${large ? 'text-[18px]' : 'text-[15px]'}`}>Node {row.id ?? NONE}</h3>
        <span data-role title={n ? nodeErrorText(n) : undefined} className={`flex-none rounded-full px-2.5 text-[13px] leading-5 ${role.badge}`}>
          {role.word}
        </span>
        <span className="flex-1" />
        <span data-version title={n?.buildCommit ? `Version, build commit ${n.buildCommit}` : 'Version'} className="truncate text-[13px] text-secondary">
          {n?.version ?? ''}
        </span>
        <span data-hash title={hashTitle(n, now)} className={`flex-none text-[13px] tabular-nums ${differs ? 'font-semibold text-bad' : 'text-secondary'}`}>
          <span className="sr-only">State hash </span>
          {shortHash(n?.snapshot.stateHash ?? null)}
        </span>
      </div>
      <div className={`truncate tabular-nums ${large ? 'h-6 text-base leading-6' : 'h-5 text-sm leading-5'}`}>
        <CountUp value={applied} />
        <span className="text-secondary">, {behindText(n?.behindBytes ?? null)} behind</span>
      </div>
      <div data-machine title={machine === NONE ? undefined : machine} className={`h-5 truncate leading-5 text-secondary tabular-nums ${large ? 'text-sm' : 'text-[13px]'}`}>
        {machine}
      </div>
    </>
  );
}

function leaderBig(v: ClusterView): string {
  switch (v.leader.kind) {
    case 'node':
      return `Node ${v.leader.id}`;
    case 'choosing':
      return 'Choosing';
    case 'none':
      return 'None';
    case 'unknown':
      return NONE;
  }
}

/** The facts, the tape and the nodes, in columns the band below shares. */
const COLUMNS: Readonly<Record<PageSize, string>> = {
  phone: '',
  base: 'grid grid-cols-[320px_minmax(0,1fr)_330px]',
  wide: 'grid grid-cols-[370px_minmax(0,1fr)_370px]',
  huge: 'grid grid-cols-[430px_minmax(0,1fr)_410px]',
};

const POSITION: Readonly<Record<PageSize, string>> = {
  phone: 'text-[28px] leading-10',
  base: 'text-[30px] leading-10',
  wide: 'text-[36px] leading-[46px]',
  huge: 'text-[48px] leading-[58px]',
};

const NOBODY: ReadonlySet<number> = new Set();

function ClusterCard({ v, rows, size, lanes, now, readings, current }: { v: ClusterView; rows: Row[]; size: PageSize; lanes: Lanes; now: number; readings: readonly Reading[]; current: boolean }) {
  const beside = lanes.offset === 0;
  const large = beside && size === 'huge';
  const leaderless = v.leader.kind === 'choosing' || v.leader.kind === 'none';
  const differs = new Set(v.differs?.nodes ?? []);
  const rate = v.known && current ? (readings[readings.length - 1]?.rate ?? null) : null;
  const up = v.known ? new Set(v.cluster.nodes.filter(n => n.role !== null && !isDown(n)).map(n => n.id)) : NOBODY;
  const words = rows.map((row, i) => (
    <div
      key={row.id ?? `row-${i}`}
      data-node={row.id ?? undefined}
      data-row
      style={{ top: lanes.top + i * lanes.pitch + (beside ? Math.max(0, (lanes.lane - (large ? 72 : 64)) / 2) : 0) }}
      className={`pointer-events-none absolute *:pointer-events-auto ${beside ? 'inset-x-0 pr-5 pl-4' : 'inset-x-0'}`}
    >
      <NodeWords row={row} differs={row.id !== null && differs.has(row.id)} updating={row.id !== null && row.id === v.updating} large={large} now={now} />
    </div>
  ));
  return (
    <section
      aria-labelledby={`engine-${v.key}`}
      data-cluster={v.key}
      data-tone={v.tone}
      style={beside ? { height: lanes.height } : undefined}
      className={`min-w-0 rounded-lg border border-rule bg-surface ${beside ? COLUMNS[size] : 'px-4 pt-4'}`}
    >
      <div className={`flex min-w-0 flex-col ${beside ? 'justify-center px-5' : ''}`}>
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className={`size-2 flex-none rounded-full ${DOT[v.tone]}`} />
          <h2 id={`engine-${v.key}`} className="m-0 text-[17px] leading-7 font-semibold">
            {CLUSTER_NAME[v.key]}
          </h2>
        </div>
        <p className="m-0 truncate text-sm leading-5 text-secondary">{WHAT[v.key]}</p>
        <div className="mt-2 text-[13px] leading-[18px] text-secondary">Log position, bytes</div>
        <div className={`truncate font-semibold tracking-tight tabular-nums ${POSITION[size]}`}>
          <CountUp value={v.position} />
        </div>
        <div className="mt-1.5 grid grid-cols-[1.1fr_.6fr_1.3fr] gap-x-3">
          <Big label="Leader" tone={leaderless ? 'text-caution' : ''}>
            {leaderBig(v)}
          </Big>
          <Big label="Term">{v.cluster.term ?? NONE}</Big>
          <Big label="Written">{rate === null ? NONE : bytesRate(rate)}</Big>
        </div>
        <dl className="mt-2 mb-0">
          <Fact label="State check" tone={v.differs ? 'font-semibold text-bad' : ''}>
            {stateCheckText(v)}
          </Fact>
          <Fact label="Last snapshot">{snapshotText(v, now)}</Fact>
          <Fact label="Last election" tall>
            {electionText(v, now)}
          </Fact>
        </dl>
      </div>
      <div className="relative min-w-0" style={{ height: beside ? undefined : lanes.height }}>
        <Tape cluster={v.key} lanes={lanes} readings={readings} ids={rows.map(r => r.id)} leader={v.leader.kind === 'node' ? v.leader.id : null} up={up} />
        {!beside && words}
      </div>
      {beside && <div className="relative min-w-0">{words}</div>}
    </section>
  );
}

const PILL = 'absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-rule bg-page px-3.5 text-sm leading-7 font-medium whitespace-nowrap';

function Bridge({ bridge, size, beside, down, up }: { bridge: EngineBridge | null; size: PageSize; beside: boolean; down: number | null; up: number | null }) {
  return (
    <section aria-labelledby="engine-bridge" data-bridge style={beside ? { height: BAND[size] } : undefined} className={beside ? `${COLUMNS[size]} items-center border-x border-transparent` : 'px-4 py-3'}>
      <div className={beside ? 'px-5' : ''}>
        <h2 id="engine-bridge" className="m-0 text-base leading-6 font-semibold">
          Between the two
        </h2>
        <p className="m-0 truncate text-sm text-secondary">Orders go down, trades come back up.</p>
      </div>
      <div className={`relative ${beside ? 'h-full' : 'my-2 h-20'}`}>
        <Flow down={down} up={up} />
        <span className={`${PILL} left-1/4 text-beam`}>Orders to match</span>
        <span className={`${PILL} left-3/4 text-buy`}>Trades to book</span>
      </div>
      <div className={`grid grid-cols-[1.4fr_1fr] gap-x-3 ${beside ? 'pr-5 pl-4' : ''}`}>
        <Big label="Journal entries written"><CountUp value={bridge?.meJournalSeq ?? null} /></Big>
        <Big label="Core still to read">{formatSeq(distance(bridge?.entriesBehind ?? null))}</Big>
      </div>
    </section>
  );
}

const VERDICT_INK: Readonly<Record<Tone, string>> = { ok: '', none: '', update: 'text-link', warn: 'text-caution', bad: 'text-bad' };

const TITLE: Readonly<Record<PageSize, string>> = {
  phone: 'line-clamp-2 h-12 text-[18px] leading-6',
  base: 'truncate text-[21px] leading-7',
  wide: 'truncate text-[24px] leading-8',
  huge: 'truncate text-[30px] leading-10',
};

export function EnginesPage({ size, width, height }: { size: PageSize; width: number; height: number }) {
  const tapes = useEngineTapes();
  const s = useEngine();
  const now = useNow();
  const phone = size === 'phone';
  const status = shownStatus(s);
  const say = verdict(s);
  const cut = say.text.indexOf('. ') + 1;
  const [title, rest] = cut > 0 ? [say.text.slice(0, cut - 1), say.text.slice(cut + 1)] : [say.text.replace(/\.$/, ''), ''];

  // Which nodes there are does not change with the connection: a lost one
  // keeps their names and drops their values.
  const rowsOf = (key: ClusterKey): Row[] => {
    const nodes = s.status?.[key].nodes ?? [];
    if (nodes.length === 0) return Array.from({ length: USUAL_NODES }, () => ({ id: null, node: null }));
    return nodes.map(n => ({ id: n.id, node: status ? n : null }));
  };
  const card = (key: ClusterKey) => {
    const rows = rowsOf(key);
    return <ClusterCard v={clusterView(key, s)} rows={rows} size={size} lanes={lanesFor(size, width, height, rows.length)} now={now} readings={tapes[key]} current={tapes.current} />;
  };
  const [core, matchingEngine] = CLUSTER_KEYS;
  const orders = tapes.current ? (tapes.matchingEngine[tapes.matchingEngine.length - 1]?.rate ?? null) : null;

  return (
    <div className="bg-page pb-4 text-ink">
      <h1 className="sr-only">Engines</h1>
      <div style={phone ? undefined : { height: HEAD[size] }} className={phone ? 'px-4 py-3' : 'flex items-center gap-6 px-5'}>
        <div className="min-w-0 flex-1">
          <p title={say.text} data-verdict={say.tone} className={`m-0 font-semibold tracking-tight ${TITLE[size]} ${VERDICT_INK[say.tone]}`}>
            {title}
          </p>
          <p data-rest title={rest} className={`m-0 text-sm leading-5 text-secondary ${phone ? 'line-clamp-2 h-10' : 'h-5 truncate'}`}>
            {rest}
          </p>
        </div>
        <p data-small className={`m-0 flex-none text-sm leading-5 text-secondary ${phone ? 'h-5 truncate' : ''}`}>
          {smallMachinesText(status)}
        </p>
      </div>
      <div className={phone ? 'px-3' : 'px-4'}>
        {card(core)}
        <Bridge bridge={status?.bridge ?? null} size={size} beside={!phone && width >= BESIDE_MIN} down={orders} up={tapes.journal} />
        {card(matchingEngine)}
      </div>
    </div>
  );
}
