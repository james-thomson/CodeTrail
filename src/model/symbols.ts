import { Pos, Range, SymbolLike } from './types';

const SCOPES = new Set([
  'Module', 'Namespace', 'Package', 'Class', 'Method', 'Constructor', 'Enum', 'Interface',
  'Function', 'Struct', 'Object',
]);
/** Variables, fields and properties only name a spot when they span several lines,
 *  i.e. `const handler = () => { ... }`, not `const total = 1`. */
const MULTILINE_ONLY = new Set(['Variable', 'Constant', 'Property', 'Field', 'EnumMember']);

export function contains(range: Range, pos: Pos): boolean {
  if (pos.line < range.start.line || pos.line > range.end.line) return false;
  if (pos.line === range.start.line && pos.character < range.start.character) return false;
  if (pos.line === range.end.line && pos.character > range.end.character) return false;
  return true;
}

function names(s: SymbolLike): boolean {
  if (SCOPES.has(s.kind)) return true;
  return MULTILINE_ONLY.has(s.kind) && s.range.end.line > s.range.start.line;
}

/** Strip Java's "(String, int)" signature suffix and similar decorations so names survive overload edits. */
export function baseName(name: string): string {
  const i = name.indexOf('(');
  return (i > 0 ? name.slice(0, i) : name).trim();
}

/** Innermost-last chain of naming symbols that contain `pos`. */
export function enclosingSymbols(symbols: SymbolLike[], pos: Pos): SymbolLike[] {
  const chain: SymbolLike[] = [];
  let level = symbols;
  for (;;) {
    // Smallest containing symbol at this level (ranges can overlap with decorators/annotations).
    const hits = level.filter((s) => contains(s.range, pos));
    if (hits.length === 0) return chain;
    hits.sort((a, b) => (a.range.end.line - a.range.start.line) - (b.range.end.line - b.range.start.line));
    const hit = hits[0];
    if (names(hit)) chain.push(hit);
    level = hit.children ?? [];
  }
}

export function symbolPathAt(symbols: SymbolLike[], pos: Pos): string[] {
  return enclosingSymbols(symbols, pos).map((s) => baseName(s.name));
}

/** All symbols whose name chain equals `path`. Several when overloads share a name. */
export function findByPath(symbols: SymbolLike[], path: string[]): SymbolLike[] {
  if (path.length === 0) return [];
  const out: SymbolLike[] = [];
  const walk = (level: SymbolLike[], i: number) => {
    for (const s of level) {
      if (!names(s)) {
        // Non-naming wrappers (rare) are transparent.
        walk(s.children ?? [], i);
        continue;
      }
      if (baseName(s.name) !== path[i]) continue;
      if (i === path.length - 1) out.push(s);
      else walk(s.children ?? [], i + 1);
    }
  };
  walk(symbols, 0);
  return out;
}
