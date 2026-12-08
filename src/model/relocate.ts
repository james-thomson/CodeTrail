import { findByPath } from './symbols';
import { Anchor, SymbolLike } from './types';

export type Relocation =
  | { status: 'exact' | 'moved'; line: number; character: number; lineInSymbol?: number }
  | { status: 'stale'; reason: string; fallback?: { line: number; character: number } };

/** Ignore indentation and whitespace runs, so reformatting doesn't lose a node. */
export function normalizeLine(s: string): string {
  return s.trim().replace(/\s+/g, ' ');
}

function indent(s: string): number {
  return s.length - s.trimStart().length;
}

function found(anchor: Anchor, lines: string[], line: number, symbolStart?: number): Relocation {
  const unchanged = line === anchor.line && lines[line] === anchor.lineText;
  const shift = indent(lines[line]) - indent(anchor.lineText);
  const character = Math.max(0, Math.min(lines[line].length, anchor.character + shift));
  return {
    status: unchanged ? 'exact' : 'moved',
    line,
    character,
    lineInSymbol: symbolStart === undefined ? undefined : line - symbolStart,
  };
}

/** Lines in [from, to] whose normalized text equals `target`. */
function matches(lines: string[], target: string, from = 0, to = lines.length - 1): number[] {
  const out: number[] = [];
  for (let i = Math.max(0, from); i <= Math.min(to, lines.length - 1); i++) {
    if (normalizeLine(lines[i]) === target) out.push(i);
  }
  return out;
}

/** The single closest line to `expected`, or undefined if two are equally close. */
function nearest(candidates: number[], expected: number): number | undefined {
  const sorted = [...candidates].sort((a, b) => Math.abs(a - expected) - Math.abs(b - expected));
  if (sorted.length === 0) return undefined;
  if (sorted.length > 1 && Math.abs(sorted[0] - expected) === Math.abs(sorted[1] - expected)) return undefined;
  return sorted[0];
}

/**
 * Find an anchor again in the current version of its file.
 *
 * @param lines   the file's current lines, or undefined if the file can't be opened
 * @param symbols the file's document symbols, or undefined if the language server gave none
 *
 * Never guesses: when the spot can't be pinned down it returns 'stale', with the enclosing symbol
 * as a fallback the UI may offer explicitly.
 */
export function relocate(anchor: Anchor, lines: string[] | undefined, symbols: SymbolLike[] | undefined): Relocation {
  if (!lines) return { status: 'stale', reason: 'file not found' };
  const target = normalizeLine(anchor.lineText);
  const haveSymbols = !!symbols && symbols.length > 0;

  if (anchor.symbolPath.length > 0 && haveSymbols) {
    const name = anchor.symbolPath.join('.');
    const candidates = findByPath(symbols!, anchor.symbolPath);
    if (candidates.length === 0) return { status: 'stale', reason: `${name} no longer exists` };

    let best: { line: number; start: number; dist: number } | undefined;
    let tie = false;
    for (const c of candidates) {
      const start = c.range.start.line;
      const expected = anchor.lineInSymbol !== undefined ? start + anchor.lineInSymbol : anchor.line;
      const hits = target ? matches(lines, target, start, c.range.end.line) : (expected <= c.range.end.line ? [expected] : []);
      for (const h of hits) {
        const dist = Math.abs(h - expected);
        if (!best || dist < best.dist) {
          best = { line: h, start, dist };
          tie = false;
        } else if (dist === best.dist && h !== best.line) {
          tie = true;
        }
      }
    }
    if (best && !tie) return found(anchor, lines, best.line, best.start);

    const closest = [...candidates].sort(
      (a, b) => Math.abs(a.range.start.line - anchor.line) - Math.abs(b.range.start.line - anchor.line))[0];
    const sel = closest.selectionRange ?? closest.range;
    return {
      status: 'stale',
      reason: tie ? `the line appears more than once in ${name}` : `the line was changed or removed from ${name}`,
      fallback: { line: sel.start.line, character: sel.start.character },
    };
  }

  if (!target) {
    return anchor.line < lines.length && normalizeLine(lines[anchor.line]) === ''
      ? found(anchor, lines, anchor.line)
      : { status: 'stale', reason: 'blank line moved' };
  }

  const hits = matches(lines, target);
  if (hits.includes(anchor.line)) return found(anchor, lines, anchor.line);
  if (anchor.symbolPath.length > 0) {
    // No symbols to narrow the search: only trust a match that is unique in the file.
    return hits.length === 1
      ? found(anchor, lines, hits[0])
      : { status: 'stale', reason: hits.length ? 'the line appears more than once and symbols are unavailable' : 'the line was changed or removed' };
  }
  const line = nearest(hits, anchor.line);
  return line === undefined
    ? { status: 'stale', reason: hits.length ? 'the line appears more than once' : 'the line was changed or removed' }
    : found(anchor, lines, line);
}
