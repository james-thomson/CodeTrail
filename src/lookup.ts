import * as vscode from 'vscode';
import { relocate, Relocation } from './model/relocate';
import { baseName, enclosingSymbols } from './model/symbols';
import { Anchor, SymbolKindName, SymbolLike } from './model/types';

export type JumpKind = 'definition' | 'reference' | 'implementation';

const PROVIDER: Record<JumpKind, string> = {
  definition: 'vscode.executeDefinitionProvider',
  reference: 'vscode.executeReferenceProvider',
  implementation: 'vscode.executeImplementationProvider',
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function plainRange(r: vscode.Range) {
  return { start: { line: r.start.line, character: r.start.character }, end: { line: r.end.line, character: r.end.character } };
}

function kindName(k: vscode.SymbolKind): SymbolKindName {
  return (vscode.SymbolKind[k] ?? 'Variable') as SymbolKindName;
}

/** Providers may answer with nested DocumentSymbols or flat SymbolInformation; nest the latter by range. */
export function toSymbolLikes(raw: (vscode.DocumentSymbol | vscode.SymbolInformation)[]): SymbolLike[] {
  if (raw.length === 0) return [];
  if ('children' in raw[0]) {
    const conv = (s: vscode.DocumentSymbol): SymbolLike => ({
      name: s.name, kind: kindName(s.kind), range: plainRange(s.range), selectionRange: plainRange(s.selectionRange),
      children: (s.children ?? []).map(conv),
    });
    return (raw as vscode.DocumentSymbol[]).map(conv);
  }
  const flat = (raw as vscode.SymbolInformation[])
    .map((s) => ({ name: s.name, kind: kindName(s.kind), range: plainRange(s.location.range), children: [] as SymbolLike[] }))
    .sort((a, b) => a.range.start.line - b.range.start.line || b.range.end.line - a.range.end.line);
  const roots: SymbolLike[] = [];
  const stack: SymbolLike[] = [];
  for (const s of flat) {
    while (stack.length && stack[stack.length - 1].range.end.line < s.range.end.line) stack.pop();
    (stack.length ? stack[stack.length - 1].children! : roots).push(s);
    stack.push(s);
  }
  return roots;
}

/**
 * Document symbols, waiting up to `waitMs` for a language server that is still starting
 * (the Java server can take a while after a window opens). Undefined when none arrive.
 */
export async function documentSymbols(doc: vscode.TextDocument, waitMs = 0): Promise<SymbolLike[] | undefined> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const raw = await vscode.commands.executeCommand<(vscode.DocumentSymbol | vscode.SymbolInformation)[]>(
        'vscode.executeDocumentSymbolProvider', doc.uri);
      if (raw && raw.length) return toSymbolLikes(raw);
    } catch {
      // No provider registered yet.
    }
    if (Date.now() >= deadline) return undefined;
    await sleep(400);
  }
}

export function symbolWait(): number {
  return vscode.workspace.getConfiguration('codeTrail').get<number>('symbolTimeoutMs', 5000);
}

export async function captureAnchor(doc: vscode.TextDocument, pos: vscode.Position): Promise<Anchor> {
  const symbols = (await documentSymbols(doc, symbolWait())) ?? [];
  const chain = enclosingSymbols(symbols, pos);
  const inner = chain[chain.length - 1];
  return {
    uri: doc.uri.toString(),
    path: vscode.workspace.asRelativePath(doc.uri, false),
    symbolPath: chain.map((s) => baseName(s.name)),
    line: pos.line,
    character: pos.character,
    lineText: doc.lineAt(pos.line).text,
    lineInSymbol: inner ? pos.line - inner.range.start.line : undefined,
  };
}

export interface Target {
  uri: vscode.Uri;
  range: vscode.Range;
}

export async function findTargets(kind: JumpKind, doc: vscode.TextDocument, pos: vscode.Position): Promise<Target[]> {
  const raw = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[] | vscode.Location | undefined>(
    PROVIDER[kind], doc.uri, pos);
  const list = !raw ? [] : Array.isArray(raw) ? raw : [raw];
  const targets = list.map((l) =>
    'targetUri' in l ? { uri: l.targetUri, range: l.targetSelectionRange ?? l.targetRange } : { uri: l.uri, range: l.range });
  const seen = new Set<string>();
  return targets.filter((t) => {
    // References include the spot under the cursor; going there is not a jump.
    if (kind === 'reference' && t.uri.toString() === doc.uri.toString() && t.range.contains(pos)) return false;
    const key = `${t.uri.toString()}#${t.range.start.line}:${t.range.start.character}`;
    return seen.has(key) ? false : (seen.add(key), true);
  });
}

export async function openLines(uri: vscode.Uri): Promise<{ doc: vscode.TextDocument; lines: string[] } | undefined> {
  try {
    const doc = await vscode.workspace.openTextDocument(uri);
    const lines: string[] = [];
    for (let i = 0; i < doc.lineCount; i++) lines.push(doc.lineAt(i).text);
    return { doc, lines };
  } catch {
    return undefined;
  }
}

/**
 * Find an anchor in the file as it is now.
 * `strict`: if symbols are unavailable for an anchor that has a symbol path, don't judge at all
 * (returns undefined), so a slow language server can't make good nodes look stale.
 */
export async function locate(anchor: Anchor, opts: { strict?: boolean; waitMs?: number } = {}): Promise<{ result: Relocation; doc?: vscode.TextDocument; lines?: string[] } | undefined> {
  const opened = await openLines(vscode.Uri.parse(anchor.uri));
  if (!opened) return { result: relocate(anchor, undefined, undefined) };
  const symbols = await documentSymbols(opened.doc, opts.waitMs ?? symbolWait());
  if (!symbols && opts.strict && anchor.symbolPath.length) return undefined;
  return { result: relocate(anchor, opened.lines, symbols), doc: opened.doc, lines: opened.lines };
}

export async function reveal(uri: vscode.Uri, pos: vscode.Position, opts: { preview?: boolean; preserveFocus?: boolean } = {}): Promise<vscode.TextEditor> {
  const sel = new vscode.Range(pos, pos);
  const editor = await vscode.window.showTextDocument(uri, { selection: sel, preview: opts.preview ?? false, preserveFocus: opts.preserveFocus });
  editor.revealRange(sel, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  return editor;
}

/** Quick pick over several results, previewing each as it is highlighted. Restores the editor on cancel. */
export async function pickTarget(targets: Target[], kind: JumpKind): Promise<Target | undefined> {
  const origin = vscode.window.activeTextEditor;
  const originSel = origin?.selection;
  const items = await Promise.all(targets.map(async (t) => {
    const opened = await openLines(t.uri);
    const text = opened?.lines[t.range.start.line]?.trim() ?? '';
    const rel = vscode.workspace.asRelativePath(t.uri, false);
    return {
      label: `${rel.split('/').pop()}:${t.range.start.line + 1}`,
      description: rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '',
      detail: text,
      target: t,
    };
  }));
  const qp = vscode.window.createQuickPick<(typeof items)[number]>();
  qp.items = items;
  qp.title = `${items.length} ${kind === 'reference' ? 'references' : kind === 'implementation' ? 'implementations' : 'definitions'}`;
  qp.placeholder = 'Pick where to go (this spot becomes a fork in the trail)';
  qp.matchOnDescription = true;
  qp.matchOnDetail = true;
  const previewOn = vscode.workspace.getConfiguration('codeTrail').get<boolean>('previewPicks', true);
  qp.onDidChangeActive((a) => {
    if (previewOn && a[0]) reveal(a[0].target.uri, a[0].target.range.start, { preview: true, preserveFocus: true }).then(undefined, () => undefined);
  });
  const chosen = await new Promise<Target | undefined>((resolve) => {
    qp.onDidAccept(() => {
      resolve(qp.selectedItems[0]?.target);
      qp.hide();
    });
    qp.onDidHide(() => resolve(undefined));
    qp.show();
  });
  qp.dispose();
  if (!chosen && origin && originSel) {
    await vscode.window.showTextDocument(origin.document, { selection: originSel, viewColumn: origin.viewColumn });
  }
  return chosen;
}
