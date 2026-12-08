import * as vscode from 'vscode';
import { childrenOf, isFork, nodeLabel, openParked } from './model/trail';
import { Trail, TrailNode } from './model/types';
import { TrailStore } from './store';

export type El =
  | { type: 'node'; id: string }
  | { type: 'note'; nodeId: string; noteId: string }
  | { type: 'parked'; nodeId: string; parkedId: string }
  | { type: 'parkedGroup' }
  | { type: 'parkedRef'; nodeId: string; parkedId: string };

const ICON: Record<TrailNode['kind'], string> = {
  start: 'home', definition: 'symbol-method', reference: 'references', implementation: 'symbol-interface',
  manual: 'pin', walked: 'debug-step-over',
};

/** Element objects are cached so TreeView.reveal gets identical references back. */
class ElCache {
  private map = new Map<string, El>();
  get<T extends El>(el: T): T {
    const k = JSON.stringify(el);
    const hit = this.map.get(k) as T | undefined;
    if (hit) return hit;
    this.map.set(k, el);
    return el;
  }
  clear() {
    this.map.clear();
  }
}

export class TrailTreeProvider implements vscode.TreeDataProvider<El> {
  private readonly changed = new vscode.EventEmitter<El | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly cache = new ElCache();

  constructor(private readonly getTrail: () => Trail | undefined) {}

  refresh(): void {
    this.cache.clear();
    this.changed.fire(undefined);
  }

  nodeEl(id: string): El {
    return this.cache.get({ type: 'node', id });
  }

  getChildren(el?: El): El[] {
    const t = this.getTrail();
    if (!t) return [];
    if (!el) {
      const out: El[] = [];
      if (t.rootId) out.push(this.nodeEl(t.rootId));
      if (openParked(t).length) out.push(this.cache.get({ type: 'parkedGroup' }));
      return out;
    }
    if (el.type === 'parkedGroup') {
      return openParked(t).map(({ node, parked }) => this.cache.get({ type: 'parkedRef', nodeId: node.id, parkedId: parked.id }));
    }
    if (el.type !== 'node') return [];
    const n = t.nodes[el.id];
    if (!n) return [];
    return [
      ...n.notes.map((x) => this.cache.get({ type: 'note', nodeId: n.id, noteId: x.id }) as El),
      ...n.parked.map((x) => this.cache.get({ type: 'parked', nodeId: n.id, parkedId: x.id }) as El),
      ...childrenOf(t, n.id).map((c) => this.nodeEl(c.id)),
    ];
  }

  getParent(el: El): El | undefined {
    const t = this.getTrail();
    if (!t) return undefined;
    switch (el.type) {
      case 'node': {
        const p = t.nodes[el.id]?.parentId;
        return p ? this.nodeEl(p) : undefined;
      }
      case 'note':
      case 'parked':
        return this.nodeEl(el.nodeId);
      case 'parkedRef':
        return this.cache.get({ type: 'parkedGroup' });
      default:
        return undefined;
    }
  }

  getTreeItem(el: El): vscode.TreeItem {
    const t = this.getTrail()!;
    switch (el.type) {
      case 'node': {
        const n = t.nodes[el.id];
        const isCurrent = t.currentId === n.id;
        const hasKids = n.notes.length + n.parked.length + (t.children[n.id]?.length ?? 0) > 0;
        const item = new vscode.TreeItem(
          isCurrent ? { label: nodeLabel(n), highlights: [[0, nodeLabel(n).length]] } : nodeLabel(n),
          hasKids ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
        const bits = [`${n.anchor.path.split('/').pop()}:${n.anchor.line + 1}`];
        if (n.flagged) bits.push('⚑');
        if (isFork(t, n)) bits.push('⑂');
        if (n.stale) bits.push('stale');
        if (isCurrent) bits.unshift('◀ here');
        item.description = bits.join('  ');
        item.iconPath = n.stale
          ? new vscode.ThemeIcon('warning', new vscode.ThemeColor('list.warningForeground'))
          : isCurrent
            ? new vscode.ThemeIcon('debug-stackframe', new vscode.ThemeColor('charts.yellow'))
            : n.flagged
              ? new vscode.ThemeIcon('bookmark', new vscode.ThemeColor('charts.orange'))
              : new vscode.ThemeIcon(ICON[n.kind]);
        const tip = new vscode.MarkdownString();
        tip.appendMarkdown(`**${nodeLabel(n)}**  \n${n.anchor.path}:${n.anchor.line + 1}\n\n`);
        tip.appendCodeblock(n.anchor.lineText.trim(), n.anchor.path.endsWith('.java') ? 'java' : 'typescript');
        if (n.stale) tip.appendMarkdown('\n\n$(warning) Could not find this spot again after edits.');
        tip.supportThemeIcons = true;
        item.tooltip = tip;
        item.contextValue = `node${n.flagged ? '.flagged' : ''}`;
        item.command = { command: 'codeTrail.openNode', title: 'Go to spot', arguments: [n.id] };
        item.id = `node:${n.id}`;
        return item;
      }
      case 'note': {
        const note = t.nodes[el.nodeId]?.notes.find((x) => x.id === el.noteId);
        const item = new vscode.TreeItem(note?.text ?? '');
        item.iconPath = new vscode.ThemeIcon('note');
        item.tooltip = note?.text;
        item.contextValue = 'note';
        item.id = `note:${el.noteId}`;
        return item;
      }
      case 'parked':
      case 'parkedRef': {
        const n = t.nodes[el.nodeId];
        const p = n?.parked.find((x) => x.id === el.parkedId);
        const item = new vscode.TreeItem(p?.text ?? '');
        item.iconPath = new vscode.ThemeIcon(p?.done ? 'pass' : 'question');
        if (el.type === 'parkedRef' && n) item.description = nodeLabel(n);
        item.contextValue = p?.done ? 'parked.done' : 'parked';
        item.command = { command: 'codeTrail.openNode', title: 'Go to spot', arguments: [el.nodeId] };
        item.id = `${el.type}:${el.parkedId}`;
        return item;
      }
      case 'parkedGroup': {
        const item = new vscode.TreeItem(`Parked questions (${openParked(t).length})`, vscode.TreeItemCollapsibleState.Expanded);
        item.iconPath = new vscode.ThemeIcon('inbox');
        item.id = 'parkedGroup';
        return item;
      }
    }
  }
}

export class SavedTrailsProvider implements vscode.TreeDataProvider<string> {
  private readonly changed = new vscode.EventEmitter<undefined>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly store: TrailStore) {}

  refresh(): void {
    this.changed.fire(undefined);
  }

  getChildren(id?: string): string[] {
    return id ? [] : this.store.all().map((t) => t.id);
  }

  getTreeItem(id: string): vscode.TreeItem {
    const t = this.store.get(id)!;
    const item = new vscode.TreeItem(t.question || '(no question)');
    const active = this.store.activeId === id;
    const n = Object.keys(t.nodes).length;
    item.description = `${active ? 'active · ' : t.endedAt ? 'ended · ' : ''}${n} spot${n === 1 ? '' : 's'} · ${new Date(t.updatedAt).toLocaleDateString()}`;
    item.iconPath = new vscode.ThemeIcon(active ? 'compass-active' : t.endedAt ? 'pass' : 'compass');
    item.tooltip = new vscode.MarkdownString(`**${t.question}**${t.finding ? `\n\n${t.finding}` : ''}`);
    item.contextValue = 'savedTrail';
    item.command = { command: 'codeTrail.open', title: 'Open trail', arguments: [id] };
    return item;
  }
}
