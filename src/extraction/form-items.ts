/**
 * Copyright 2026 Google LLC
 *
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * Named 1C form items from Configurator `Form.xml` and EDT `Form.form`.
 *
 * Handlers already occupy `Form.Name::Handler`. Items use `Form.Name::Item.X`
 * so a button `Склонения` does not collide with the command handler of the
 * same name. Kind is `field`; `signature` carries the item type (`Button`,
 * `InputField`, `UsualGroup`, …).
 */

export interface FormItemEventHit {
  event: string;
  handler: string;
}

export interface FormItemHit {
  name: string;
  itemType: string;
  line: number;
  /** `Form.Command.X` when the item invokes a form command. */
  commandName?: string;
  events?: FormItemEventHit[];
}

export interface FormCommandHit {
  name: string;
  action: string;
  line: number;
}

export function formItemQualifiedName(formQualifiedName: string, itemName: string): string {
  return `${formQualifiedName}::Item.${itemName}`;
}

/** `Form.Command.Склонения` → `Склонения`. Standard and item commands return null. */
export function formCommandTarget(commandRef: string): string | null {
  const m = /^Form\.Command\.(.+)$/i.exec(commandRef.trim());
  const name = m?.[1]?.trim();
  return name || null;
}

export function commandHandlerName(
  commandRef: string | undefined,
  actions: Map<string, string>
): string | null {
  if (!commandRef) return null;
  const command = formCommandTarget(commandRef);
  if (!command) return null;
  return actions.get(command) ?? command;
}

/** Configurator logform tags that a developer looks up by name. */
const CONFIGURATOR_ITEM_TAGS = new Set([
  'Button',
  'InputField',
  'CheckBoxField',
  'LabelField',
  'RadioButtonField',
  'Table',
  'UsualGroup',
  'Pages',
  'Page',
  'ButtonGroup',
  'CommandBar',
  'Popup',
  'ColumnGroup',
  'LabelDecoration',
  'PictureDecoration',
  'PictureField',
  'CalendarField',
  'ProgressBarField',
  'TrackBarField',
  'ChartField',
  'GanttChartField',
  'DendrogramField',
  'GraphicalSchemaField',
  'HTMLDocumentField',
  'TextDocumentField',
  'FormattedDocumentField',
  'SpreadsheetDocumentField',
  'SpreadSheetDocumentField',
  'PlannerField',
  'PeriodField',
  'PDFDocumentField',
]);

const EDT_ITEM_XSI_TYPES = new Set(['FormGroup', 'FormField', 'Button', 'Table', 'Decoration']);

const EDT_EXTINFO_TYPES: Record<string, string> = {
  UsualGroupExtInfo: 'UsualGroup',
  PageGroupExtInfo: 'Page',
  PagesGroupExtInfo: 'Pages',
  ButtonGroupExtInfo: 'ButtonGroup',
  ColumnGroupExtInfo: 'ColumnGroup',
  PopupGroupExtInfo: 'Popup',
  CommandBarExtInfo: 'CommandBar',
  InputFieldExtInfo: 'InputField',
  CheckBoxFieldExtInfo: 'CheckBoxField',
  LabelFieldExtInfo: 'LabelField',
  RadioButtonsFieldExtInfo: 'RadioButtonField',
  PictureFieldExtInfo: 'PictureField',
  CalendarFieldExtInfo: 'CalendarField',
  ProgressBarFieldExtInfo: 'ProgressBarField',
  TrackBarFieldExtInfo: 'TrackBarField',
  LabelDecorationExtInfo: 'LabelDecoration',
  PictureDecorationExtInfo: 'PictureDecoration',
};

interface OpenConfiguratorItem {
  tag: string;
  depth: number;
  line: number;
  name: string;
  commandName?: string;
  events: FormItemEventHit[];
}

export function collectConfiguratorFormItems(source: string): FormItemHit[] {
  const hits: FormItemHit[] = [];
  const seen = new Set<string>();
  const stack: OpenConfiguratorItem[] = [];
  const tagRe = /<!--[\s\S]*?-->|<\/?([A-Za-z][A-Za-z0-9]*)\b([^>]*?)(\/)?>/g;
  let depth = 0;
  let m: RegExpExecArray | null;

  while ((m = tagRe.exec(source)) !== null) {
    if (m[0].startsWith('<!--')) continue;
    const tag = m[1]!;
    const attrs = m[2] ?? '';
    const selfClosing = Boolean(m[3]) || m[0].endsWith('/>');
    const closing = m[0].startsWith('</');

    if (closing) {
      const current = stack[stack.length - 1];
      if (current && tag === current.tag && current.depth === depth) {
        stack.pop();
        emitConfiguratorItem(hits, seen, current);
      }
      depth = Math.max(0, depth - 1);
      continue;
    }

    depth += 1;
    const current = stack[stack.length - 1];

    if (CONFIGURATOR_ITEM_TAGS.has(tag)) {
      const name = /\bname="([^"]+)"/.exec(attrs)?.[1]?.trim();
      if (name) {
        stack.push({
          tag,
          depth,
          line: lineAt(source, m.index),
          name,
          events: [],
        });
      }
    } else if (current && tag === 'Event') {
      // Item events sit under `<Events>`, one level below the item tag.
      const event = /\bname="([^"]+)"/.exec(attrs)?.[1]?.trim();
      const handler = textAfter(source, m.index + m[0].length);
      if (event && handler) current.events.push({ event, handler });
    } else if (current && depth === current.depth + 1) {
      if (tag === 'CommandName' && !current.commandName) {
        current.commandName = textAfter(source, m.index + m[0].length);
      }
    }

    if (selfClosing) {
      const opened = stack[stack.length - 1];
      if (opened && tag === opened.tag && opened.depth === depth) {
        stack.pop();
        emitConfiguratorItem(hits, seen, opened);
      }
      depth = Math.max(0, depth - 1);
    }
  }

  return hits;
}

function emitConfiguratorItem(
  hits: FormItemHit[],
  seen: Set<string>,
  item: OpenConfiguratorItem
): void {
  const name = item.name.trim();
  if (!name || seen.has(name)) return;
  seen.add(name);
  hits.push({
    name,
    itemType: item.tag,
    line: item.line,
    commandName: item.commandName?.trim() || undefined,
    events: item.events.length ? item.events : undefined,
  });
}

export function collectConfiguratorFormCommands(source: string): FormCommandHit[] {
  const hits: FormCommandHit[] = [];
  const re = /<Command\b([^>]*)>([\s\S]*?)<\/Command>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    const name = /\bname="([^"]+)"/.exec(m[1] ?? '')?.[1]?.trim();
    const action = /<Action>([^<]+)<\/Action>/.exec(m[2] ?? '')?.[1]?.trim();
    if (!name || !action) continue;
    hits.push({ name, action, line: lineAt(source, m.index) });
  }
  return hits;
}

export function formCommandActions(commands: FormCommandHit[]): Map<string, string> {
  const actions = new Map<string, string>();
  for (const command of commands) {
    if (!actions.has(command.name)) actions.set(command.name, command.action);
  }
  return actions;
}

export function formItemHandlerLinks(
  items: FormItemHit[],
  actions: Map<string, string>
): Array<{ itemName: string; handlerName: string; line: number }> {
  const links: Array<{ itemName: string; handlerName: string; line: number }> = [];
  const seen = new Set<string>();
  for (const item of items) {
    const handler = commandHandlerName(item.commandName, actions);
    if (handler) {
      const key = `${item.name}\0${handler}`;
      if (!seen.has(key)) {
        seen.add(key);
        links.push({ itemName: item.name, handlerName: handler, line: item.line });
      }
    }
    for (const event of item.events ?? []) {
      const key = `${item.name}\0${event.handler}`;
      if (!seen.has(key)) {
        seen.add(key);
        links.push({ itemName: item.name, handlerName: event.handler, line: item.line });
      }
    }
  }
  return links;
}

interface OpenEdtItem {
  xsiType: string;
  depth: number;
  line: number;
  name: string | null;
  typeName: string | null;
  extInfo: string | null;
  commandName: string | null;
  events: FormItemEventHit[];
  inHandlers: boolean;
  pendingEvent: string | null;
}

export function collectEdtFormItems(source: string): FormItemHit[] {
  const hits: FormItemHit[] = [];
  const seen = new Set<string>();
  const stack: OpenEdtItem[] = [];
  const tagRe = /<!--[\s\S]*?-->|<\/?([A-Za-z_][\w:.-]*)\b([^>]*?)(\/)?>/g;
  let depth = 0;
  let m: RegExpExecArray | null;

  while ((m = tagRe.exec(source)) !== null) {
    if (m[0].startsWith('<!--')) continue;
    const tag = m[1]!;
    const attrs = m[2] ?? '';
    const selfClosing = Boolean(m[3]) || m[0].endsWith('/>');
    const closing = m[0].startsWith('</');

    if (closing) {
      const current = stack[stack.length - 1];
      if (current && tag === 'items' && current.depth === depth) {
        stack.pop();
        emitEdtItem(hits, seen, current);
      } else if (current && tag === 'handlers' && current.inHandlers && depth === current.depth + 1) {
        current.inHandlers = false;
        current.pendingEvent = null;
      }
      depth = Math.max(0, depth - 1);
      continue;
    }

    depth += 1;
    const current = stack[stack.length - 1];

    if (tag === 'items') {
      const xsiType = /(?:^|\s)xsi:type="form:([^"]+)"/.exec(attrs)?.[1];
      if (xsiType && EDT_ITEM_XSI_TYPES.has(xsiType)) {
        stack.push({
          xsiType,
          depth,
          line: lineAt(source, m.index),
          name: null,
          typeName: null,
          extInfo: null,
          commandName: null,
          events: [],
          inHandlers: false,
          pendingEvent: null,
        });
      }
    } else if (current && depth === current.depth + 1) {
      if (tag === 'name' && !current.name) {
        current.name = textAfter(source, m.index + m[0].length);
      } else if (tag === 'type' && !current.typeName) {
        current.typeName = textAfter(source, m.index + m[0].length);
      } else if (tag === 'extInfo') {
        current.extInfo = /(?:^|\s)xsi:type="form:([^"]+)"/.exec(attrs)?.[1] ?? current.extInfo;
      } else if (tag === 'commandName' && !current.commandName) {
        current.commandName = textAfter(source, m.index + m[0].length);
      } else if (tag === 'handlers') {
        current.inHandlers = true;
        current.pendingEvent = null;
      }
    } else if (current?.inHandlers && depth === current.depth + 2) {
      if (tag === 'event') {
        current.pendingEvent = textAfter(source, m.index + m[0].length);
      } else if (tag === 'name' && current.pendingEvent) {
        const handler = textAfter(source, m.index + m[0].length);
        if (handler) current.events.push({ event: current.pendingEvent, handler });
        current.pendingEvent = null;
      }
    }

    if (selfClosing) {
      const opened = stack[stack.length - 1];
      if (opened && tag === 'items' && opened.depth === depth) {
        stack.pop();
        emitEdtItem(hits, seen, opened);
      }
      depth = Math.max(0, depth - 1);
    }
  }

  return hits;
}

function emitEdtItem(hits: FormItemHit[], seen: Set<string>, item: OpenEdtItem): void {
  const name = item.name?.trim();
  if (!name || seen.has(name)) return;
  seen.add(name);
  hits.push({
    name,
    itemType: edtItemType(item),
    line: item.line,
    commandName: item.commandName?.trim() || undefined,
    events: item.events.length ? item.events : undefined,
  });
}

export function collectEdtFormCommands(source: string): FormCommandHit[] {
  const hits: FormCommandHit[] = [];
  const re = /<formCommands>([\s\S]*?)<\/formCommands>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    const body = m[1] ?? '';
    const name = /<name>([^<]+)<\/name>/.exec(body)?.[1]?.trim();
    const action = /<handler>\s*<name>([^<]+)<\/name>\s*<\/handler>/.exec(body)?.[1]?.trim();
    if (!name || !action) continue;
    hits.push({ name, action, line: lineAt(source, m.index) });
  }
  return hits;
}

function edtItemType(item: OpenEdtItem): string {
  if (item.xsiType === 'Button') return 'Button';
  if (item.xsiType === 'Table') return 'Table';
  if (item.xsiType === 'Decoration') {
    if (item.typeName === 'Picture' || item.extInfo === 'PictureDecorationExtInfo') {
      return 'PictureDecoration';
    }
    return 'LabelDecoration';
  }
  if (item.typeName) return item.typeName;
  if (item.extInfo && EDT_EXTINFO_TYPES[item.extInfo]) return EDT_EXTINFO_TYPES[item.extInfo]!;
  return item.xsiType;
}

function textAfter(source: string, from: number): string {
  const close = source.indexOf('<', from);
  if (close < 0) return source.slice(from).trim();
  return source.slice(from, close).trim();
}

function lineAt(source: string, index: number): number {
  return source.slice(0, index).split('\n').length;
}
