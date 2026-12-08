import * as path from 'path';
import * as vscode from 'vscode';
import { trailToMarkdown } from './model/exportMarkdown';
import { searchTrails } from './model/search';
import * as T from './model/trail';
import { Anchor, Trail } from './model/types';
import { captureAnchor, findTargets, JumpKind, locate, pickTarget, reveal } from './lookup';
import { TrailStore } from './store';
import { El, SavedTrailsProvider, TrailTreeProvider } from './views';

/** The extension's public surface, returned from activate() so integration tests can drive it. */
export interface CodeTrailApi {
  store: TrailStore;
  activeTrail(): Trail | undefined;
}

export class CodeTrail implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly tree: TrailTreeProvider;
  private readonly saved: SavedTrailsProvider;
  private readonly treeView: vscode.TreeView<El>;
  private readonly status: vscode.StatusBarItem;

  constructor(readonly store: TrailStore) {
    this.tree = new TrailTreeProvider(() => this.activeTrail());
    this.saved = new SavedTrailsProvider(store);
    this.treeView = vscode.window.createTreeView('codeTrail.trail', { treeDataProvider: this.tree, showCollapseAll: true });
    this.status = vscode.window.createStatusBarItem('codeTrail.question', vscode.StatusBarAlignment.Left, 100);
    this.status.name = 'Code Trail question';
    this.status.command = 'codeTrail.trail.focus';
    this.disposables.push(
      this.treeView,
      this.status,
      vscode.window.registerTreeDataProvider('codeTrail.saved', this.saved),
    );
    this.registerCommands();
  }

  activeTrail(): Trail | undefined {
    return this.store.activeId ? this.store.get(this.store.activeId) : undefined;
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  // ---------------------------------------------------------------- rendering

  render(): void {
    const t = this.activeTrail();
    vscode.commands.executeCommand('setContext', 'codeTrail.active', !!t);
    this.tree.refresh();
    this.saved.refresh();
    if (!t) {
      this.treeView.message = undefined;
      this.treeView.description = undefined;
      this.status.hide();
      return;
    }
    // The question stays pinned above the tree and in the status bar.
    this.treeView.message = `❓ ${t.question}`;
    this.treeView.description = `${Object.keys(t.nodes).length} spots`;
    const cur = T.current(t);
    this.status.text = `$(compass) ${t.question.length > 60 ? t.question.slice(0, 57) + '…' : t.question}`;
    this.status.tooltip = new vscode.MarkdownString(`**Code Trail:** ${t.question}${cur ? `\n\nAt: ${T.nodeLabel(cur)}` : ''}\n\nClick to show the trail.`);
    this.status.show();
  }

  private revealCurrent(): void {
    const t = this.activeTrail();
    if (!t?.currentId || !this.treeView.visible) return;
    this.treeView.reveal(this.tree.nodeEl(t.currentId), { select: true, focus: false, expand: true }).then(undefined, () => undefined);
  }

  /** Apply a change to the active trail, persist it, redraw. */
  private async mutate<R>(fn: (t: Trail, now: number) => R): Promise<R | undefined> {
    const t = this.activeTrail();
    if (!t) {
      this.noTrail();
      return undefined;
    }
    const r = fn(t, Date.now());
    await this.store.save(t);
    this.render();
    this.revealCurrent();
    return r;
  }

  private noTrail(): void {
    vscode.window.showInformationMessage('No active trail.', 'Start a trail', 'Open saved trail').then((c) => {
      if (c === 'Start a trail') vscode.commands.executeCommand('codeTrail.start');
      if (c === 'Open saved trail') vscode.commands.executeCommand('codeTrail.open');
    });
  }

  private hereAnchor(): Promise<Anchor> | undefined {
    const e = vscode.window.activeTextEditor;
    return e ? captureAnchor(e.document, e.selection.active) : undefined;
  }

  // ---------------------------------------------------------------- commands

  private registerCommands(): void {
    const reg = (id: string, fn: (...args: any[]) => unknown) => this.disposables.push(vscode.commands.registerCommand(id, fn));
    reg('codeTrail.start', (q?: string) => this.start(q));
    reg('codeTrail.goToDefinition', () => this.jump('definition'));
    reg('codeTrail.findReferences', () => this.jump('reference'));
    reg('codeTrail.goToImplementation', () => this.jump('implementation'));
    reg('codeTrail.addSpot', () => this.addSpot());
    reg('codeTrail.addNote', (arg?: string | El, text?: string) => this.addNote(nodeIdOf(arg), text));
    reg('codeTrail.park', (arg?: string | El, text?: string) => this.park(nodeIdOf(arg), text));
    reg('codeTrail.toggleFlag', (arg?: string | El) => this.toggleFlag(nodeIdOf(arg)));
    reg('codeTrail.takeMeBack', () => this.takeMeBack());
    reg('codeTrail.openNode', (arg: string | El) => this.openNode(nodeIdOf(arg)!));
    reg('codeTrail.removeNode', (arg?: string | El) => this.removeNode(nodeIdOf(arg)));
    reg('codeTrail.resolveParked', (el?: El) => this.setParked(el, true));
    reg('codeTrail.unresolveParked', (el?: El) => this.setParked(el, false));
    reg('codeTrail.end', (finding?: string) => this.end(finding));
    reg('codeTrail.open', (id?: string) => (id ? this.openTrail(id) : this.searchAndOpen()));
    reg('codeTrail.search', () => this.searchAndOpen());
    reg('codeTrail.export', (id?: string, target?: vscode.Uri) => this.export(id, target));
    reg('codeTrail.delete', (id?: string) => this.deleteTrail(id));
    reg('codeTrail.recheck', () => this.recheck(false));
  }

  async start(question?: string): Promise<Trail | undefined> {
    const q = question ?? await vscode.window.showInputBox({
      title: 'Start a trail',
      prompt: 'What question are you trying to answer?',
      placeHolder: 'e.g. Where does the order total get its tax?',
      ignoreFocusOut: true,
      validateInput: (v) => (v.trim() ? undefined : 'Type the question you are trying to answer'),
    });
    if (!q?.trim()) return undefined;
    const t = T.createTrail(q, Date.now());
    const here = await this.hereAnchor();
    if (here) T.standAt(t, here, Date.now(), undefined, 'start');
    await this.store.save(t);
    await this.store.setActive(t.id);
    this.render();
    vscode.commands.executeCommand('codeTrail.trail.focus').then(undefined, () => undefined);
    return t;
  }

  async jump(kind: JumpKind): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const doc = editor.document;
    const pos = editor.selection.active;
    const targets = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: `Code Trail: finding ${kind}s` },
      () => findTargets(kind, doc, pos));
    if (targets.length === 0) {
      vscode.window.setStatusBarMessage(`$(info) No ${kind} found here`, 4000);
      return;
    }
    const from = this.activeTrail() ? await captureAnchor(doc, pos) : undefined;
    const target = targets.length === 1 ? targets[0] : await pickTarget(targets, kind);
    if (!target) return;
    const trail = this.activeTrail();
    if (trail && from) {
      const targetDoc = await vscode.workspace.openTextDocument(target.uri);
      const to = await captureAnchor(targetDoc, target.range.start);
      const r = await this.mutate((t, now) => T.recordJump(t, from, to, kind, now, { pickedFromMany: targets.length > 1 }));
      if (r?.branched) vscode.window.setStatusBarMessage(`$(git-branch) New branch from ${T.nodeLabel(r.from)}`, 3000);
    }
    await reveal(target.uri, target.range.start);
  }

  async addSpot(): Promise<void> {
    const here = await this.hereAnchor();
    if (!here) return;
    const r = await this.mutate((t, now) => T.addManual(t, here, now));
    if (r) vscode.window.setStatusBarMessage(`$(pin) ${r.created ? 'Added' : 'Back at'} ${T.nodeLabel(r.node)}`, 3000);
  }

  /** Default target for notes, flags and parking: the current node. */
  private targetNode(id?: string): string | undefined {
    const t = this.activeTrail();
    if (!t) {
      this.noTrail();
      return undefined;
    }
    const nodeId = id ?? t.currentId;
    if (!nodeId) vscode.window.showInformationMessage('The trail has no spots yet. Jump somewhere or add this spot first.');
    return nodeId;
  }

  async addNote(nodeId?: string, text?: string): Promise<void> {
    const id = this.targetNode(nodeId);
    if (!id) return;
    const label = T.nodeLabel(this.activeTrail()!.nodes[id]);
    const note = text ?? await vscode.window.showInputBox({ title: `Note on ${label}`, prompt: 'What did you learn here?', ignoreFocusOut: true });
    if (note?.trim()) await this.mutate((t, now) => T.addNote(t, id, note, now));
  }

  async park(nodeId?: string, text?: string): Promise<void> {
    const id = this.targetNode(nodeId);
    if (!id) return;
    const label = T.nodeLabel(this.activeTrail()!.nodes[id]);
    const q = text ?? await vscode.window.showInputBox({ title: `Park a side question at ${label}`, prompt: 'Something to look at later', ignoreFocusOut: true });
    if (q?.trim()) await this.mutate((t, now) => T.park(t, id, q, now));
  }

  async toggleFlag(nodeId?: string): Promise<void> {
    const id = this.targetNode(nodeId);
    if (!id) return;
    const on = await this.mutate((t, now) => T.toggleFlag(t, id, now));
    vscode.window.setStatusBarMessage(on ? '$(bookmark) Flagged' : 'Flag removed', 2000);
  }

  async takeMeBack(): Promise<void> {
    const t = this.activeTrail();
    if (!t) return this.noTrail();
    const target = T.backTarget(t);
    if (!target) {
      vscode.window.setStatusBarMessage('$(info) Already at the start of the trail', 3000);
      return;
    }
    await this.openNode(target.id);
  }

  /** Go to a node, finding it again after edits. Never jumps somewhere it isn't sure of. */
  async openNode(id: string): Promise<boolean> {
    const t = this.activeTrail();
    const n = t?.nodes[id];
    if (!t || !n) return false;
    const found = await locate(n.anchor);
    const r = found!.result;
    if (r.status === 'stale') {
      await this.mutate((tt, now) => {
        tt.nodes[id].stale = true;
        T.setCurrent(tt, id, now);
      });
      // Not awaited: the caller learns "not found" now; the buttons are an optional follow-up.
      vscode.window.showWarningMessage(
        `Couldn't find ${T.nodeLabel(n)} again: ${r.reason}.`,
        ...(r.fallback ? ['Open enclosing symbol'] : []), 'Open file',
      ).then(async (choice) => {
        if (choice === 'Open enclosing symbol' && r.fallback) {
          await reveal(vscode.Uri.parse(n.anchor.uri), new vscode.Position(r.fallback.line, r.fallback.character));
        } else if (choice === 'Open file' && found!.doc) {
          await vscode.window.showTextDocument(found!.doc);
        }
      });
      return false;
    }
    await this.mutate((tt, now) => {
      const node = tt.nodes[id];
      node.stale = false;
      node.anchor = { ...node.anchor, line: r.line, character: r.character, lineText: found!.lines![r.line], lineInSymbol: r.lineInSymbol ?? node.anchor.lineInSymbol };
      T.setCurrent(tt, id, now);
    });
    await reveal(vscode.Uri.parse(n.anchor.uri), new vscode.Position(r.line, r.character));
    return true;
  }

  async removeNode(nodeId?: string): Promise<void> {
    const id = this.targetNode(nodeId);
    if (!id) return;
    const t = this.activeTrail()!;
    let count = 0;
    T.walk({ ...t, rootId: id }, () => count++);
    if (count > 1) {
      const ok = await vscode.window.showWarningMessage(`Remove ${T.nodeLabel(t.nodes[id])} and the ${count - 1} spots under it?`, { modal: true }, 'Remove');
      if (ok !== 'Remove') return;
    }
    await this.mutate((tt, now) => T.removeNode(tt, id, now));
  }

  async setParked(el: El | undefined, done: boolean): Promise<void> {
    if (!el || (el.type !== 'parked' && el.type !== 'parkedRef')) return;
    await this.mutate((t, now) => T.setParkedDone(t, el.parkedId, done, now));
  }

  async end(finding?: string): Promise<void> {
    const t = this.activeTrail();
    if (!t) return this.noTrail();
    const open = T.openParked(t).length;
    const text = finding ?? await vscode.window.showInputBox({
      title: `End trail: ${t.question}`,
      prompt: `What did you find out?${open ? ` (${open} parked question${open === 1 ? '' : 's'} still open)` : ''}`,
      value: t.finding,
      ignoreFocusOut: true,
      validateInput: (v) => (v.trim() ? undefined : 'Write down what you found out'),
    });
    if (!text?.trim()) return;
    T.endTrail(t, text, Date.now());
    await this.store.save(t);
    await this.store.setActive(undefined);
    this.render();
    const c = await (finding === undefined
      ? vscode.window.showInformationMessage('Trail saved.', 'Export to Markdown')
      : Promise.resolve(undefined));
    if (c) await this.export(t.id);
  }

  async openTrail(id: string, focusNodeId?: string): Promise<void> {
    const t = this.store.get(id);
    if (!t) return;
    if (t.endedAt) T.reopenTrail(t, Date.now());
    await this.store.save(t);
    await this.store.setActive(id);
    this.render();
    await vscode.commands.executeCommand('codeTrail.trail.focus').then(undefined, () => undefined);
    const nodeId = focusNodeId ?? t.currentId;
    if (nodeId) this.treeView.reveal(this.tree.nodeEl(nodeId), { select: true, focus: false, expand: true }).then(undefined, () => undefined);
    if (t.finding) vscode.window.setStatusBarMessage(`$(pass) Found: ${t.finding}`, 8000);
    this.recheck(true);
  }

  async searchAndOpen(): Promise<void> {
    type Item = vscode.QuickPickItem & { id: string; nodeId?: string };
    const qp = vscode.window.createQuickPick<Item>();
    qp.title = 'Code Trail: open a saved trail';
    qp.placeholder = 'Search by question, finding, note, parked question, symbol or file';
    qp.matchOnDescription = false;
    qp.matchOnDetail = false;
    const fill = () => {
      qp.items = searchTrails(this.store.all(), qp.value).map(({ trail, hits }) => ({
        id: trail.id,
        nodeId: hits.find((h) => h.nodeId)?.nodeId,
        label: `${trail.endedAt ? '$(pass)' : '$(compass)'} ${trail.question}`,
        description: `${new Date(trail.updatedAt).toLocaleString()} · ${Object.keys(trail.nodes).length} spots`,
        detail: hits.filter((h) => h.field !== 'question').slice(0, 3).map((h) => `${h.field}: ${h.text}`).join('  ·  ') || trail.finding,
        alwaysShow: true,
      }));
    };
    fill();
    qp.onDidChangeValue(fill);
    const pick = await new Promise<Item | undefined>((resolve) => {
      qp.onDidAccept(() => {
        resolve(qp.selectedItems[0]);
        qp.hide();
      });
      qp.onDidHide(() => resolve(undefined));
      qp.show();
    });
    qp.dispose();
    if (pick) await this.openTrail(pick.id, pick.nodeId);
  }

  async export(id?: string, target?: vscode.Uri): Promise<vscode.Uri | undefined> {
    const t = id ? this.store.get(id) : this.activeTrail();
    if (!t) {
      vscode.window.showInformationMessage('Pick a trail to export from the Saved Trails view.');
      return undefined;
    }
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
    const slug = t.question.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'trail';
    const dest = target ?? await vscode.window.showSaveDialog({
      title: 'Export trail to Markdown',
      defaultUri: folder ? vscode.Uri.joinPath(folder, `trail-${slug}.md`) : undefined,
      filters: { Markdown: ['md'] },
    });
    if (!dest) return undefined;
    const md = trailToMarkdown(t, (a) => linkFrom(dest, a));
    await vscode.workspace.fs.writeFile(dest, Buffer.from(md, 'utf8'));
    if (!target) await vscode.window.showTextDocument(dest);
    return dest;
  }

  async deleteTrail(id?: string): Promise<void> {
    const t = id ? this.store.get(id) : this.activeTrail();
    if (!t) return;
    const ok = await vscode.window.showWarningMessage(`Delete the trail "${t.question}"?`, { modal: true }, 'Delete');
    if (ok !== 'Delete') return;
    await this.store.remove(t.id);
    this.render();
  }

  /**
   * Check every node of the active trail against the current code and update stale marks.
   * `quiet`: background run; skips nodes whose symbols aren't available yet rather than misjudging them.
   */
  async recheck(quiet: boolean): Promise<void> {
    const t = this.activeTrail();
    if (!t) return;
    let stale = 0;
    for (const n of Object.values(t.nodes)) {
      const found = await locate(n.anchor, { strict: quiet, waitMs: quiet ? 0 : undefined });
      if (!found) continue;
      const r = found.result;
      if (r.status === 'stale') {
        n.stale = true;
        stale++;
      } else {
        n.stale = false;
        n.anchor = { ...n.anchor, line: r.line, character: r.character, lineText: found.lines![r.line], lineInSymbol: r.lineInSymbol ?? n.anchor.lineInSymbol };
      }
    }
    if (this.activeTrail() !== t) return;
    await this.store.save(t);
    this.render();
    if (!quiet) vscode.window.showInformationMessage(stale ? `${stale} spot(s) could not be found again and are marked stale.` : 'Every spot was found.');
  }
}

function nodeIdOf(arg: string | El | undefined): string | undefined {
  if (!arg) return undefined;
  if (typeof arg === 'string') return arg;
  return arg.type === 'node' ? arg.id : 'nodeId' in arg ? arg.nodeId : undefined;
}

/** Link from the exported file to the code: relative when on the same file system, with a #L line fragment. */
export function linkFrom(mdFile: vscode.Uri, a: Anchor): string {
  const code = vscode.Uri.parse(a.uri);
  const frag = `#L${a.line + 1}`;
  if (code.scheme !== mdFile.scheme || code.authority !== mdFile.authority) return code.toString() + frag;
  const rel = path.posix.relative(path.posix.dirname(mdFile.path), code.path);
  return rel.split('/').map(encodeURIComponent).join('/') + frag;
}

let instance: CodeTrail | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<CodeTrailApi> {
  const root = context.storageUri ?? vscode.Uri.joinPath(context.globalStorageUri, 'no-workspace');
  const store = new TrailStore(root);
  await store.load();
  instance = new CodeTrail(store);
  context.subscriptions.push(instance);
  instance.render();
  if (store.activeId) setTimeout(() => instance?.recheck(true), 3000);
  return { store, activeTrail: () => instance?.activeTrail() };
}

export async function deactivate(): Promise<void> {
  await instance?.store.flush();
}
