import { Anchor, SymbolKindName, SymbolLike } from '../../src/model/types';

export function ids() {
  let i = 0;
  return () => `n${++i}`;
}

export function anchor(file: string, symbolPath: string[], line = 0, lineText = `line ${line}`, extra: Partial<Anchor> = {}): Anchor {
  return { uri: `file:///ws/${file}`, path: file, symbolPath, line, character: 0, lineText, ...extra };
}

export function sym(name: string, kind: SymbolKindName, start: number, end: number, children: SymbolLike[] = []): SymbolLike {
  return {
    name, kind,
    range: { start: { line: start, character: 0 }, end: { line: end, character: 1 } },
    selectionRange: { start: { line: start, character: 4 }, end: { line: start, character: 4 + name.length } },
    children,
  };
}
