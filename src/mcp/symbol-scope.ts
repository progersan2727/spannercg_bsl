/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Scope filters and exact-miss answers for symbol lookup.
 *
 * Agents asking "does this catalog have attribute X?" need a scoped zero,
 * not a fuzzy survey of similarly spelled BSL names. `kind` / `file` (and
 * `kind:` / `path:` in the query) narrow exact matches; a miss reports 0.
 */

import { NODE_KINDS, type Node, type NodeKind } from '../types';

export interface SymbolScope {
  /** Remaining query text after kind:/path:/file: tokens are stripped. */
  text: string;
  kinds: NodeKind[];
  file?: string;
}

const KIND_ALIASES: Record<string, NodeKind> = {
  attribute: 'field',
  attributes: 'field',
  реквизит: 'field',
  реквизиты: 'field',
  field: 'field',
  property: 'property',
  tabular: 'struct',
  tabularsection: 'struct',
  'табличнаячасть': 'struct',
  function: 'function',
  процедура: 'function',
  функция: 'function',
  method: 'method',
  class: 'class',
  catalog: 'class',
  справочник: 'class',
};

const NODE_KIND_SET: ReadonlySet<string> = new Set(NODE_KINDS);

export function parseKindFilter(raw: unknown): NodeKind[] {
  if (typeof raw !== 'string') return [];
  const out: NodeKind[] = [];
  for (const part of raw.split(/[,\s]+/)) {
    const key = part.trim().toLowerCase();
    if (!key) continue;
    const mapped = KIND_ALIASES[key] ?? (NODE_KIND_SET.has(key) ? (key as NodeKind) : undefined);
    if (mapped && !out.includes(mapped)) out.push(mapped);
  }
  return out;
}

function unquote(value: string): string {
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    return value.slice(1, -1);
  }
  return value;
}

/**
 * Pull `kind:` / `path:` / `file:` tokens out of an explore query and merge
 * them with explicit tool arguments. Explicit args win over query tokens.
 */
export function parseExploreScope(query: string, args: Record<string, unknown> = {}): SymbolScope {
  const kinds: NodeKind[] = [];
  let file: string | undefined;
  const kept: string[] = [];

  for (const token of query.trim().split(/\s+/).filter(Boolean)) {
    const m = /^(kind|path|file):(.+)$/i.exec(token);
    if (!m) {
      kept.push(token);
      continue;
    }
    const field = m[1]!.toLowerCase();
    const value = unquote(m[2]!.trim());
    if (field === 'kind') {
      for (const kind of parseKindFilter(value)) {
        if (!kinds.includes(kind)) kinds.push(kind);
      }
    } else if (!file) {
      file = value;
    }
  }

  const argKinds = parseKindFilter(args.kind);
  const argFile = typeof args.file === 'string' && args.file.trim() ? args.file.trim() : undefined;

  return {
    text: kept.join(' ').trim(),
    kinds: argKinds.length > 0 ? argKinds : kinds,
    file: argFile ?? file,
  };
}

export function nodeMatchesFile(filePath: string, fileHint: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();
  const fp = norm(filePath);
  const fh = norm(fileHint);
  return fp === fh || fp.endsWith('/' + fh) || fp.endsWith(fh) || fp.includes(fh);
}

export function applySymbolScope(
  nodes: Node[],
  scope: { kinds?: NodeKind[]; file?: string },
): Node[] {
  return nodes.filter((node) => {
    if (scope.kinds && scope.kinds.length > 0 && !scope.kinds.includes(node.kind)) return false;
    if (scope.file && !nodeMatchesFile(node.filePath, scope.file)) return false;
    return true;
  });
}

export function describeScope(scope: { kinds?: NodeKind[]; file?: string }): string {
  const parts: string[] = [];
  if (scope.kinds && scope.kinds.length > 0) parts.push(`kind=${scope.kinds.join('|')}`);
  if (scope.file) parts.push(`file=${scope.file}`);
  return parts.join(', ');
}

export function formatExactMiss(opts: {
  symbol: string;
  scope?: { kinds?: NodeKind[]; file?: string };
  unscoped?: Node[];
  similar?: Array<{ name: string; kind: string; filePath: string; startLine: number }>;
  tool: 'explore' | 'node';
}): string {
  const scopeText = opts.scope ? describeScope(opts.scope) : '';
  const lines: string[] = [];
  if (scopeText) {
    lines.push(`Exact matches for "${opts.symbol}" with ${scopeText}: 0`);
  } else {
    lines.push(`Exact matches for "${opts.symbol}": 0`);
  }
  lines.push('No indexed definition has this exact name in the requested scope.');

  const others = (opts.unscoped ?? []).filter((n) => n.kind !== 'file' && n.kind !== 'import' && n.kind !== 'export');
  if (others.length > 0) {
    lines.push('', 'Same name outside this scope (not a match for the scoped query):');
    for (const node of others.slice(0, 12)) {
      lines.push(`- \`${node.name}\` (${node.kind}) — ${node.filePath}:${node.startLine}`);
    }
  }

  const similar = (opts.similar ?? []).filter((s) => s.name !== opts.symbol);
  if (similar.length > 0) {
    lines.push('', 'Similar names (not exact matches):');
    for (const hit of similar.slice(0, 5)) {
      lines.push(`- \`${hit.name}\` (${hit.kind}) — ${hit.filePath}:${hit.startLine}`);
    }
  }

  if (opts.tool === 'explore') {
    lines.push('', '> To search usages and neighboring code, call spannercg_explore again with `mode: "full"`.');
  }
  return lines.join('\n');
}
