import { Anchor, NodeKind, Trail, TrailNode } from './types';

export type IdGen = () => string;

export const defaultIdGen: IdGen = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function createTrail(question: string, now: number, newId: IdGen = defaultIdGen): Trail {
  return { version: 1, id: newId(), question: question.trim(), createdAt: now, updatedAt: now, nodes: {}, children: {} };
}

/** Two anchors are the same spot if they share a file and a named enclosing symbol.
 *  Outside any symbol they must also share a line. */
export function sameSpot(a: Anchor, b: Anchor): boolean {
  if (a.uri !== b.uri) return false;
  if (a.symbolPath.length === 0 && b.symbolPath.length === 0) return a.line === b.line;
  return a.symbolPath.join('.') === b.symbolPath.join('.');
}

export function childrenOf(trail: Trail, id: string): TrailNode[] {
  return (trail.children[id] ?? []).map((c) => trail.nodes[c]).filter(Boolean);
}

export function parentOf(trail: Trail, id: string): TrailNode | undefined {
  const p = trail.nodes[id]?.parentId;
  return p ? trail.nodes[p] : undefined;
}

export function current(trail: Trail): TrailNode | undefined {
  return trail.currentId ? trail.nodes[trail.currentId] : undefined;
}

export function ancestors(trail: Trail, id: string): TrailNode[] {
  const out: TrailNode[] = [];
  let n = parentOf(trail, id);
  while (n) {
    out.push(n);
    n = parentOf(trail, n.id);
  }
  return out;
}

/** Depth-first, children in creation order. */
export function walk(trail: Trail, visit: (n: TrailNode, depth: number) => void): void {
  const go = (id: string, depth: number) => {
    const n = trail.nodes[id];
    if (!n) return;
    visit(n, depth);
    for (const c of trail.children[id] ?? []) go(c, depth + 1);
  };
  if (trail.rootId) go(trail.rootId, 0);
}

function addNode(trail: Trail, parentId: string | undefined, kind: NodeKind, anchor: Anchor, now: number, newId: IdGen): TrailNode {
  const node: TrailNode = {
    id: newId(), parentId, kind, anchor, notes: [], parked: [], flagged: false, choicePoint: false, stale: false,
    createdAt: now, visitedAt: now,
  };
  trail.nodes[node.id] = node;
  trail.children[node.id] = [];
  if (parentId) trail.children[parentId].push(node.id);
  else trail.rootId = node.id;
  return node;
}

function touch(trail: Trail, node: TrailNode, now: number): TrailNode {
  node.visitedAt = now;
  trail.currentId = node.id;
  trail.updatedAt = now;
  return node;
}

/** The visited node at this spot: the current node if it matches, else the most recently visited match. */
export function findSpot(trail: Trail, anchor: Anchor): TrailNode | undefined {
  const cur = current(trail);
  if (cur && sameSpot(cur.anchor, anchor)) return cur;
  let best: TrailNode | undefined;
  for (const n of Object.values(trail.nodes)) {
    if (sameSpot(n.anchor, anchor) && (!best || n.visitedAt > best.visitedAt)) best = n;
  }
  return best;
}

/** Make sure there is a node for where the user is standing, and make it current.
 *  An unknown spot becomes a 'walked' child of the current node (or the root of an empty trail). */
export function standAt(trail: Trail, anchor: Anchor, now: number, newId: IdGen = defaultIdGen, kind: NodeKind = 'walked'): TrailNode {
  const existing = findSpot(trail, anchor);
  if (existing) return touch(trail, existing, now);
  const parent = current(trail);
  return touch(trail, addNode(trail, parent?.id, parent ? kind : 'start', anchor, now, newId), now);
}

export interface JumpResult {
  from: TrailNode;
  to: TrailNode;
  /** False when the jump retraced an edge already in the tree. */
  created: boolean;
  /** True when this jump added a second (or later) child, i.e. made a new branch. */
  branched: boolean;
}

/**
 * Record a jump made through one of our commands.
 * The jump hangs off the node for `from`. If that node already has children, this is a new branch.
 * Jumping to a spot that is already a child of `from` reuses it instead of duplicating.
 */
export function recordJump(
  trail: Trail, from: Anchor, to: Anchor, kind: NodeKind, now: number,
  opts: { pickedFromMany?: boolean; newId?: IdGen } = {},
): JumpResult {
  const newId = opts.newId ?? defaultIdGen;
  const fromNode = standAt(trail, from, now, newId);
  if (opts.pickedFromMany) fromNode.choicePoint = true;
  const existing = childrenOf(trail, fromNode.id).find((c) => sameSpot(c.anchor, to));
  if (existing) {
    existing.anchor = to;
    existing.stale = false;
    return { from: fromNode, to: touch(trail, existing, now), created: false, branched: false };
  }
  // Jumping to yourself (e.g. a recursive call) still moves the anchor but adds no node.
  if (sameSpot(fromNode.anchor, to)) {
    return { from: fromNode, to: touch(trail, fromNode, now), created: false, branched: false };
  }
  const branched = childrenOf(trail, fromNode.id).length > 0;
  const node = addNode(trail, fromNode.id, kind, to, now, newId);
  return { from: fromNode, to: touch(trail, node, now), created: true, branched };
}

/** Add the spot the user is at as a manual child of the current node (or reuse it if already visited). */
export function addManual(trail: Trail, anchor: Anchor, now: number, newId: IdGen = defaultIdGen): { node: TrailNode; created: boolean } {
  const before = Object.keys(trail.nodes).length;
  const node = standAt(trail, anchor, now, newId, 'manual');
  return { node, created: Object.keys(trail.nodes).length > before };
}

export function isFork(trail: Trail, n: TrailNode): boolean {
  return (trail.children[n.id]?.length ?? 0) > 1 || n.choicePoint;
}

/** Nearest ancestor of the current node that is a fork, a choice point or flagged; else the root. */
export function backTarget(trail: Trail): TrailNode | undefined {
  const cur = current(trail);
  if (!cur) return undefined;
  const up = ancestors(trail, cur.id);
  return up.find((n) => n.flagged || isFork(trail, n)) ?? up[up.length - 1];
}

export function setCurrent(trail: Trail, id: string, now: number): TrailNode | undefined {
  const n = trail.nodes[id];
  return n ? touch(trail, n, now) : undefined;
}

export function addNote(trail: Trail, id: string, text: string, now: number, newId: IdGen = defaultIdGen) {
  const n = trail.nodes[id];
  if (!n || !text.trim()) return undefined;
  const note = { id: newId(), text: text.trim(), createdAt: now };
  n.notes.push(note);
  trail.updatedAt = now;
  return note;
}

export function park(trail: Trail, id: string, text: string, now: number, newId: IdGen = defaultIdGen) {
  const n = trail.nodes[id];
  if (!n || !text.trim()) return undefined;
  const p = { id: newId(), text: text.trim(), createdAt: now, done: false };
  n.parked.push(p);
  trail.updatedAt = now;
  return p;
}

export function openParked(trail: Trail): { node: TrailNode; parked: TrailNode['parked'][number] }[] {
  const out: { node: TrailNode; parked: TrailNode['parked'][number] }[] = [];
  walk(trail, (node) => node.parked.filter((p) => !p.done).forEach((parked) => out.push({ node, parked })));
  return out;
}

export function setParkedDone(trail: Trail, parkedId: string, done: boolean, now: number): boolean {
  for (const n of Object.values(trail.nodes)) {
    const p = n.parked.find((x) => x.id === parkedId);
    if (p) {
      p.done = done;
      trail.updatedAt = now;
      return true;
    }
  }
  return false;
}

export function toggleFlag(trail: Trail, id: string, now: number): boolean | undefined {
  const n = trail.nodes[id];
  if (!n) return undefined;
  n.flagged = !n.flagged;
  trail.updatedAt = now;
  return n.flagged;
}

/** Remove a node and everything under it. The current node moves to the removed node's parent if needed. */
export function removeNode(trail: Trail, id: string, now: number): boolean {
  const n = trail.nodes[id];
  if (!n) return false;
  const doomed: string[] = [];
  const collect = (x: string) => {
    doomed.push(x);
    (trail.children[x] ?? []).forEach(collect);
  };
  collect(id);
  if (n.parentId) trail.children[n.parentId] = trail.children[n.parentId].filter((c) => c !== id);
  else trail.rootId = undefined;
  for (const d of doomed) {
    delete trail.nodes[d];
    delete trail.children[d];
  }
  if (trail.currentId && doomed.includes(trail.currentId)) trail.currentId = n.parentId;
  trail.updatedAt = now;
  return true;
}

export function endTrail(trail: Trail, finding: string, now: number): void {
  trail.finding = finding.trim();
  trail.endedAt = now;
  trail.updatedAt = now;
}

export function reopenTrail(trail: Trail, now: number): void {
  trail.endedAt = undefined;
  trail.updatedAt = now;
}

export function nodeLabel(n: TrailNode): string {
  const a = n.anchor;
  if (a.symbolPath.length) return a.symbolPath.slice(-2).join('.');
  return `${a.path.split('/').pop()}:${a.line + 1}`;
}

/** Defensive load: fills fields older or hand-edited files may lack, drops dangling references. */
export function normalizeTrail(raw: unknown): Trail | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const t = raw as Partial<Trail>;
  if (typeof t.id !== 'string' || typeof t.question !== 'string') return undefined;
  const nodes: Record<string, TrailNode> = {};
  for (const [id, n] of Object.entries(t.nodes ?? {})) {
    if (!n || !n.anchor || typeof n.anchor.uri !== 'string') continue;
    nodes[id] = {
      ...n, id, notes: n.notes ?? [], parked: n.parked ?? [], flagged: !!n.flagged, choicePoint: !!n.choicePoint,
      stale: !!n.stale, anchor: { ...n.anchor, symbolPath: n.anchor.symbolPath ?? [] },
    };
  }
  const children: Record<string, string[]> = {};
  for (const id of Object.keys(nodes)) children[id] = (t.children?.[id] ?? []).filter((c) => nodes[c]);
  return {
    version: 1, id: t.id, question: t.question, createdAt: t.createdAt ?? Date.now(), updatedAt: t.updatedAt ?? Date.now(),
    endedAt: t.endedAt, finding: t.finding,
    rootId: t.rootId && nodes[t.rootId] ? t.rootId : undefined,
    currentId: t.currentId && nodes[t.currentId] ? t.currentId : undefined,
    nodes, children,
  };
}
