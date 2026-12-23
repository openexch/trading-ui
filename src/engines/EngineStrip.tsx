// SPDX-License-Identifier: Apache-2.0
/**
 * Both clusters in one line of the top bar, and the way to the Engines page.
 * Every value has its own fixed width, so a new digit moves nothing. Not a
 * live region: the numbers change every second.
 *
 * On a window too narrow for the whole line the log positions go first, then
 * the leaders, then the counts of nodes. The phone shows one word.
 */
import { Link } from 'react-router';
import { CLUSTER_KEYS, CLUSTER_NAME } from '../ledger/engine';
import { shownStatus, useEngine } from '../ledger/engineStore';
import type { EngineState } from '../ledger/engineStore';
import { NONE } from '../ledger/format';
import { CountUp } from './CountUp';
import type { PageSize } from '../page/ports';
import { clusterView } from './engineView';
import type { ClusterView, Tone } from './engineView';
import { DOT } from './tones';

function leaderText(v: ClusterView): string {
  switch (v.leader.kind) {
    case 'node':
      return `leader node ${v.leader.id}`;
    case 'choosing':
      return 'choosing a leader';
    case 'none':
      return 'no leader';
    case 'unknown':
      return `leader ${NONE}`;
  }
}

function upText(v: ClusterView): string {
  if (v.differs) {
    const count = v.differs.nodes.length + v.differs.replicas.length;
    return count === 0 ? 'differs' : count === 1 ? '1 differs' : `${count} differ`;
  }
  if (v.tone === 'update') return 'updating';
  return v.cluster.nodes.length === 0 ? `${NONE} up` : `${v.up} of ${v.cluster.nodes.length} up`;
}

function Cluster({ v }: { v: ClusterView }) {
  const leaderless = v.leader.kind === 'choosing' || v.leader.kind === 'none';
  const someDown = v.up < v.cluster.nodes.length;
  const upTone = v.differs ? 'font-semibold text-bad' : v.tone === 'update' ? 'text-blue' : someDown ? 'font-semibold text-caution' : '';
  return (
    <span data-engine={v.key} data-tone={v.tone} className="flex items-center gap-2 whitespace-nowrap">
      <span aria-hidden="true" className={`size-2 flex-none rounded-full ${DOT[v.tone]}`} />
      <b className="font-semibold text-ink">{CLUSTER_NAME[v.key]}</b>
      <span className={`inline-block w-[116px] overflow-hidden max-[1180px]:hidden ${leaderless ? 'font-semibold text-caution' : ''}`}>
        {leaderText(v)}
      </span>
      <span className={`inline-block w-[62px] overflow-hidden max-[910px]:hidden ${upTone}`}>{upText(v)}</span>
      <span className="max-[1460px]:hidden">log</span>
      <span className="inline-block w-[104px] overflow-hidden text-right text-ink max-[1460px]:hidden"><CountUp value={v.position} /></span>
    </span>
  );
}

/** One word for both clusters: the first of these that is true. */
function phoneState(s: EngineState, views: ClusterView[]): { text: string; tone: Tone } {
  if (!shownStatus(s)) return s.status === null ? { text: 'Engines', tone: 'none' } : { text: 'Offline', tone: 'warn' };
  const tone = (['bad', 'warn', 'none', 'update'] as const).find(t => views.some(v => v.tone === t)) ?? 'ok';
  if (views.some(v => v.leader.kind === 'choosing')) return { text: 'Choosing a leader', tone };
  return { text: tone === 'update' ? 'Updating' : 'Live', tone };
}

export function EngineStrip({ size }: { size: PageSize }) {
  const s = useEngine();
  const views = CLUSTER_KEYS.map(k => clusterView(k, s));
  if (size === 'phone') {
    const { text, tone } = phoneState(s, views);
    return (
      <Link
        to="/engines"
        className="-my-2.5 -mr-2 inline-block px-2 py-2.5 text-[13px] leading-6 whitespace-nowrap text-ink underline underline-offset-[3px]"
      >
        <span aria-hidden="true" data-tone={tone} className={`mr-2 inline-block size-2 rounded-full ${DOT[tone]}`} />
        {text}
        <span className="sr-only">, open the engine details</span>
      </Link>
    );
  }
  return (
    <Link to="/engines" className="flex h-9 flex-none items-center gap-7 rounded-md text-sm text-secondary tabular-nums no-underline transition-colors hover:bg-tint hover:text-ink">
      {views.map(v => (
        <Cluster key={v.key} v={v} />
      ))}
      <span className="sr-only">, open the engine details</span>
    </Link>
  );
}
