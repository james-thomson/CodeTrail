import { nodeLabel, walk } from './trail';
import { Trail } from './types';

export type Field = 'question' | 'finding' | 'note' | 'parked' | 'file' | 'symbol';

export interface Hit {
  field: Field;
  text: string;
  nodeId?: string;
}

export interface SearchResult {
  trail: Trail;
  hits: Hit[];
  score: number;
}

const WEIGHT: Record<Field, number> = { question: 8, finding: 6, note: 4, parked: 3, symbol: 2, file: 1 };

function haystack(trail: Trail): Hit[] {
  const out: Hit[] = [{ field: 'question', text: trail.question }];
  if (trail.finding) out.push({ field: 'finding', text: trail.finding });
  walk(trail, (n) => {
    out.push({ field: 'file', text: n.anchor.path, nodeId: n.id });
    out.push({ field: 'symbol', text: nodeLabel(n), nodeId: n.id });
    n.notes.forEach((x) => out.push({ field: 'note', text: x.text, nodeId: n.id }));
    n.parked.forEach((x) => out.push({ field: 'parked', text: x.text, nodeId: n.id }));
  });
  return out;
}

/**
 * Every whitespace-separated term must appear somewhere in the trail (question, finding, notes,
 * parked questions, file paths or symbol names). Case-insensitive. Empty query lists all trails,
 * most recently updated first.
 */
export function searchTrails(trails: Trail[], query: string): SearchResult[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const results: SearchResult[] = [];
  for (const trail of trails) {
    if (terms.length === 0) {
      results.push({ trail, hits: [], score: 0 });
      continue;
    }
    const all = haystack(trail);
    const hits = all.filter((h) => terms.some((t) => h.text.toLowerCase().includes(t)));
    const covered = terms.every((t) => hits.some((h) => h.text.toLowerCase().includes(t)));
    if (!covered) continue;
    const seen = new Set<string>();
    const unique = hits.filter((h) => {
      const k = `${h.field}:${h.text}`;
      return seen.has(k) ? false : (seen.add(k), true);
    });
    results.push({ trail, hits: unique, score: unique.reduce((s, h) => s + WEIGHT[h.field], 0) });
  }
  return results.sort((a, b) => b.score - a.score || b.trail.updatedAt - a.trail.updatedAt);
}
