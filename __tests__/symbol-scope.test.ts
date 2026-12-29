/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

import { describe, expect, it } from 'vitest';
import {
  applySymbolScope,
  formatExactCensus,
  formatExactMiss,
  parseExploreScope,
  parseKindFilter,
  synonymMatchesQuery,
} from '../src/mcp/symbol-scope';
import type { Node } from '../src/types';

function node(partial: Partial<Node> & Pick<Node, 'name' | 'kind' | 'filePath'>): Node {
  return {
    id: partial.id ?? partial.name,
    qualifiedName: partial.qualifiedName ?? partial.name,
    language: 'bsl',
    startLine: partial.startLine ?? 1,
    endLine: partial.endLine ?? 1,
    startColumn: 0,
    endColumn: 0,
    updatedAt: 0,
    ...partial,
  };
}

describe('symbol scope helpers', () => {
  it('maps attribute aliases to field', () => {
    expect(parseKindFilter('attribute')).toEqual(['field']);
    expect(parseKindFilter('реквизит')).toEqual(['field']);
    expect(parseKindFilter('function')).toEqual(['function']);
  });

  it('strips kind:/path: tokens from an explore query', () => {
    const scope = parseExploreScope('kind:attribute path:Catalogs/ПодразделенияОрганизаций.xml СокращенноеНаименование');
    expect(scope.kinds).toEqual(['field']);
    expect(scope.file).toBe('Catalogs/ПодразделенияОрганизаций.xml');
    expect(scope.text).toBe('СокращенноеНаименование');
  });

  it('lets explicit tool args override query tokens', () => {
    const scope = parseExploreScope('kind:function TargetFn', { kind: 'attribute', file: 'Catalogs/X.xml' });
    expect(scope.kinds).toEqual(['field']);
    expect(scope.file).toBe('Catalogs/X.xml');
    expect(scope.text).toBe('TargetFn');
  });

  it('filters by kind and file', () => {
    const nodes = [
      node({ name: 'СокращенноеНаименование', kind: 'function', filePath: 'Module.bsl' }),
      node({ name: 'СокращенноеНаименование', kind: 'field', filePath: 'Catalogs/ПодразделенияОрганизаций.xml' }),
    ];
    expect(applySymbolScope(nodes, { kinds: ['field'] })).toHaveLength(1);
    expect(applySymbolScope(nodes, { file: 'Catalogs/ПодразделенияОрганизаций.xml' })[0]?.kind).toBe('field');
  });

  it('matches a 1C synonym to the compact identifier', () => {
    expect(synonymMatchesQuery('Сокращенное наименование', 'СокращенноеНаименование')).toBe(true);
    expect(synonymMatchesQuery('Это обособленное подразделение', 'СокращенноеНаименование')).toBe(false);
  });

  it('census reports attribute zero when only a function matched', () => {
    const text = formatExactCensus('СокращенноеНаименование', [
      node({ name: 'СокращенноеНаименование', kind: 'function', filePath: 'Module.bsl' }),
    ]);
    expect(text).toContain('Exact matches for "СокращенноеНаименование": 1');
    expect(text).toContain('field (attributes): 0');
    expect(text).toContain('function: 1');
  });

  it('formats a scoped zero with other-kind hits', () => {
    const text = formatExactMiss({
      symbol: 'СокращенноеНаименование',
      scope: { kinds: ['field'], file: 'Catalogs/ПодразделенияОрганизаций.xml' },
      unscoped: [node({ name: 'СокращенноеНаименование', kind: 'function', filePath: 'Module.bsl', startLine: 9114 })],
      tool: 'explore',
    });
    expect(text).toContain('Exact matches for "СокращенноеНаименование" with kind=field, file=Catalogs/ПодразделенияОрганизаций.xml: 0');
    expect(text).toContain('Same name outside this scope');
    expect(text).toContain('Module.bsl:9114');
    expect(text).toContain('mode: "full"');
  });
});
