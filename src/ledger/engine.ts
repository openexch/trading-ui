// SPDX-License-Identifier: Apache-2.0
/**
 * The engine telemetry of the user stream (/ws/v2): the `engine` frame (both
 * clusters and the bridge, on connect and on change) and the `election`
 * frames (a leader election's start and end), parsed into UI types.
 *
 * Display telemetry, not user data. Every field the stream has no source
 * for is null on the wire, and anything missing or of the wrong type parses
 * to null here too: the UI prints a dash for null, so a field the backend
 * drops or renames degrades to a dash, never to a guess.
 *
 * Units, as the gateway's API document defines them:
 * - commitPosition, appliedPosition, snapshot.position: cluster log
 *   positions, in bytes. A follower's commitPosition is the larger of its own
 *   and the one its leader announced; appliedPosition is always its own.
 * - behindBytes: the leader's commit position minus the node's applied
 *   position, in bytes; sampled from two processes, so it can read
 *   negative. There is no count of entries per node (entriesBehind is null).
 * - bridge: matching-engine journal sequence numbers, not log positions.
 * - snapshot.atUs, lastElection.atUs, an election's atUs: epoch
 *   microseconds on the wire, kept here as `atMs` in epoch milliseconds.
 */

import { gatewayTimeOrNull } from '../api/time';

export type ClusterKey = 'core' | 'matchingEngine';
export const CLUSTER_KEYS: readonly ClusterKey[] = ['core', 'matchingEngine'];

export type NodeRole = 'leader' | 'follower' | 'candidate' | 'unreachable';

export interface NodeSnapshot {
  position: number | null;
  atMs: number | null;
  /** Decimal digits as the engine reported them; null when it cannot name one. */
  stateHash: string | null;
  /** 'matched' or 'diverged' against the cluster's majority; null with
   *  fewer than two hashes at the latest position. */
  agreement: string | null;
  /** 'full', or 'stub' for a snapshot that holds no state (a core in shadow
   *  mode); null when the engine does not say. */
  kind: string | null;
}

/** The machine a node runs on, as the operator of the engines names it. */
export interface NodeMachine {
  type: string | null;
  vcpu: number | null;
  memoryMiB: number | null;
  zone: string | null;
}

export interface EngineNode {
  id: number;
  /** Null when the server names no machine, or nothing about it. */
  machine: NodeMachine | null;
  role: NodeRole | null;
  live: boolean | null;
  recovery: string | null;
  term: number | null;
  commitPosition: number | null;
  appliedPosition: number | null;
  behindBytes: number | null;
  snapshot: NodeSnapshot;
  version: string | null;
  buildCommit: string | null;
  /** A short code (timeout, refused, unreachable, bad_answer, wrong_member). */
  error: string | null;
}

export interface LastElection {
  atMs: number | null;
  previousLeaderId: number | null;
  leaderId: number | null;
  previousTerm: number | null;
  term: number | null;
  durationMs: number | null;
  observedGapMs: number | null;
}

export interface ClusterSnapshot {
  position: number | null;
  atMs: number | null;
  agreement: string | null;
  /** The position the agreement speaks of: it can be older than `position`
   *  where state images are written after the snapshot. */
  comparedPosition: number | null;
  divergedNodes: number[];
  /** Replica slots whose state image differs. */
  divergedReplicas: number[];
}

/** Said by whoever runs a planned update, never guessed from a node that is
 *  away; the server drops it when it is not renewed. */
export interface Maintenance {
  /** The node worked on now; null between two nodes. */
  nodeId: number | null;
}

export interface EngineCluster {
  configured: boolean | null;
  term: number | null;
  leaderId: number | null;
  nodes: EngineNode[];
  lastElection: LastElection | null;
  snapshot: ClusterSnapshot;
  maintenance: Maintenance | null;
}

export interface EngineBridge {
  consumedJournalSeq: number | null;
  meJournalSeq: number | null;
  entriesBehind: number | null;
}

export interface EngineStatus {
  core: EngineCluster;
  matchingEngine: EngineCluster;
  bridge: EngineBridge;
}

export interface ElectionEvent {
  cluster: ClusterKey;
  phase: 'start' | 'end';
  atMs: number;
  previousTerm: number | null;
  previousLeaderId: number | null;
  /** End only. */
  term: number | null;
  leaderId: number | null;
  observedGapMs: number | null;
  durationMs: number | null;
  /** Start only. */
  lastCommitPosition: number | null;
  candidates: number[];
}

type Obj = Record<string, unknown>;

function obj(v: unknown): Obj | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
}

/** An integer (positions, terms, ids, times), else null. */
export function int(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) ? v : null;
}

function text(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/** A version or commit; an engine built without one writes "unknown". */
function stamp(v: unknown): string | null {
  const t = text(v);
  return t === 'unknown' ? null : t;
}

function bool(v: unknown): boolean | null {
  return typeof v === 'boolean' ? v : null;
}

function ids(v: unknown): number[] {
  return Array.isArray(v) ? v.map(int).filter((x): x is number => x !== null) : [];
}

/** A log position; an engine that does not know it writes -1. */
function logPosition(v: unknown): number | null {
  const n = int(v);
  return n !== null && n >= 0 ? n : null;
}

/** A count of something a machine has: a whole number above zero. */
function amount(v: unknown): number | null {
  const n = int(v);
  return n !== null && n > 0 ? n : null;
}

function machine(raw: unknown): NodeMachine | null {
  const o = obj(raw);
  if (!o) return null;
  const m = { type: text(o.type), vcpu: amount(o.vcpu), memoryMiB: amount(o.memoryMiB), zone: text(o.zone) };
  return Object.values(m).some(v => v !== null) ? m : null;
}

const ROLES: ReadonlySet<string> = new Set(['leader', 'follower', 'candidate', 'unreachable']);

function role(v: unknown): NodeRole | null {
  const t = text(v)?.toLowerCase();
  return t && ROLES.has(t) ? (t as NodeRole) : null;
}

function node(raw: unknown): EngineNode | null {
  const o = obj(raw);
  const id = o ? int(o.id) : null;
  if (!o || id === null) return null;
  const s = obj(o.snapshot) ?? {};
  return {
    id,
    machine: machine(o.machine),
    role: role(o.role),
    live: bool(o.live),
    recovery: text(o.recovery),
    term: int(o.term),
    commitPosition: logPosition(o.commitPosition),
    appliedPosition: logPosition(o.appliedPosition),
    // A distance from an unknown position is not a distance.
    behindBytes: logPosition(o.appliedPosition) === null ? null : int(o.behindBytes),
    snapshot: {
      position: int(s.position),
      atMs: gatewayTimeOrNull(s.atUs),
      stateHash: text(s.stateHash),
      agreement: text(s.agreement),
      kind: text(s.kind),
    },
    version: stamp(o.version),
    buildCommit: stamp(o.buildCommit),
    error: text(o.error),
  };
}

function lastElection(raw: unknown): LastElection | null {
  const o = obj(raw);
  if (!o) return null;
  return {
    atMs: gatewayTimeOrNull(o.atUs),
    previousLeaderId: int(o.previousLeaderId),
    leaderId: int(o.leaderId),
    previousTerm: int(o.previousTerm),
    term: int(o.term),
    durationMs: int(o.durationMs),
    observedGapMs: int(o.observedGapMs),
  };
}

/** A cluster with nothing known: every value a dash. */
export function emptyCluster(): EngineCluster {
  return {
    configured: null,
    term: null,
    leaderId: null,
    nodes: [],
    lastElection: null,
    snapshot: { position: null, atMs: null, agreement: null, comparedPosition: null, divergedNodes: [], divergedReplicas: [] },
    maintenance: null,
  };
}

function cluster(raw: unknown): EngineCluster {
  const o = obj(raw);
  if (!o) return emptyCluster();
  const s = obj(o.snapshot) ?? {};
  const m = obj(o.maintenance);
  const nodes = Array.isArray(o.nodes) ? o.nodes.map(node).filter((n): n is EngineNode => n !== null) : [];
  return {
    configured: bool(o.configured),
    term: int(o.term),
    leaderId: int(o.leaderId),
    nodes,
    lastElection: lastElection(o.lastElection),
    snapshot: {
      position: int(s.position),
      atMs: gatewayTimeOrNull(s.atUs),
      agreement: text(s.agreement),
      comparedPosition: int(s.comparedPosition),
      divergedNodes: ids(s.divergedNodes),
      divergedReplicas: ids(s.divergedReplicas),
    },
    maintenance: m && { nodeId: int(m.nodeId) },
  };
}

/** Parse an `engine` frame; null when it is not one. */
export function parseEngineFrame(raw: unknown): EngineStatus | null {
  const o = obj(raw);
  if (!o || o.type !== 'engine') return null;
  const b = obj(o.bridge) ?? {};
  return {
    core: cluster(o.core),
    matchingEngine: cluster(o.matchingEngine),
    bridge: {
      consumedJournalSeq: int(b.consumedJournalSeq),
      meJournalSeq: int(b.meJournalSeq),
      entriesBehind: int(b.entriesBehind),
    },
  };
}

/** Parse an `election` frame; null when it is not one (or names no cluster,
 *  phase or time: nothing could be said about it). */
export function parseElectionFrame(raw: unknown): ElectionEvent | null {
  const o = obj(raw);
  if (!o || o.type !== 'election') return null;
  const c = o.cluster;
  const phase = o.phase;
  const atMs = gatewayTimeOrNull(o.atUs);
  if ((c !== 'core' && c !== 'matchingEngine') || (phase !== 'start' && phase !== 'end') || atMs === null) return null;
  return {
    cluster: c,
    phase,
    atMs,
    previousTerm: int(o.previousTerm),
    previousLeaderId: int(o.previousLeaderId),
    term: int(o.term),
    leaderId: int(o.leaderId),
    observedGapMs: int(o.observedGapMs),
    durationMs: int(o.durationMs),
    lastCommitPosition: int(o.lastCommitPosition),
    candidates: ids(o.candidates),
  };
}

/** The cluster's leader row, when the cluster names one and lists it. */
export function leaderOf(c: EngineCluster): EngineNode | null {
  if (c.leaderId === null) return null;
  return c.nodes.find(n => n.id === c.leaderId) ?? null;
}

/** Display names. */
export const CLUSTER_NAME: Readonly<Record<ClusterKey, string>> = {
  core: 'Core',
  matchingEngine: 'Matching engine',
};
