import * as assert from 'assert';
import * as T from '../../src/model/trail';
import { anchor, ids } from './helpers';

const A = anchor('Api.java', ['Api', 'handle'], 5);
const B = anchor('Service.java', ['Service', 'place'], 10);
const C = anchor('Calc.java', ['Calc', 'total'], 3);
const D = anchor('Tax.java', ['Tax', 'rate'], 7);
const E = anchor('Repo.java', ['Repo', 'save'], 2);

function chain() {
  const newId = ids();
  const t = T.createTrail('Where does tax come from?', 1, newId);
  T.recordJump(t, A, B, 'definition', 2, { newId });
  T.recordJump(t, B, C, 'definition', 3, { newId });
  T.recordJump(t, C, D, 'definition', 4, { newId });
  return { t, newId };
}
const label = (t: ReturnType<typeof chain>['t'], id?: string) => (id ? T.nodeLabel(t.nodes[id]) : undefined);

describe('trail tree', () => {
  it('records a chain of jumps as a path from the root', () => {
    const { t } = chain();
    assert.strictEqual(label(t, t.rootId), 'Api.handle');
    assert.strictEqual(t.nodes[t.rootId!].kind, 'start');
    assert.strictEqual(label(t, t.currentId), 'Tax.rate');
    assert.deepStrictEqual(T.ancestors(t, t.currentId!).map((n) => T.nodeLabel(n)), ['Calc.total', 'Service.place', 'Api.handle']);
    assert.strictEqual(Object.keys(t.nodes).length, 4);
  });

  it('jumping again from an already visited spot creates a new branch there', () => {
    const { t, newId } = chain();
    const r = T.recordJump(t, B, E, 'reference', 5, { newId });
    assert.ok(r.created && r.branched);
    assert.strictEqual(T.nodeLabel(r.from), 'Service.place');
    assert.deepStrictEqual(T.childrenOf(t, r.from.id).map(T.nodeLabel), ['Calc.total', 'Repo.save']);
    assert.strictEqual(t.currentId, r.to.id);
  });

  it('a different line in the same method is the same spot', () => {
    const { t, newId } = chain();
    const fromLaterInPlace = anchor('Service.java', ['Service', 'place'], 14, 'other line');
    const r = T.recordJump(t, fromLaterInPlace, E, 'definition', 5, { newId });
    assert.strictEqual(T.nodeLabel(r.from), 'Service.place');
    assert.ok(r.branched);
  });

  it('retracing an existing edge reuses the node instead of duplicating it', () => {
    const { t, newId } = chain();
    const before = Object.keys(t.nodes).length;
    const r = T.recordJump(t, B, { ...C, line: 4 }, 'definition', 6, { newId });
    assert.ok(!r.created && !r.branched);
    assert.strictEqual(Object.keys(t.nodes).length, before);
    assert.strictEqual(t.nodes[r.to.id].anchor.line, 4, 'anchor refreshed to the newest position');
  });

  it('jumping from somewhere unvisited records that spot as a walked step under the current node', () => {
    const { t, newId } = chain();
    const elsewhere = anchor('Tax.java', ['Tax', 'round'], 20);
    const r = T.recordJump(t, elsewhere, E, 'definition', 5, { newId });
    assert.strictEqual(r.from.kind, 'walked');
    assert.strictEqual(T.nodeLabel(T.parentOf(t, r.from.id)!), 'Tax.rate');
    assert.strictEqual(T.nodeLabel(T.parentOf(t, r.to.id)!), 'Tax.round');
  });

  it('prefers the most recently visited node when a spot appears twice in the tree', () => {
    const { t, newId } = chain();
    T.recordJump(t, A, E, 'reference', 5, { newId });
    T.recordJump(t, E, C, 'definition', 6, { newId }); // second Calc.total node, under Repo.save
    const r = T.recordJump(t, C, D, 'definition', 7, { newId });
    assert.strictEqual(T.nodeLabel(T.parentOf(t, r.from.id)!), 'Repo.save');
  });

  it('jumping to the same symbol (recursion) moves nowhere new', () => {
    const { t, newId } = chain();
    const n = Object.keys(t.nodes).length;
    const r = T.recordJump(t, D, { ...D, line: 9 }, 'definition', 5, { newId });
    assert.strictEqual(Object.keys(t.nodes).length, n);
    assert.strictEqual(r.to.id, t.currentId);
  });

  it('the first jump of an empty trail makes the origin the root', () => {
    const newId = ids();
    const t = T.createTrail(' q ', 1, newId);
    assert.strictEqual(t.question, 'q');
    T.recordJump(t, A, B, 'definition', 2, { newId });
    assert.strictEqual(t.nodes[t.rootId!].kind, 'start');
    assert.strictEqual(T.childrenOf(t, t.rootId!).length, 1);
  });

  it('manual add creates a node, or just moves to an existing one', () => {
    const { t, newId } = chain();
    const r1 = T.addManual(t, E, 5, newId);
    assert.ok(r1.created);
    assert.strictEqual(r1.node.kind, 'manual');
    assert.strictEqual(T.nodeLabel(T.parentOf(t, r1.node.id)!), 'Tax.rate');
    const r2 = T.addManual(t, B, 6, newId);
    assert.ok(!r2.created);
    assert.strictEqual(label(t, t.currentId), 'Service.place');
  });
});

describe('take me back', () => {
  it('goes to the root when there is no fork or flag', () => {
    const { t } = chain();
    assert.strictEqual(T.nodeLabel(T.backTarget(t)!), 'Api.handle');
  });

  it('goes to the nearest fork above the current node', () => {
    const { t, newId } = chain();
    T.recordJump(t, B, E, 'definition', 5, { newId }); // B now forks
    T.setCurrent(t, Object.values(t.nodes).find((n) => T.nodeLabel(n) === 'Tax.rate')!.id, 6);
    assert.strictEqual(T.nodeLabel(T.backTarget(t)!), 'Service.place');
  });

  it('goes to the nearest flagged node, and climbs further on repeat', () => {
    const { t } = chain();
    const calc = Object.values(t.nodes).find((n) => T.nodeLabel(n) === 'Calc.total')!;
    const api = t.nodes[t.rootId!];
    T.toggleFlag(t, calc.id, 5);
    const first = T.backTarget(t)!;
    assert.strictEqual(first.id, calc.id);
    T.setCurrent(t, first.id, 6);
    assert.strictEqual(T.backTarget(t)!.id, api.id);
  });

  it('treats a spot where you picked between several results as a fork', () => {
    const newId = ids();
    const t = T.createTrail('q', 1, newId);
    T.recordJump(t, A, B, 'reference', 2, { newId, pickedFromMany: true });
    T.recordJump(t, B, C, 'definition', 3, { newId });
    T.recordJump(t, C, D, 'definition', 4, { newId });
    T.recordJump(t, D, E, 'definition', 5, { newId });
    assert.strictEqual(T.nodeLabel(T.backTarget(t)!), 'Api.handle');
    const mid = newId;
    T.recordJump(t, C, anchor('X.java', ['X', 'y']), 'reference', 6, { newId: mid, pickedFromMany: true });
    T.setCurrent(t, Object.values(t.nodes).find((n) => T.nodeLabel(n) === 'Repo.save')!.id, 7);
    assert.strictEqual(T.nodeLabel(T.backTarget(t)!), 'Calc.total');
  });

  it('has nowhere to go from the root', () => {
    const { t } = chain();
    T.setCurrent(t, t.rootId!, 9);
    assert.strictEqual(T.backTarget(t), undefined);
  });
});

describe('notes, parking, removal', () => {
  it('adds notes and parked questions to a node, ignoring blanks', () => {
    const { t, newId } = chain();
    assert.ok(T.addNote(t, t.currentId!, ' rate is 20% ', 5, newId));
    assert.strictEqual(T.addNote(t, t.currentId!, '   ', 5, newId), undefined);
    T.park(t, t.rootId!, 'Who else calls handle?', 6, newId);
    const p = T.park(t, t.currentId!, 'Is rounding done twice?', 7, newId)!;
    assert.strictEqual(t.nodes[t.currentId!].notes[0].text, 'rate is 20%');
    assert.deepStrictEqual(T.openParked(t).map((x) => x.parked.text), ['Who else calls handle?', 'Is rounding done twice?']);
    T.setParkedDone(t, p.id, true, 8);
    assert.strictEqual(T.openParked(t).length, 1);
  });

  it('removing a node removes its subtree and moves current up', () => {
    const { t } = chain();
    const calc = Object.values(t.nodes).find((n) => T.nodeLabel(n) === 'Calc.total')!;
    T.removeNode(t, calc.id, 5);
    assert.deepStrictEqual(Object.values(t.nodes).map(T.nodeLabel).sort(), ['Api.handle', 'Service.place']);
    assert.strictEqual(label(t, t.currentId), 'Service.place');
  });

  it('end and reopen', () => {
    const { t } = chain();
    T.endTrail(t, ' 20% flat ', 10);
    assert.strictEqual(t.finding, '20% flat');
    assert.strictEqual(t.endedAt, 10);
    T.reopenTrail(t, 11);
    assert.strictEqual(t.endedAt, undefined);
    assert.strictEqual(t.finding, '20% flat');
  });
});

describe('persistence shape', () => {
  it('survives a JSON round trip unchanged', () => {
    const { t, newId } = chain();
    T.addNote(t, t.currentId!, 'note', 5, newId);
    T.park(t, t.rootId!, 'later', 6, newId);
    T.toggleFlag(t, t.rootId!, 7);
    const json = (x: unknown) => JSON.parse(JSON.stringify(x));
    assert.deepStrictEqual(json(T.normalizeTrail(json(t))), json(t));
  });

  it('repairs missing fields and dangling references', () => {
    const { t } = chain();
    const raw = JSON.parse(JSON.stringify(t));
    const someId = Object.keys(raw.nodes)[1];
    delete raw.nodes[someId].notes;
    raw.children[t.rootId!].push('ghost');
    raw.currentId = 'ghost';
    const fixed = T.normalizeTrail(raw)!;
    assert.deepStrictEqual(fixed.nodes[someId].notes, []);
    assert.ok(!fixed.children[t.rootId!].includes('ghost'));
    assert.strictEqual(fixed.currentId, undefined);
    assert.strictEqual(T.normalizeTrail({ nope: 1 }), undefined);
  });

  it('labels nodes by symbol, or by file and line outside any symbol', () => {
    assert.strictEqual(T.nodeLabel({ anchor: anchor('a/b/x.ts', ['Outer', 'Inner', 'go']) } as any), 'Inner.go');
    assert.strictEqual(T.nodeLabel({ anchor: anchor('a/b/x.ts', [], 9) } as any), 'x.ts:10');
  });
});
