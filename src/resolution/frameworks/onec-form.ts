/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * 1C form → module handler resolver.
 *
 * Form.xml / Form.form emit a function node `Catalog.X.Form.Y::Handler` for
 * each command `<Action>` / event, with the same qualified name as the
 * procedure in the sibling Module.bsl. The generic qualified-name matcher
 * prefers the form file itself, so the handler never reached the BSL
 * procedure. This resolver binds a form-language handler reference to the
 * BSL function of the same qualified name, preferring the sibling module.
 */

import type { Node } from '../../types';
import type { FrameworkResolver, ResolutionContext, ResolvedRef, UnresolvedRef } from '../types';

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

function siblingModuleCandidates(formPath: string): string[] {
  const p = normalizePath(formPath);
  if (/\/Form\.form$/i.test(p) || /^Form\.form$/i.test(p)) {
    return [p.replace(/Form\.form$/i, 'Module.bsl')];
  }
  if (/\/Form\.xml$/i.test(p) || /^Form\.xml$/i.test(p)) {
    return [p.replace(/Form\.xml$/i, 'Form/Module.bsl')];
  }
  return [];
}

function pickBslHandler(ref: UnresolvedRef, candidates: Node[]): Node | null {
  const bsl = candidates.filter(
    (n) =>
      n.language === 'bsl' &&
      (n.kind === 'function' || n.kind === 'method') &&
      n.id !== ref.fromNodeId
  );
  if (bsl.length === 0) return null;
  if (bsl.length === 1) return bsl[0]!;
  const siblings = new Set(siblingModuleCandidates(ref.filePath));
  const sibling = bsl.find((n) => siblings.has(normalizePath(n.filePath)));
  return sibling ?? bsl[0]!;
}

export const onecFormResolver: FrameworkResolver = {
  name: 'onec-form',
  languages: ['form'],

  detect(context: ResolutionContext): boolean {
    return context.getAllFiles().some((f) => {
      const p = normalizePath(f);
      return /(^|\/)Form\.form$/i.test(p) || /(^|\/)Form\.xml$/i.test(p);
    });
  },

  resolve(ref: UnresolvedRef, context: ResolutionContext): ResolvedRef | null {
    if (ref.language !== 'form') return null;
    if (!ref.referenceName.includes('::')) return null;
    const target = pickBslHandler(ref, context.getNodesByQualifiedName(ref.referenceName));
    if (!target) return null;
    return {
      original: ref,
      targetNodeId: target.id,
      confidence: 0.95,
      resolvedBy: 'framework',
    };
  },
};
