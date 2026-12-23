// SPDX-License-Identifier: Apache-2.0
/**
 * The Engines page: both clusters as their own logs see them, and the way
 * from a match to a balance. Everything comes from the `engine` and
 * `election` frames (engineStore). Without a current frame every value is a
 * dash and the rows keep their places.
 */
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { CLUSTER_KEYS, CLUSTER_NAME } from '../ledger/engine';
import type { ClusterKey, EngineBridge, EngineNode } from '../ledger/engine';
import { shownStatus, useEngine } from '../ledger/engineStore';
import { CountUp } from './CountUp';
import { NONE, formatAgo, formatSeq, shortHash } from '../ledger/format';
import type { PageSize } from '../page/ports';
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
import { useEngineRates } from './engineHistory';
import type { RatePoint } from './engineHistory';
import { RateChart } from './RateChart';
import { DOT } from './tones';

const WHAT: Readonly<Record<ClusterKey, string>> = {
  core: 'Holds the balances and checks every order.',
  matchingEngine: 'Matches buyers with sellers.',
};

/** Rows drawn before the first frame has named the nodes. */
const USUAL_NODES = 3;

const ROLE: Readonly<Record<string, { word: string; ink: string }>> = {
  leader: { word: 'Leader', ink: 'font-semibold' },
  follower: { word: 'Follower', ink: 'font-normal text-secondary' },
  candidate: { word: 'Candidate', ink: 'font-semibold text-caution' },
  unreachable: { word: 'Unreachable', ink: 'font-semibold text-bad' },
};

const CARD = 'min-w-0 rounded-lg border border-rule bg-surface py-4';

/** What the page takes besides the charts: the bar, the title row and the
 *  cards' own rows, with the journal card below them on a wide screen. */
const FIXED: Partial<Record<PageSize, number>> = { wide: 732, huge: 618 };
const CHART_MIN = 160;
const CHART_MAX = 900;

/** The charts take the height a large screen leaves empty; 0 is no charts.
 *  Counted from the window, so no reading moves the page. */
export function chartHeight(size: PageSize, height: number): number {
  const fixed = FIXED[size];
  if (fixed === undefined || height - fixed < CHART_MIN) return 0;
  return Math.min(height - fixed, CHART_MAX);
}

const bytesRate = (rate: number) => `${(rate / 1000).toFixed(rate < 10_000 ? 1 : 0)} KB/s`;
const entriesRate = (rate: number) => `${rate.toFixed(rate < 10 ? 1 : 0)}/s`;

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
      <div className="text-sm text-secondary">{label}</div>
      <div className={`truncate text-[24px] leading-[38px] font-semibold tabular-nums ${tone}`}>{children}</div>
    </div>
  );
}

function Fact({ label, tone = '', tall = false, children }: { label: string; tone?: string; tall?: boolean; children: string }) {
  return (
    <div
      className={`grid grid-cols-[120px_minmax(0,1fr)] items-center gap-x-3 border-t border-rule text-sm tabular-nums ${tall ? 'h-[49px]' : 'h-[37px]'}`}
    >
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

function NodeRows({ row, differs, updating, phone, now }: { row: Row; differs: boolean; updating: boolean; phone: boolean; now: number }) {
  const n = row.node;
  const step = n && !isDown(n) ? stepOf(n) : null;
  const role = updating ? { word: 'Updating', ink: 'font-semibold text-blue' } : step ? { word: STEP[step].word, ink: 'font-semibold text-caution' } : n?.role ? ROLE[n.role] : { word: NONE, ink: 'font-normal text-secondary' };
  const name = `Node ${row.id ?? NONE}`;
  // What the node itself has applied. A follower's commit position can be the
  // one its leader announced, which moves on while the node is catching up.
  const applied = n?.appliedPosition ?? null;
  const position = formatSeq(applied);
  const behind = behindText(n?.behindBytes ?? null);
  const error = n ? nodeErrorText(n) : undefined;
  const hash = shortHash(n?.snapshot.stateHash ?? null);
  const hashInk = differs ? 'font-semibold text-bad' : '';
  const machine = machineText(n?.machine ?? null);
  return (
    <tbody data-node={row.id ?? undefined} className="border-t border-rule">
      {phone ? (
        <tr className="h-11 text-sm tabular-nums">
          <th scope="row" className="pt-1 pl-2 text-left leading-[18px] font-semibold">
            {name}
            <span title={error} className={`block text-[13px] ${role.ink}`}>
              {role.word}
            </span>
          </th>
          <td title={hashTitle(n, now)} className={`pt-1 text-right ${hashInk}`}>
            {hash}
          </td>
          <td title={`${position}, ${behind} behind`} className="truncate pt-1 pr-2 text-right leading-[18px]">
            <CountUp value={applied} />
            <span className="block text-[13px] text-secondary">{behind} behind</span>
          </td>
        </tr>
      ) : (
        <tr className="h-[30px] text-sm tabular-nums">
          <th scope="row" className="truncate pt-1 pl-2 text-left font-semibold">
            {name}
          </th>
          <td title={error} className={`truncate pt-1 ${role.ink}`}>
            {role.word}
          </td>
          <td className="truncate pt-1"><CountUp value={applied} /></td>
          <td className="truncate pt-1">{behind}</td>
          <td title={hashTitle(n, now)} className={`truncate pt-1 ${hashInk}`}>
            {hash}
          </td>
          <td data-version title={n?.buildCommit ? `Build commit ${n.buildCommit}` : undefined} className="truncate pt-1 pr-2">
            {n?.version ?? NONE}
          </td>
        </tr>
      )}
      <tr>
        <td colSpan={phone ? 3 : 6} data-machine title={machine === NONE ? undefined : machine} className="h-[26px] truncate px-2 pb-1.5 text-[13px] leading-5 text-secondary tabular-nums">
          {machine}
        </td>
      </tr>
    </tbody>
  );
}

const HEAD = 'font-medium';

function NodeTable({ v, rows, phone, now }: { v: ClusterView; rows: Row[]; phone: boolean; now: number }) {
  const differs = new Set(v.differs?.nodes ?? []);
  return (
    <table aria-label={`${CLUSTER_NAME[v.key]} nodes`} className="w-full table-fixed border-collapse">
      {phone ? (
        <colgroup>
          <col />
          <col className="w-24" />
          <col className="w-36" />
        </colgroup>
      ) : (
        <colgroup>
          <col className="w-24 max-[1420px]:w-[72px]" />
          <col className="w-[120px] max-[1420px]:w-[92px]" />
          <col />
          <col className="w-28 max-[1420px]:w-[90px]" />
          <col className="w-[122px] max-[1420px]:w-[88px]" />
          <col className="w-20 max-[1420px]:w-[64px]" />
        </colgroup>
      )}
      <thead className="bg-tint text-[13px] text-heading">
        {phone ? (
          <tr className="h-7">
            <th scope="col" className={`pl-2 text-left ${HEAD}`}>Node</th>
            <th scope="col" className={`text-right ${HEAD}`}>State hash</th>
            <th scope="col" className={`pr-2 text-right ${HEAD}`}>Log position</th>
          </tr>
        ) : (
          <tr className="h-7 text-left">
            <th scope="col" className={`pl-2 ${HEAD}`}>Node</th>
            <th scope="col" className={HEAD}>Role</th>
            <th scope="col" className={HEAD}>Log position</th>
            <th scope="col" className={HEAD}>Behind</th>
            <th scope="col" className={HEAD}>State hash</th>
            <th scope="col" className={`pr-2 ${HEAD}`}>Version</th>
          </tr>
        )}
      </thead>
      {rows.map((row, i) => (
        <NodeRows key={row.id ?? `row-${i}`} row={row} differs={row.id !== null && differs.has(row.id)} updating={row.id !== null && row.id === v.updating} phone={phone} now={now} />
      ))}
    </table>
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

function ClusterCard({ v, rows, phone, now, points, chart }: { v: ClusterView; rows: Row[]; phone: boolean; now: number; points: readonly RatePoint[]; chart: number }) {
  const leaderless = v.leader.kind === 'choosing' || v.leader.kind === 'none';
  return (
    <section aria-labelledby={`engine-${v.key}`} data-cluster={v.key} data-tone={v.tone} className={`${CARD} ${phone ? 'px-4' : 'px-5'}`}>
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className={`size-2 flex-none rounded-full ${DOT[v.tone]}`} />
        <h2 id={`engine-${v.key}`} className="m-0 text-base leading-7 font-semibold">
          {CLUSTER_NAME[v.key]}
        </h2>
      </div>
      <p className="m-0 text-sm text-secondary">{WHAT[v.key]}</p>
      <div className={`my-3.5 grid gap-x-4 gap-y-2 ${phone ? 'grid-cols-2' : 'grid-cols-[1.4fr_1fr_.6fr]'}`}>
        <div className={phone ? 'col-span-2' : 'min-w-0'}>
          <Big label="Log position, bytes"><CountUp value={v.position} /></Big>
        </div>
        <Big label="Leader" tone={leaderless ? 'text-caution' : ''}>
          {leaderBig(v)}
        </Big>
        <Big label="Term">{v.cluster.term ?? NONE}</Big>
      </div>
      <NodeTable v={v} rows={rows} phone={phone} now={now} />
      <dl className="mt-2.5 mb-0">
        <Fact label="Last election" tall={phone}>
          {electionText(v, now)}
        </Fact>
        <Fact label="Last snapshot">{snapshotText(v, now)}</Fact>
        <Fact label="State check" tall={phone} tone={v.differs ? 'font-semibold text-bad' : ''}>
          {stateCheckText(v)}
        </Fact>
      </dl>
      {chart > 0 && <RateChart title="Written to the log, per second" points={points} now={now} height={chart} format={bytesRate} />}
    </section>
  );
}

function BridgeCard({ bridge, size, points, now, chart }: { bridge: EngineBridge | null; size: PageSize; points: readonly RatePoint[]; now: number; chart: number }) {
  const column = size === 'phone' || size === 'huge';
  return (
    <section
      aria-labelledby="engine-bridge"
      data-bridge
      className={`${CARD} ${
        column ? 'flex flex-col gap-3 px-4' : 'col-span-full grid grid-cols-[1.4fr_1fr_1fr_1fr] items-center gap-4 px-5'
      }`}
    >
      <div>
        <h2 id="engine-bridge" className="m-0 text-base leading-7 font-semibold">
          From matching to balances
        </h2>
        <p className="m-0 text-sm text-secondary">
          The matching engine writes every trade to a journal. The core reads it and moves the money.
        </p>
      </div>
      <Big label="Written, entries"><CountUp value={bridge?.meJournalSeq ?? null} /></Big>
      <Big label="Read by the core"><CountUp value={bridge?.consumedJournalSeq ?? null} /></Big>
      <Big label="Still to read">{formatSeq(distance(bridge?.entriesBehind ?? null))}</Big>
      {size === 'huge' && chart > 0 && (
        <div className="mt-auto">
          <RateChart title="Journal entries written, per second" points={points} now={now} height={chart} format={entriesRate} />
        </div>
      )}
    </section>
  );
}

const VERDICT_MARK: Readonly<Record<Tone, string>> = {
  ok: '',
  none: '',
  update: 'bg-selected px-2 py-0.5 font-medium',
  warn: 'bg-attention px-2 py-0.5 font-medium',
  bad: 'bg-bad-bg px-2 py-0.5 font-semibold text-bad',
};

const GRID: Readonly<Record<PageSize, string>> = {
  phone: 'flex flex-col gap-3 px-3',
  base: 'grid grid-cols-2 items-start gap-4 px-4 max-[1140px]:grid-cols-1',
  wide: 'grid grid-cols-2 items-start gap-4 px-4',
  huge: 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_520px] items-stretch gap-4 px-4',
};

export function EnginesPage({ size, height }: { size: PageSize; height: number }) {
  const rates = useEngineRates();
  const chart = chartHeight(size, height);
  const s = useEngine();
  const now = useNow();
  const phone = size === 'phone';
  const status = shownStatus(s);
  const say = verdict(s);
  const small = smallMachinesText(status);

  // Which nodes there are does not change with the connection: a lost one
  // keeps their names and drops their values.
  const rowsOf = (key: ClusterKey): Row[] => {
    const nodes = s.status?.[key].nodes ?? [];
    if (nodes.length === 0) return Array.from({ length: USUAL_NODES }, () => ({ id: null, node: null }));
    return nodes.map(n => ({ id: n.id, node: status ? n : null }));
  };

  const sentence = (
    <p title={say.text} data-verdict={say.tone} className={`m-0 line-clamp-2 leading-6 ${phone ? 'h-12 text-sm' : 'min-w-0 text-base'}`}>
      <span className={`box-decoration-clone ${VERDICT_MARK[say.tone]}`}>{say.text}</span>
    </p>
  );
  return (
    <div className="bg-page pb-4 text-ink">
      {phone ? (
        <div className="px-4 py-3">
          <h1 className="m-0 text-base leading-7 font-semibold">Engines</h1>
          {sentence}
          <p data-small className="mt-1 mb-0 h-5 truncate text-sm text-secondary">
            {small}
          </p>
        </div>
      ) : (
        <div className="flex h-14 items-center gap-5 px-4">
          <h1 className="m-0 text-[20px] leading-7 font-semibold">Engines</h1>
          {sentence}
          <span className="flex-1" />
          <p data-small className="m-0 flex-none text-sm text-secondary">
            {small}
          </p>
        </div>
      )}
      <div className={GRID[size]}>
        {CLUSTER_KEYS.map(k => (
          <ClusterCard key={k} v={clusterView(k, s)} rows={rowsOf(k)} phone={phone} now={now} points={rates[k]} chart={chart} />
        ))}
        <BridgeCard bridge={status?.bridge ?? null} size={size} points={rates.journal} now={now} chart={chart} />
      </div>
    </div>
  );
}
