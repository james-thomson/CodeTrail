import * as assert from 'assert';
import { relocate } from '../../src/model/relocate';
import { Anchor, SymbolLike } from '../../src/model/types';
import { sym } from './helpers';

/** Build a file and its symbols from an outline: [name, kind, body lines][] inside a class. */
function file(className: string, methods: [string, string[]][], preamble: string[] = []): { lines: string[]; symbols: SymbolLike[] } {
  const lines = [...preamble, `public class ${className} {`];
  const children: SymbolLike[] = [];
  for (const [name, body] of methods) {
    const start = lines.length;
    lines.push(`    public void ${name}() {`, ...body.map((b) => '        ' + b), '    }');
    children.push(sym(name, 'Method', start, lines.length - 1));
  }
  lines.push('}');
  return { lines, symbols: [sym(className, 'Class', preamble.length, lines.length - 1, children)] };
}

function anchorIn(f: { lines: string[] }, symbolPath: string[], text: string, symStart: number): Anchor {
  const line = f.lines.findIndex((l) => l.trim() === text);
  return { uri: 'file:///ws/Svc.java', path: 'Svc.java', symbolPath, line, character: f.lines[line].indexOf('total'), lineText: f.lines[line], lineInSymbol: line - symStart };
}

const original = file('Svc', [
  ['place', ['int total = calc.total(sku);', 'return save(total);']],
  ['quote', ['int total = calc.total(sku);', 'return total;']],
]);
const placeAnchor = anchorIn(original, ['Svc', 'place'], 'int total = calc.total(sku);', 1);
const quoteAnchor = anchorIn(original, ['Svc', 'quote'], 'int total = calc.total(sku);', 5);

describe('finding a node again after edits', () => {
  it('is exact when nothing changed', () => {
    const r = relocate(placeAnchor, original.lines, original.symbols);
    assert.deepStrictEqual(r, { status: 'exact', line: placeAnchor.line, character: placeAnchor.character, lineInSymbol: 1 });
  });

  it('follows the line when code is inserted above', () => {
    const edited = file('Svc', [
      ['added', ['log();', 'log();']],
      ['place', ['int total = calc.total(sku);', 'return save(total);']],
      ['quote', ['int total = calc.total(sku);', 'return total;']],
    ], ['import x;', '']);
    const r = relocate(placeAnchor, edited.lines, edited.symbols);
    assert.strictEqual(r.status, 'moved');
    assert.strictEqual(edited.lines[(r as any).line].trim(), 'int total = calc.total(sku);');
    assert.strictEqual((r as any).line, 8);
  });

  it('picks the copy inside the right method when the same line appears in two methods', () => {
    const edited = file('Svc', [
      ['quote', ['int total = calc.total(sku);', 'return total;']],
      ['place', ['int total = calc.total(sku);', 'return save(total);']],
    ]);
    assert.strictEqual((relocate(placeAnchor, edited.lines, edited.symbols) as any).line, 6);
    assert.strictEqual((relocate(quoteAnchor, edited.lines, edited.symbols) as any).line, 2);
  });

  it('copes with re-indentation and keeps the column on the same token', () => {
    const lines = original.lines.map((l) => (l.includes('calc.total') ? '\t' + l.trim() : l));
    const r = relocate(placeAnchor, lines, original.symbols) as any;
    assert.strictEqual(r.status, 'moved');
    assert.strictEqual(lines[r.line].slice(r.character, r.character + 5), 'total');
  });

  it('copes with lines inserted inside the method above the spot', () => {
    const edited = file('Svc', [
      ['place', ['validate(sku);', 'audit();', 'int total = calc.total(sku);', 'return save(total);']],
      ['quote', ['int total = calc.total(sku);', 'return total;']],
    ]);
    const r = relocate(placeAnchor, edited.lines, edited.symbols) as any;
    assert.strictEqual(r.line, 4);
    assert.strictEqual(r.lineInSymbol, 3);
  });

  it('is stale, with the method as an explicit fallback, when the line was changed', () => {
    const edited = file('Svc', [
      ['place', ['int total = calc.totalWithTax(sku);', 'return save(total);']],
      ['quote', ['int total = calc.total(sku);', 'return total;']],
    ]);
    const r = relocate(placeAnchor, edited.lines, edited.symbols);
    assert.strictEqual(r.status, 'stale');
    assert.deepStrictEqual((r as any).fallback, { line: 1, character: 4 });
  });

  it('is stale when the method was renamed, even though the line still exists elsewhere', () => {
    const edited = file('Svc', [
      ['submit', ['int total = calc.total(sku);', 'return save(total);']],
      ['quote', ['int total = calc.total(sku);', 'return total;']],
    ]);
    const r = relocate(placeAnchor, edited.lines, edited.symbols);
    assert.strictEqual(r.status, 'stale');
    assert.match((r as any).reason, /Svc.place no longer exists/);
  });

  it('is stale when the line appears twice in the method at equal distance', () => {
    const edited = file('Svc', [
      ['place', ['int total = calc.total(sku);', 'int total = calc.total(sku);', 'return save(total);']],
    ]);
    const a = { ...placeAnchor, lineInSymbol: undefined, line: 99 };
    assert.strictEqual(relocate(a, edited.lines, edited.symbols).status, 'moved', 'nearest wins when distances differ');
    const tie = { ...placeAnchor, lineInSymbol: 2 };
    const edited2 = file('Svc', [['place', ['int total = calc.total(sku);', 'x();', 'int total = calc.total(sku);']]]);
    assert.strictEqual(relocate(tie, edited2.lines, edited2.symbols).status, 'stale');
  });

  it('chooses the right overload', () => {
    const lines = [
      'class Svc {',
      '  void place(String a) {',
      '    go(a);',
      '  }',
      '  void place(String a, int b) {',
      '    log();',
      '    go(a);',
      '  }',
      '}',
    ];
    const symbols = [sym('Svc', 'Class', 0, 8, [sym('place(String)', 'Method', 1, 3), sym('place(String, int)', 'Method', 4, 7)])];
    const a: Anchor = { uri: 'u', path: 'Svc.java', symbolPath: ['Svc', 'place'], line: 6, character: 4, lineText: '    go(a);', lineInSymbol: 2 };
    const shifted = ['// header', ...lines];
    const shiftedSyms = [sym('Svc', 'Class', 1, 9, [sym('place(String)', 'Method', 2, 4), sym('place(String, int)', 'Method', 5, 8)])];
    assert.strictEqual((relocate(a, lines, symbols) as any).line, 6);
    assert.strictEqual((relocate(a, shifted, shiftedSyms) as any).line, 7);
  });

  it('is stale when the file is gone', () => {
    assert.deepStrictEqual(relocate(placeAnchor, undefined, undefined), { status: 'stale', reason: 'file not found' });
  });

  describe('without symbols (language server not ready)', () => {
    it('trusts the line if it is unchanged', () => {
      assert.strictEqual(relocate(placeAnchor, original.lines, undefined).status, 'exact');
    });
    it('trusts a unique match elsewhere', () => {
      const lines = ['// new', ...original.lines.filter((l, i) => !(l.includes('calc.total') && i > 3))];
      const r = relocate(placeAnchor, lines, undefined) as any;
      assert.strictEqual(r.status, 'moved');
      assert.strictEqual(r.line, placeAnchor.line + 1);
    });
    it('refuses to guess between duplicates', () => {
      const lines = ['// new', ...original.lines];
      assert.strictEqual(relocate(placeAnchor, lines, undefined).status, 'stale');
    });
  });

  it('relocates a spot outside any symbol (e.g. an import) to the nearest match', () => {
    const lines = ['import a;', 'import b;', '', 'class X {}'];
    const a: Anchor = { uri: 'u', path: 'X.java', symbolPath: [], line: 1, character: 0, lineText: 'import b;' };
    assert.strictEqual((relocate(a, ['package p;', ...lines], undefined) as any).line, 2);
    assert.strictEqual(relocate(a, ['import a;'], undefined).status, 'stale');
  });
});
