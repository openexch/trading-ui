// SPDX-License-Identifier: Apache-2.0
/**
 * What the engine strip and the Engines page say, worked out from the engine
 * store. No React here. A value the frame does not carry stays null or a
 * dash: nothing is filled in from an older frame or from what is usual.
 */
import { CLUSTER_KEYS, CLUSTER_NAME, emptyCluster, leaderOf } from '../ledger/engine';
import type { ClusterKey, EngineCluster, EngineNode, EngineStatus, LastElection, NodeMachine } from '../ledger/engine';
import { shownStatus } from '../ledger/engineStore';
import type { EngineState } from '../ledger/engineStore';
import { NONE, formatAgo, formatSeq } from '../ledger/format';

/** ok: nothing wrong. warn: runs, or will again by itself. bad: states that
 *  differ, or a cluster nobody answers for. none: nothing is known. update: a
 *  planned update runs and nothing else is the matter. */
export type Tone = 'ok' | 'warn' | 'bad' | 'none' | 'update';

/** choosing: an election runs. none: no leader and no election seen.
 *  unknown: no frame, or a cluster that is not set up. */
export type Leader = { kind: 'node'; id: number } | { kind: 'choosing' } | { kind: 'none' } | { kind: 'unknown' };

export interface Differing {
  nodes: number[];
  replicas: number[];
}

export interface ClusterView {
  key: ClusterKey;
  cluster: EngineCluster;
  /** False: nothing is known about the cluster now. */
  known: boolean;
  tone: Tone;
  leader: Leader;
  /** The leader's commit position; without a leader the highest one a node
   *  still reports. Bytes. */
  position: number | null;
  up: number;
  differs: Differing | null;
  /** The node away for the planned update that runs now, null for none. */
  updating: number | null;
}

const byId = (a: number, b: number) => a - b;

export const isDown = (n: EngineNode) => n.role === 'unreachable';

/** What a node that answers is still doing before it is one of the cluster
 *  again, or on its way out, by the reason it reports itself. A leader leads. */
export const STEP = {
  starting: { word: 'Starting', one: 'is starting', many: 'are starting' },
  'catching-up': { word: 'Catching up', one: 'is catching up', many: 'are catching up' },
  stopping: { word: 'Stopping', one: 'is stopping', many: 'are stopping' },
} as const;
type Step = keyof typeof STEP;
const STEPS = Object.keys(STEP) as Step[];

export const stepOf = (n: EngineNode): Step | null => (n.role === 'leader' ? null : (STEPS.find(s => s === n.recovery) ?? null));

const isUp = (n: EngineNode) => n.role !== null && !isDown(n) && n.live !== false && stepOf(n) === null;

/** Who holds another state than the majority; null when nobody is known to. */
export function differing(c: EngineCluster): Differing | null {
  const nodes = new Set(c.snapshot.divergedNodes);
  for (const n of c.nodes) if (n.snapshot.agreement === 'diverged') nodes.add(n.id);
  const replicas = [...c.snapshot.divergedReplicas].sort(byId);
  if (nodes.size === 0 && replicas.length === 0 && c.snapshot.agreement !== 'diverged') return null;
  return { nodes: [...nodes].sort(byId), replicas };
}

function leaderView(c: EngineCluster, electing: boolean): Leader {
  if (electing) return { kind: 'choosing' };
  if (c.leaderId !== null) return { kind: 'node', id: c.leaderId };
  // An update takes the leader away on purpose: the others choose the next one.
  if (c.maintenance || c.nodes.some(n => n.role === 'candidate')) return { kind: 'choosing' };
  return c.nodes.length > 0 ? { kind: 'none' } : { kind: 'unknown' };
}

export function clusterView(key: ClusterKey, s: EngineState): ClusterView {
  const status = shownStatus(s);
  const cluster = status ? status[key] : emptyCluster();
  const known = status !== null && cluster.configured !== false;
  if (!known) {
    return { key, cluster, known, tone: 'none', leader: { kind: 'unknown' }, position: null, up: 0, differs: null, updating: null };
  }
  const leader = leaderView(cluster, s.electing[key]);
  const up = cluster.nodes.filter(isUp).length;
  const differs = differing(cluster);
  const reported = cluster.nodes.map(n => n.commitPosition).filter(p => p !== null);
  const position =
    leader.kind === 'node'
      ? (leaderOf(cluster)?.commitPosition ?? null)
      : reported.length > 0
        ? Math.max(...reported)
        : null;
  const silent = cluster.nodes.length > 0 && cluster.nodes.every(isDown);
  const updating = cluster.nodes.find(n => !isUp(n) && n.id === cluster.maintenance?.nodeId)?.id ?? null;
  // An update explains its own node and the change of leader, nothing more.
  const others = cluster.nodes.some(n => !isUp(n) && n.id !== updating);
  const well = leader.kind === 'node' && up === cluster.nodes.length && up > 0;
  const tone: Tone =
    differs || silent ? 'bad'
    : cluster.nodes.length === 0 ? 'none'
    : cluster.maintenance && !others ? 'update'
    : well ? 'ok'
    : 'warn';
  return { key, cluster, known, tone, leader, position, up, differs, updating };
}

// ---- words -----------------------------------------------------------------------

function list(ids: readonly number[]): string {
  return ids.length < 2 ? ids.join('') : `${ids.slice(0, -1).join(', ')} and ${ids[ids.length - 1]}`;
}

/** "node 1", "nodes 1 and 3". */
function named(what: string, ids: readonly number[]): string {
  return `${what}${ids.length === 1 ? '' : 's'} ${list(ids)}`;
}

const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const COUNT_WORD: Readonly<Record<number, string>> = { 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six' };

function whoDiffers(d: Differing): string {
  const parts = [];
  if (d.nodes.length > 0) parts.push(named('node', d.nodes));
  if (d.replicas.length > 0) parts.push(named('replica', d.replicas));
  return parts.join(' and ');
}

/** What is wrong with one cluster, in plain words; empty when nothing is. */
function problems(v: ClusterView): string[] {
  const name = CLUSTER_NAME[v.key];
  if (!v.known) return [`${name} status is not set up on this server.`];
  const { nodes, maintenance } = v.cluster;
  if (nodes.length === 0) return [`${name} does not name its nodes.`];
  const away = nodes.filter(n => n.id !== v.updating);
  const down = away.filter(isDown).map(n => n.id).sort(byId);
  if (nodes.every(isDown)) return [`${name} does not answer: none of its nodes can be reached.`];

  const out: string[] = [];
  if (v.differs) {
    const count = v.differs.nodes.length + v.differs.replicas.length;
    const rest = nodes.length - 1;
    const matched = nodes.filter(n => n.snapshot.agreement === 'matched').length;
    const against = v.differs.nodes.length === 1 && matched === rest && COUNT_WORD[rest] ? `the other ${COUNT_WORD[rest]} nodes` : 'the others';
    if (count === 0) out.push(`${name} nodes hold different states.`);
    else if (count === 1) out.push(`${name} ${whoDiffers(v.differs)} holds a different state from ${against}.`);
    else out.push(`${name} ${whoDiffers(v.differs)} hold different states.`);
  }
  // The cluster is named once: a sentence about its nodes follows one about it.
  const leaderless = v.leader.kind === 'choosing' || v.leader.kind === 'none';
  if (maintenance) {
    out.push(leaderless ? `${name} is being updated and is choosing a new leader.` : `${name} is being updated, one node at a time.`);
    if (v.updating !== null) out.push(`Node ${v.updating} is restarting.`);
  } else if (v.leader.kind === 'choosing') out.push(`${name} is choosing a new leader.`);
  else if (v.leader.kind === 'none') out.push(`${name} has no leader.`);
  const about = (ids: number[], one: string, many: string) => {
    if (ids.length === 0) return;
    const who = named('node', ids);
    out.push(`${out.length > 0 ? capital(who) : `${name} ${who}`} ${ids.length === 1 ? one : many}.`);
  };
  if (leaderless) about(down, 'does not answer', 'do not answer');
  else about(down, 'is down', 'are down');
  for (const s of STEPS) about(away.filter(n => !isDown(n) && stepOf(n) === s).map(n => n.id).sort(byId), STEP[s].one, STEP[s].many);
  about(away.filter(n => !isDown(n) && n.live === false && stepOf(n) === null).map(n => n.id).sort(byId), 'is not ready', 'are not ready');
  about(away.filter(n => n.role === null && n.live !== false && stepOf(n) === null).map(n => n.id).sort(byId), 'answers only in part', 'answer only in part');
  return out;
}

const SEVERITY: Readonly<Record<Tone, number>> = { bad: 0, warn: 1, none: 2, update: 3, ok: 4 };

export interface Verdict {
  text: string;
  tone: Tone;
}

/** The sentence at the top of the page: what is wrong, the worst first. */
export function verdict(s: EngineState): Verdict {
  if (!shownStatus(s)) {
    // Before the first frame ever nothing was lost, so nothing is reported lost.
    if (s.status === null) return { text: 'No numbers yet. They show when the engines answer.', tone: 'none' };
    return { text: 'No connection. The numbers come back when it does.', tone: 'warn' };
  }
  const views = CLUSTER_KEYS.map(k => clusterView(k, s));
  if (views.every(v => !v.known)) return { text: 'Engine status is not set up on this server.', tone: 'warn' };
  const found = [...views].sort((a, b) => SEVERITY[a.tone] - SEVERITY[b.tone]).flatMap(problems);
  const nodes = views.reduce((n, v) => n + v.cluster.nodes.length, 0);
  const up = views.reduce((n, v) => n + v.up, 0);
  if (found.length === 0) return { text: `Both clusters are running. ${up} of ${nodes} nodes are up.`, tone: 'ok' };
  const bad = views.some(v => v.tone === 'bad');
  const calm = views.every(v => v.tone === 'ok' || v.tone === 'update');
  if (!bad && views.every(v => v.leader.kind === 'node')) found.push(calm ? 'The exchange keeps running.' : 'Both clusters have a leader and keep running.');
  return { text: found.join(' '), tone: bad ? 'bad' : calm ? 'update' : 'warn' };
}

/** Whether the nodes hold the same state, as of the snapshots compared. */
export function stateCheckText(v: ClusterView): string {
  if (!v.known) return NONE;
  const { nodes, snapshot } = v.cluster;
  // The compared position is named when it is not the newest snapshot's.
  const at =
    snapshot.comparedPosition !== null && snapshot.comparedPosition !== snapshot.position
      ? ` at ${formatSeq(snapshot.comparedPosition)}`
      : '';
  if (v.differs) {
    const who = whoDiffers(v.differs);
    const count = v.differs.nodes.length + v.differs.replicas.length;
    return `${who ? capital(who) : 'The nodes'} ${count === 1 ? 'differs' : 'differ'}${at}`;
  }
  // A node that restarted names no snapshot until it takes the next one.
  if (snapshot.position === null && snapshot.atMs === null) {
    return nodes.some(n => !isDown(n)) ? 'Waiting for the next snapshot' : NONE;
  }
  // A stub snapshot holds no state. What was compared then are state images
  // written beside it, by two producers or more; the frame does not name them.
  if (nodes.some(n => n.snapshot.kind === 'stub')) {
    return snapshot.agreement === 'matched' ? `The states compared match${at}` : 'Not checked: the snapshot holds no state';
  }
  const matched = nodes.filter(n => n.snapshot.stateHash !== null && n.snapshot.agreement === 'matched');
  if (snapshot.agreement !== 'matched' || matched.length < 2) return NONE;
  if (matched.length === nodes.length) {
    const all = nodes.length === 2 ? 'Both' : `All ${nodes.length}`;
    return v.leader.kind === 'choosing' ? `${all} matched at the last snapshot` : `${all} nodes match${at}`;
  }
  const others = nodes.filter(n => !matched.includes(n));
  const ids = others.map(n => n.id).sort(byId);
  const why = others.every(isDown)
    ? ids.length === 1 ? 'does not answer' : 'do not answer'
    : ids.length === 1 ? 'is not compared' : 'are not compared';
  return `${matched.length} nodes match${at}, ${named('node', ids)} ${why}`;
}

/** Time without a leader, in seconds: "0.4 s". */
function gapText(ms: number): string {
  return ms < 100 ? 'under 0.1 s' : `${(ms / 1000).toFixed(1)} s`;
}

export function electionText(v: ClusterView, now: number): string {
  if (!v.known) return NONE;
  if (v.leader.kind === 'choosing') return 'Running now';
  const e: LastElection | null = v.cluster.lastElection;
  if (e === null) return NONE;
  const parts = [];
  if (e.leaderId !== null) {
    parts.push(
      e.previousLeaderId === null
        ? `Leader ${e.leaderId}`
        : e.previousLeaderId === e.leaderId
          ? `Leader ${e.leaderId} again`
          : `Leader ${e.previousLeaderId} to ${e.leaderId}`,
    );
  }
  if (e.atMs !== null) parts.push(formatAgo(e.atMs, now));
  if (e.observedGapMs !== null && e.observedGapMs >= 0) parts.push(`${gapText(e.observedGapMs)} without a leader`);
  return parts.length > 0 ? capital(parts.join(', ')) : NONE;
}

export function snapshotText(v: ClusterView, now: number): string {
  const { position, atMs } = v.cluster.snapshot;
  if (position === null) return NONE;
  return atMs === null ? formatSeq(position) : `${formatSeq(position)}, ${formatAgo(atMs, now)}`;
}

/** A distance to another process's number. The two are sampled one after the
 *  other, so a node that keeps up can read a little below zero: that is 0. */
export function distance(v: number | null): number | null {
  return v === null ? null : Math.max(0, v);
}

export function behindText(bytes: number | null): string {
  const d = distance(bytes);
  if (d === null) return NONE;
  return d === 0 ? '0' : `${formatSeq(d)} ${d === 1 ? 'byte' : 'bytes'}`;
}

const NODE_ERROR: Readonly<Record<string, string>> = {
  timeout: 'No answer in time',
  refused: 'The connection was refused',
  unreachable: 'The node could not be reached',
  bad_answer: 'The answer could not be read',
  wrong_member: 'Another node answered at its address',
};

/** Why a node's values are missing, for the title of its role. */
export function nodeErrorText(n: EngineNode): string | undefined {
  return n.error === null ? undefined : (NODE_ERROR[n.error] ?? 'The node did not answer as expected');
}

// ---- machines ----------------------------------------------------------------------

/** "8 GB", "7.5 GB"; null for what would round to nothing. */
function memoryText(mib: number): string | null {
  const gb = Math.round((mib / 1024) * 10) / 10;
  return gb > 0 ? `${gb.toLocaleString('en-US')} GB` : null;
}

/** "2 vCPU, 8 GB, e2-standard-2, europe-west1-b", from the fields known. */
export function machineText(m: NodeMachine | null): string {
  if (m === null) return NONE;
  const parts = [
    m.vcpu === null ? null : `${m.vcpu} vCPU`,
    m.memoryMiB === null ? null : memoryText(m.memoryMiB),
    m.type,
    m.zone,
  ].filter(p => p !== null);
  return parts.length > 0 ? parts.join(', ') : NONE;
}

/** Machines up to this size are called small. */
const SMALL_VCPU = 4;

/** Said only when every node of both clusters names a small machine; null
 *  otherwise, so an unknown machine is never called small. */
export function smallMachinesText(status: EngineStatus | null): string | null {
  if (!status || CLUSTER_KEYS.some(k => status[k].nodes.length === 0)) return null;
  const sizes: number[] = [];
  for (const k of CLUSTER_KEYS) {
    for (const { machine } of status[k].nodes) {
      const vcpu = machine?.vcpu ?? null;
      if (vcpu === null || vcpu > SMALL_VCPU) return null;
      sizes.push(vcpu);
    }
  }
  const [low, high] = [Math.min(...sizes), Math.max(...sizes)];
  return `This demo runs on small machines: ${low === high ? low : `${low} to ${high}`} vCPU each.`;
}
