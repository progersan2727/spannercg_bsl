/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/** Configurator dump: `<Synonym>…<v8:content>Текст</v8:content>`. */
export function configuratorSynonym(body: string): string | undefined {
  const block = /<Synonym\b[^>]*>([\s\S]*?)<\/Synonym>/i.exec(body)?.[1];
  if (!block) return undefined;
  const content = /<v8:content>([^<]*)<\/v8:content>/i.exec(block)?.[1]?.trim();
  return content || undefined;
}

/** EDT `.mdo`: `<synonym><value>Текст</value>` or the same v8:content shape. */
export function edtSynonym(body: string): string | undefined {
  const block = /<synonym\b[^>]*>([\s\S]*?)<\/synonym>/i.exec(body)?.[1];
  if (!block) return undefined;
  const value = /<value>([^<]*)<\/value>/i.exec(block)?.[1]?.trim();
  if (value) return value;
  const content = /<v8:content>([^<]*)<\/v8:content>/i.exec(block)?.[1]?.trim();
  return content || undefined;
}

export function synonymDocstring(synonym: string | undefined): string | undefined {
  return synonym ? `Синоним: ${synonym}` : undefined;
}
