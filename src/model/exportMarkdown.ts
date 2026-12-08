import { childrenOf, nodeLabel, openParked } from './trail';
import { Anchor, Trail, TrailNode } from './types';

/** `linkFor` turns an anchor into a link target, e.g. a path relative to the exported file plus "#L42". */
export function trailToMarkdown(trail: Trail, linkFor: (a: Anchor) => string): string {
  const out: string[] = [];
  const date = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
  const esc = (s: string) => s.replace(/([\\[\]])/g, '\\$1');
  const code = (s: string) => {
    const t = s.trim();
    const fence = t.includes('`') ? '``' : '`';
    return `${fence}${fence.length > 1 ? ' ' : ''}${t}${fence.length > 1 ? ' ' : ''}${fence}`;
  };

  out.push(`# ${trail.question}`, '');
  out.push(`Started ${date(trail.createdAt)}${trail.endedAt ? ` · ended ${date(trail.endedAt)}` : ' · still open'}`, '');
  out.push('## What I found', '', trail.finding?.trim() || '_Not written yet._', '');

  out.push('## Trail', '');
  const visit = (n: TrailNode, depth: number) => {
    const pad = '  '.repeat(depth);
    const marks = [n.flagged ? '🚩' : '', n.stale ? '(stale)' : ''].filter(Boolean).join(' ');
    const where = `${n.anchor.path}:${n.anchor.line + 1}`;
    out.push(`${pad}- [${esc(nodeLabel(n))}](${linkFor(n.anchor)}) — ${esc(where)}${marks ? ' ' + marks : ''}`);
    if (n.anchor.lineText.trim()) out.push(`${pad}  ${code(n.anchor.lineText)}`);
    for (const note of n.notes) out.push(`${pad}  - 📝 ${note.text.replace(/\n/g, ' ')}`);
    for (const p of n.parked) out.push(`${pad}  - ${p.done ? '☑' : '❓'} ${p.text.replace(/\n/g, ' ')}`);
    childrenOf(trail, n.id).forEach((c) => visit(c, depth + 1));
  };
  if (trail.rootId) visit(trail.nodes[trail.rootId], 0);
  else out.push('_No spots recorded._');
  out.push('');

  const open = openParked(trail);
  if (open.length) {
    out.push('## Still parked', '');
    for (const { node, parked } of open) out.push(`- ${parked.text} — at [${esc(nodeLabel(node))}](${linkFor(node.anchor)})`);
    out.push('');
  }
  return out.join('\n');
}
