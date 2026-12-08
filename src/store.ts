import * as vscode from 'vscode';
import { normalizeTrail } from './model/trail';
import { Trail } from './model/types';

interface State {
  activeTrailId?: string;
}

/**
 * Trails as JSON files under the extension's workspace storage (never in the repo):
 *   <storage>/trails/<id>.json
 *   <storage>/state.json        which trail is active
 * Writes are queued and done write-then-rename, so a crash leaves the previous version intact.
 */
export class TrailStore {
  private trails = new Map<string, Trail>();
  private state: State = {};
  private queue: Promise<unknown> = Promise.resolve();
  private readonly trailsDir: vscode.Uri;

  constructor(private readonly root: vscode.Uri) {
    this.trailsDir = vscode.Uri.joinPath(root, 'trails');
  }

  async load(): Promise<void> {
    await vscode.workspace.fs.createDirectory(this.trailsDir);
    this.trails.clear();
    for (const [name, type] of await vscode.workspace.fs.readDirectory(this.trailsDir)) {
      if (type !== vscode.FileType.File || !name.endsWith('.json')) continue;
      const t = normalizeTrail(await this.readJson(vscode.Uri.joinPath(this.trailsDir, name)));
      if (t) this.trails.set(t.id, t);
    }
    this.state = ((await this.readJson(vscode.Uri.joinPath(this.root, 'state.json'))) as State) ?? {};
    if (this.state.activeTrailId && !this.trails.has(this.state.activeTrailId)) this.state.activeTrailId = undefined;
  }

  all(): Trail[] {
    return [...this.trails.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(id: string): Trail | undefined {
    return this.trails.get(id);
  }

  get activeId(): string | undefined {
    return this.state.activeTrailId;
  }

  setActive(id: string | undefined): Promise<void> {
    this.state.activeTrailId = id;
    return this.write(vscode.Uri.joinPath(this.root, 'state.json'), this.state);
  }

  save(trail: Trail): Promise<void> {
    this.trails.set(trail.id, trail);
    return this.write(vscode.Uri.joinPath(this.trailsDir, `${trail.id}.json`), trail);
  }

  async remove(id: string): Promise<void> {
    this.trails.delete(id);
    if (this.state.activeTrailId === id) await this.setActive(undefined);
    await this.enqueue(() => vscode.workspace.fs.delete(vscode.Uri.joinPath(this.trailsDir, `${id}.json`), { useTrash: false }).then(undefined, () => undefined));
  }

  /** Resolves once every queued write has hit the disk. */
  flush(): Promise<unknown> {
    return this.queue;
  }

  private write(uri: vscode.Uri, data: unknown): Promise<void> {
    // Snapshot now, so later mutations don't change what this write stores.
    const bytes = Buffer.from(JSON.stringify(data, null, 1), 'utf8');
    return this.enqueue(async () => {
      const tmp = uri.with({ path: uri.path + '.tmp' });
      await vscode.workspace.fs.writeFile(tmp, bytes);
      await vscode.workspace.fs.rename(tmp, uri, { overwrite: true });
    });
  }

  private enqueue<T>(op: () => Thenable<T>): Promise<T> {
    const next = this.queue.then(op, op);
    this.queue = next.catch((e) => console.error('[code-trail] write failed', e));
    return next;
  }

  private async readJson(uri: vscode.Uri): Promise<unknown> {
    try {
      return JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8'));
    } catch {
      return undefined;
    }
  }
}
