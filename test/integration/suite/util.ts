import * as assert from 'assert';
import * as vscode from 'vscode';
import type { CodeTrailApi } from '../../../src/extension';
import { nodeLabel } from '../../../src/model/trail';
import { Trail } from '../../../src/model/types';

export const ws = () => vscode.workspace.workspaceFolders![0].uri;
export const javaFile = (n: string) => vscode.Uri.joinPath(ws(), 'java-app/src/main/java/com/example/shop', n);
export const tsFile = (n: string) => vscode.Uri.joinPath(ws(), 'ts-app/src', n);

export async function api(): Promise<CodeTrailApi> {
  const ext = vscode.extensions.getExtension<CodeTrailApi>('local.code-trail');
  assert.ok(ext, 'extension not found');
  return ext.activate();
}

/** Open a file and put the cursor inside `needle` (at `offset` characters into it). */
export async function cursorAt(uri: vscode.Uri, needle: string, offset = 1): Promise<vscode.TextEditor> {
  const doc = await vscode.workspace.openTextDocument(uri);
  const i = doc.getText().indexOf(needle);
  assert.ok(i >= 0, `"${needle}" not found in ${uri.path}`);
  const pos = doc.positionAt(i + offset);
  const editor = await vscode.window.showTextDocument(doc, { selection: new vscode.Range(pos, pos) });
  return editor;
}

export async function until<T>(what: string, fn: () => Thenable<T | undefined>, ok: (v: T | undefined) => boolean, ms = 180_000): Promise<T> {
  const end = Date.now() + ms;
  let last: T | undefined;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (ok(last)) return last as T;
    } catch {
      // provider not ready
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out waiting for ${what}. Last result: ${JSON.stringify(last)?.slice(0, 300)}`);
}

export const nonEmpty = (v: unknown) => Array.isArray(v) ? v.length > 0 : !!v;

export function activeEditorAt(): string {
  const e = vscode.window.activeTextEditor!;
  return `${e.document.uri.path.split('/').pop()}:${e.selection.active.line + 1}`;
}

export function pathTo(trail: Trail, id = trail.currentId!): string[] {
  const out: string[] = [];
  for (let n = trail.nodes[id]; n; n = trail.nodes[n.parentId!]) out.unshift(nodeLabel(n));
  return out;
}

export function nodeByLabel(trail: Trail, label: string) {
  const n = Object.values(trail.nodes).find((x) => nodeLabel(x) === label);
  assert.ok(n, `no node "${label}" in ${Object.values(trail.nodes).map(nodeLabel).join(', ')}`);
  return n;
}
