/** Plain data shapes. Nothing in src/model imports vscode, so it can be unit tested in Node. */

export interface Pos {
  line: number;
  character: number;
}

export interface Range {
  start: Pos;
  end: Pos;
}

/** Everything needed to find a spot in the code again after the file has been edited. */
export interface Anchor {
  /** vscode.Uri.toString() of the file. In a WSL window this is the Linux-side URI. */
  uri: string;
  /** Workspace-relative path, for display, search and export links. */
  path: string;
  /** Names of the enclosing symbols, outermost first, e.g. ["OrderService", "place"]. */
  symbolPath: string[];
  line: number;
  character: number;
  /** The text of `line` when the anchor was taken. */
  lineText: string;
  /** Line distance from the start of the innermost enclosing symbol, if any. */
  lineInSymbol?: number;
}

export type NodeKind = 'start' | 'definition' | 'reference' | 'implementation' | 'manual' | 'walked';

export interface Note {
  id: string;
  text: string;
  createdAt: number;
}

export interface Parked {
  id: string;
  text: string;
  createdAt: number;
  done: boolean;
}

export interface TrailNode {
  id: string;
  parentId?: string;
  kind: NodeKind;
  anchor: Anchor;
  notes: Note[];
  parked: Parked[];
  flagged: boolean;
  /** True when the jump into this node's children was picked from several results: a fork in the code. */
  choicePoint: boolean;
  /** Set when the spot could not be found again after edits. */
  stale: boolean;
  createdAt: number;
  visitedAt: number;
}

export interface Trail {
  version: 1;
  id: string;
  question: string;
  createdAt: number;
  updatedAt: number;
  endedAt?: number;
  finding?: string;
  rootId?: string;
  currentId?: string;
  nodes: Record<string, TrailNode>;
  /** Child order is creation order; kept explicitly so JSON round-trips are stable. */
  children: Record<string, string[]>;
}

export interface SymbolLike {
  name: string;
  kind: SymbolKindName;
  range: Range;
  selectionRange?: Range;
  children?: SymbolLike[];
}

/** Subset of vscode.SymbolKind, by name, so the model stays vscode-free. */
export type SymbolKindName =
  | 'File' | 'Module' | 'Namespace' | 'Package' | 'Class' | 'Method' | 'Property' | 'Field'
  | 'Constructor' | 'Enum' | 'Interface' | 'Function' | 'Variable' | 'Constant' | 'String'
  | 'Number' | 'Boolean' | 'Array' | 'Object' | 'Key' | 'Null' | 'EnumMember' | 'Struct'
  | 'Event' | 'Operator' | 'TypeParameter';
