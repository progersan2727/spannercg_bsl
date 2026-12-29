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

export function foldIdent(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** `СокращенноеНаименование` → `Сокращенное Наименование`. */
export function spacePascalCase(value: string): string {
  return value
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .trim();
}

export function extractSynonym(docstring: string | undefined): string | undefined {
  if (!docstring) return undefined;
  const m = /^Синоним:\s*(.+)$/m.exec(docstring.trim());
  return m?.[1]?.trim() || undefined;
}

export function synonymMatchesQuery(synonym: string, query: string): boolean {
  const foldedSynonym = foldIdent(synonym);
  if (!foldedSynonym) return false;
  return foldedSynonym === foldIdent(query) || foldedSynonym === foldIdent(spacePascalCase(query));
}

export function countByKind(nodes: Node[]): Array<{ kind: string; count: number }> {
  const counts = new Map<string, number>();
  for (const node of nodes) {
    counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([kind, count]) => ({ kind, count }));
}

/**
 * Census that lets an agent stop after one exact-name answer:
 * every kind that matched, plus an explicit attribute/field zero when
 * the name exists only as a function or other non-attribute symbol.
 */
export function formatExactCensus(
  symbol: string,
  nodes: Node[],
  scope?: { kinds?: NodeKind[]; file?: string },
): string {
  const scopeText = scope ? describeScope(scope) : '';
  const header = scopeText
    ? `Exact matches for "${symbol}" with ${scopeText}: ${nodes.length}`
    : `Exact matches for "${symbol}": ${nodes.length}`;
  const lines = [header, 'By kind:'];
  const counts = countByKind(nodes);
  const fieldCount = nodes.filter((n) => n.kind === 'field').length;
  const askedAttributes = !scope?.kinds?.length || scope.kinds.includes('field');
  if (askedAttributes && !counts.some((c) => c.kind === 'field')) {
    lines.push(`- field (attributes): 0`);
  }
  for (const { kind, count } of counts) {
    const label = kind === 'field' ? 'field (attributes)' : kind;
    lines.push(`- ${label}: ${count}`);
  }
  if (counts.length === 0 && !(askedAttributes && fieldCount === 0)) {
    lines.push('- none: 0');
  }
  return lines.join('\n');
}

export function formatSynonymMatches(nodes: Node[]): string {
  if (nodes.length === 0) return '';
  const lines = ['Synonym matches (not the same name):'];
  for (const node of nodes.slice(0, 8)) {
    const synonym = extractSynonym(node.docstring);
    const syn = synonym ? ` — Синоним: ${synonym}` : '';
    lines.push(`- \`${node.name}\` (${node.kind}) — ${node.filePath}:${node.startLine}${syn}`);
  }
  return lines.join('\n');
}

export function formatExactMiss(opts: {
  symbol: string;
  scope?: { kinds?: NodeKind[]; file?: string };
  unscoped?: Node[];
  similar?: Array<{ name: string; kind: string; filePath: string; startLine: number }>;
  synonyms?: Node[];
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

  const synonymBlock = formatSynonymMatches(opts.synonyms ?? []);
  if (synonymBlock) {
    lines.push('', synonymBlock);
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
