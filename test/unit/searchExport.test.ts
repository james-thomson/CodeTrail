import * as assert from 'assert';
import { trailToMarkdown } from '../../src/model/exportMarkdown';
import { searchTrails } from '../../src/model/search';
import * as T from '../../src/model/trail';
import { anchor, ids } from './helpers';

const cls = (f: string) => f.split('/').pop()!.split('.')[0];

function make(question: string, files: string[], note?: string, updatedAt = 1) {
  const newId = ids();
  const t = T.createTrail(question, 1, newId);
  t.id = question;
  for (let i = 1; i < files.length; i++) {
    T.recordJump(t, anchor(files[i - 1], [cls(files[i - 1]), 'run']), anchor(files[i], [cls(files[i]), 'run']), 'definition', 2, { newId });
  }
  if (note) T.addNote(t, t.currentId!, note, 3, newId);
  t.updatedAt = updatedAt;
  return t;
}

describe('search', () => {
  const trails = [
    make('How is tax applied?', ['src/OrderController.java', 'src/TaxRules.java'], 'flat 20% rate', 5),
    make('Why is checkout slow?', ['src/api.ts', 'src/cartService.ts'], 'load() is called twice', 9),
    make('Where are orders saved?', ['src/OrderRepo.java'], undefined, 7),
  ];
  const q = (s: string) => searchTrails(trails, s).map((r) => r.trail.id);

  it('lists everything, newest first, for an empty query', () => {
    assert.deepStrictEqual(q(''), ['Why is checkout slow?', 'Where are orders saved?', 'How is tax applied?']);
  });
  it('matches questions, notes and files, case-insensitively', () => {
    assert.deepStrictEqual(q('TAX'), ['How is tax applied?']);
    assert.deepStrictEqual(q('twice'), ['Why is checkout slow?']);
    assert.deepStrictEqual(q('cartService.ts'), ['Why is checkout slow?']);
  });
  it('requires every term to match somewhere', () => {
    assert.deepStrictEqual(q('order rate'), ['How is tax applied?']);
    assert.deepStrictEqual(q('order missingword'), []);
  });
  it('ranks question matches above file matches', () => {
    assert.deepStrictEqual(q('order'), ['Where are orders saved?', 'How is tax applied?']);
  });
  it('reports which node a note hit came from', () => {
    const hit = searchTrails(trails, 'twice')[0].hits.find((h) => h.field === 'note')!;
    assert.ok(hit.nodeId);
  });
});

describe('markdown export', () => {
  it('writes the question, finding, nested trail with links, notes and parked questions', () => {
    const t = make('How is tax applied?', ['src/OrderController.java', 'src/TaxRules.java'], 'flat 20% rate');
    T.park(t, t.rootId!, 'What about refunds?', 4);
    T.toggleFlag(t, t.currentId!, 5);
    T.endTrail(t, 'TaxRules.rateFor decides; 0% for books.', 6);
    const md = trailToMarkdown(t, (a) => `${a.path}#L${a.line + 1}`);
    assert.match(md, /^# How is tax applied\?/);
    assert.match(md, /## What I found\n\nTaxRules.rateFor decides; 0% for books./);
    assert.match(md, /^- \[OrderController.run\]\(src\/OrderController.java#L1\)/m);
    assert.match(md, /^ {2}- \[TaxRules.run\]\(src\/TaxRules.java#L1\) — src\/TaxRules.java:1 🚩/m);
    assert.match(md, /📝 flat 20% rate/);
    assert.match(md, /## Still parked\n\n- What about refunds\? — at \[OrderController.run\]/);
  });

  it('escapes brackets in labels and handles backticks in code lines', () => {
    const t = T.createTrail('q', 1, ids());
    T.standAt(t, anchor('a.ts', ['arr[0]'], 0, 'const s = `x`;'), 1);
    const md = trailToMarkdown(t, () => 'a.ts#L1');
    assert.match(md, /\[arr\\\[0\\\]\]/);
    assert.match(md, /`` const s = `x`; ``/);
  });
});
