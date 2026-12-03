import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { LAYOUTS, type Layout } from '../deck/schema';
import { listBrands } from '../brand/load';
import { BRANDS_DIR, safeId } from '../paths';
import {
  child,
  descendants,
  NS,
  readPackage,
  readRels,
  readXml,
  REL,
  TemplateError,
  TYPES,
  walk,
  type Element,
  type Unzipped,
} from './ooxml';
import { NEEDS_TEXT, SLIDE_TYPES, type TemplateBox, type TemplateLayout, type TemplateSummary } from './slide-types';

export { NEEDS_TEXT };

/**
 * A brand's PowerPoint template: the client's own .potx or .pptx, kept in
 * brands/<id>/powerpoint/. Voila reads its layouts once, when it is uploaded,
 * and matches each of its slide types to one of them. The person can change
 * the matches; the PowerPoint download fills those layouts.
 */

export const MAX_TEMPLATE = 60_000_000;

export type PlaceholderKind = 'title' | 'text' | 'picture' | 'content' | 'footer' | 'number' | 'other';
export type Placeholder = {
  kind: PlaceholderKind;
  /** The placeholder's type and index exactly as the layout writes them; a slide must repeat them. */
  type: string | null;
  idx: string | null;
  box: TemplateBox | null;
  name: string;
  /** For a footer: the text the template puts in it. */
  text?: string;
};
export type LayoutInfo = { file: string; name: string; type: string; placeholders: Placeholder[] };
export type TemplateInfo = {
  fileName: string;
  ext: 'pptx' | 'potx';
  uploadedAt: string;
  size: { w: number; h: number };
  notes: boolean;
  layouts: LayoutInfo[];
  mapping: Record<Layout, string>;
};

const OFFICE_DOCUMENT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument';

const dirOf = (brandId: string) => path.join(BRANDS_DIR, safeId(brandId), 'powerpoint');
const infoFile = (brandId: string) => path.join(dirOf(brandId), 'template.json');

function requireBrand(brandId: string) {
  if (!listBrands().includes(brandId)) throw new TemplateError('That brand no longer exists.');
}

function writeAtomic(file: string, data: string | Uint8Array) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

/* ---------- Reading a template ---------- */

/** The presentation part: usually ppt/presentation.xml, but the package says where. */
export function mainPart(files: Unzipped): string {
  const rel = readRels(files, '').find((r) => r.type === OFFICE_DOCUMENT && !r.external);
  const part = rel?.part ?? 'ppt/presentation.xml';
  if (!files[part]) throw new TemplateError('This is not a PowerPoint file. Use a .potx or .pptx saved from PowerPoint.');
  return part;
}

export function mainContentType(files: Unzipped, part: string): string {
  const types = readXml(files, '[Content_Types].xml');
  if (!types) return '';
  const o = descendants(types, NS.types, 'Override').find((e) => e.getAttribute('PartName') === `/${part}`);
  return o?.getAttribute('ContentType') ?? '';
}

function kindOf(type: string | null): PlaceholderKind {
  if (type === null || type === 'obj') return 'content';
  if (type === 'title' || type === 'ctrTitle') return 'title';
  if (type === 'body' || type === 'subTitle') return 'text';
  if (type === 'pic') return 'picture';
  if (type === 'ftr') return 'footer';
  if (type === 'sldNum') return 'number';
  return 'other';
}

function boxOf(shape: Element): TemplateBox | null {
  const xfrm = walk(shape, [NS.p, 'spPr'], [NS.a, 'xfrm']) ?? walk(shape, [NS.p, 'xfrm']);
  const off = xfrm && child(xfrm, NS.a, 'off');
  const ext = xfrm && child(xfrm, NS.a, 'ext');
  if (!off || !ext) return null;
  const n = (e: Element, a: string) => Number(e.getAttribute(a) ?? NaN);
  const box = { x: n(off, 'x'), y: n(off, 'y'), w: n(ext, 'cx'), h: n(ext, 'cy') };
  return Object.values(box).every(Number.isFinite) && box.w > 0 && box.h > 0 ? box : null;
}

/** The placeholders of a layout or master, each with the shape it belongs to. */
function placeholdersIn(root: Element): { ph: Element; shape: Element }[] {
  return descendants(root, NS.p, 'ph').flatMap((ph) => {
    // ph sits in nvPr, inside nvSpPr / nvPicPr / nvGraphicFramePr, inside the shape.
    const shape = ph.parentNode?.parentNode?.parentNode as Element | null;
    return shape && shape.nodeType === 1 ? [{ ph, shape }] : [];
  });
}

/** Where a layout's placeholder sits when the layout leaves it to the master. */
const inheritsFrom = (type: string | null) =>
  type === 'title' || type === 'ctrTitle' ? 'title' : type === 'dt' || type === 'ftr' || type === 'sldNum' ? type : 'body';

export function analyse(files: Unzipped) {
  const pres = mainPart(files);
  const presDoc = readXml(files, pres);
  const root = presDoc?.documentElement;
  if (!root) throw new TemplateError('This PowerPoint file could not be read.');
  const presRels = readRels(files, pres);
  const sldSz = child(root, NS.p, 'sldSz');
  const size = { w: Number(sldSz?.getAttribute('cx') ?? 12192000), h: Number(sldSz?.getAttribute('cy') ?? 6858000) };

  const masterIds = descendants(root, NS.p, 'sldMasterId');
  const layouts: LayoutInfo[] = [];
  masterIds.forEach((m, mi) => {
    const masterPart = presRels.find((r) => r.id === m.getAttributeNS(NS.r, 'id'))?.part;
    const masterDoc = masterPart ? readXml(files, masterPart) : null;
    if (!masterPart || !masterDoc?.documentElement) return;
    const masterBoxes = new Map<string, TemplateBox | null>();
    for (const { ph, shape } of placeholdersIn(masterDoc.documentElement)) {
      const t = ph.getAttribute('type') ?? 'body';
      if (!masterBoxes.has(t)) masterBoxes.set(t, boxOf(shape));
    }
    const masterRels = readRels(files, masterPart);
    for (const l of descendants(masterDoc, NS.p, 'sldLayoutId')) {
      const part = masterRels.find((r) => r.id === l.getAttributeNS(NS.r, 'id'))?.part;
      const doc = part ? readXml(files, part) : null;
      const el = doc?.documentElement;
      if (!part || !el) continue;
      const name = child(el, NS.p, 'cSld')?.getAttribute('name')?.trim() || `Layout ${layouts.length + 1}`;
      const placeholders: Placeholder[] = placeholdersIn(el).map(({ ph, shape }) => {
        const type = ph.getAttribute('type') || null;
        const own = boxOf(shape);
        const kind = kindOf(type);
        const text = kind === 'footer' ? descendants(shape, NS.a, 't').map((t) => t.textContent ?? '').join('').trim() : '';
        return {
          ...(text ? { text } : {}),
          kind,
          type,
          idx: ph.getAttribute('idx') || null,
          box: own ?? masterBoxes.get(inheritsFrom(type)) ?? null,
          name: walk(shape, [NS.p, shape.localName === 'pic' ? 'nvPicPr' : shape.localName === 'graphicFrame' ? 'nvGraphicFramePr' : 'nvSpPr'], [NS.p, 'cNvPr'])?.getAttribute('name') ?? '',
        };
      });
      layouts.push({ file: part, name: masterIds.length > 1 ? `${name} (${mi + 1})` : name, type: el.getAttribute('type') ?? 'cust', placeholders });
    }
  });
  const notes = presRels.some((r) => r.type === REL.notesMaster && !!files[r.part]);
  return { size, notes, layouts };
}

/* ---------- Matching Voila's slide types to layouts ---------- */

const KEYWORDS: Record<Layout, RegExp> = {
  cover: /title slide|cover|front|opening|title page/i,
  agenda: /agenda|contents|overview/i,
  section: /section|divider|chapter/i,
  statement: /statement|key message|headline|big text/i,
  split: /(picture|image|photo).*(text|content|caption)|(text|content).*(picture|image|photo)|split|half/i,
  stats: /stat|figures|numbers|kpi|metric/i,
  list: /title (and|&) (content|text)|bullet|list/i,
  quote: /quot|testimonial/i,
  gallery: /galler|pictures|images|photos/i,
  timeline: /timeline|process|steps|roadmap/i,
  bigNumber: /big number|statistic|number/i,
  photo: /full|photo|picture|image|background/i,
  closing: /closing|end|thank|contact|back cover|final|outro/i,
};

/** Office layout types that suit each slide type, best first. */
const PREFERRED: Record<Layout, string[]> = {
  cover: ['title'],
  agenda: ['obj', 'tx'],
  section: ['secHead'],
  statement: ['titleOnly', 'secHead', 'obj'],
  split: ['picTx', 'twoObj', 'txAndObj', 'objAndTx'],
  stats: ['obj', 'twoObj'],
  list: ['obj', 'tx'],
  quote: ['secHead', 'titleOnly', 'obj'],
  gallery: ['twoObj', 'picTx', 'obj'],
  timeline: ['obj', 'tx'],
  bigNumber: ['secHead', 'titleOnly'],
  photo: ['picTx'],
  closing: ['title', 'secHead'],
};



export const spacesOf = (l: LayoutInfo): TemplateLayout['spaces'] =>
  l.placeholders
    .filter((p): p is Placeholder & { kind: 'title' | 'text' | 'picture' | 'content' } =>
      ['title', 'text', 'picture', 'content'].includes(p.kind),
    )
    .map((p) => ({ kind: p.kind, box: p.box }));

/** Slide types that carry the main content of a deck, as opposed to its cover, dividers and ending. */
const CONTENT_TYPES: Layout[] = ['agenda', 'statement', 'split', 'stats', 'list', 'quote', 'gallery', 'timeline', 'bigNumber', 'photo'];
const BOOKEND_NAME = /cover|title slide|front|closing|thank|back cover|outro|\bend\b/i;
const GENERIC_TEXT_NAME = /\b(text|content|body)\b/i;

function score(layout: LayoutInfo, type: Layout, slide: { w: number; h: number }): number {
  const count = (k: PlaceholderKind) => layout.placeholders.filter((p) => p.kind === k).length;
  if (/vert/i.test(layout.type) || /vertical/i.test(layout.name) || layout.type === 'blank') return -Infinity;
  const titles = count('title');
  if (titles === 0 && type !== 'photo') return -Infinity;
  const slideArea = slide.w * slide.h || 1;
  const largest = (kinds: PlaceholderKind[]) =>
    Math.max(0, ...layout.placeholders.filter((p) => kinds.includes(p.kind) && p.box).map((p) => (p.box!.w * p.box!.h) / slideArea));

  let s = 0;
  if (KEYWORDS[type].test(layout.name)) s += 40;
  const pref = PREFERRED[type].indexOf(layout.type);
  if (pref >= 0) s += 30 - pref * 10;
  // A cover or closing layout only suits those slides, even when nothing else matches by name.
  if (CONTENT_TYPES.includes(type) || type === 'section') {
    if (BOOKEND_NAME.test(layout.name) || layout.type === 'title') s -= 25;
  }
  if (['agenda', 'stats', 'list', 'timeline', 'statement'].includes(type) && GENERIC_TEXT_NAME.test(layout.name)) s += 10;

  const text = count('text') + count('content');
  if (NEEDS_TEXT[type]) s += text > 0 ? 15 : -30;
  if (['agenda', 'stats', 'list', 'timeline', 'statement', 'quote'].includes(type)) {
    // Room for the text: a big body area beats a one-line subtitle.
    s += Math.round(largest(['text', 'content']) * 20);
  }

  const info = SLIDE_TYPES.find((t) => t.layout === type)!;
  const pics = count('picture');
  if (info.pictureNeeded) {
    const want = type === 'gallery' ? 2 : 1;
    const spareContent = count('content') - (NEEDS_TEXT[type] && count('text') === 0 ? 1 : 0);
    const room = pics + Math.max(0, spareContent);
    if (pics >= want) s += 30;
    else if (room >= want) s += 15;
    // Pictures beside text, even if fewer than the slide has, beat no picture at all.
    else if (room >= 1) s += 5;
    else s -= 40;
    if (type === 'gallery') s += Math.min(3, room) * 5;
    if (NEEDS_TEXT[type]) {
      // The text needs a real space once the pictures have theirs; a heading strip is not enough.
      const forText = layout.placeholders
        .filter((p) => p.kind === 'text' || (p.kind === 'content' && pics >= want))
        .map((p) => (p.box ? (p.box.w * p.box.h) / slideArea : 0));
      const roomForText = Math.max(0, ...forText, pics < want && count('content') > 1 ? 0.1 : 0);
      if (roomForText < 0.06) s -= 25;
    }
    // A full picture wants the biggest picture space; picture and text wants room for both.
    if (type === 'photo') s += Math.round(largest(['picture', 'content']) * 30);
  } else if (pics > 0) {
    // An unused picture space leaves a gap the template's design expected to be filled.
    s -= 20;
  }
  if (info.pictures === 0 && /photo|picture|image|bleed|galler/i.test(layout.name)) s -= 20;
  if ((type === 'cover' || type === 'closing') && layout.placeholders.some((p) => p.type === 'ctrTitle')) s += 10;
  return s;
}

export function matchLayouts(layouts: LayoutInfo[], slide: { w: number; h: number }): Record<Layout, string> {
  const mapping = {} as Record<Layout, string>;
  for (const type of LAYOUTS) {
    let best = layouts[0]?.file ?? '';
    let bestScore = -Infinity;
    for (const l of layouts) {
      const s = score(l, type, slide);
      if (s > bestScore) [best, bestScore] = [l.file, s];
    }
    mapping[type] = best;
  }
  return mapping;
}

/* ---------- Storing a brand's template ---------- */

export function readTemplateInfo(brandId: string): TemplateInfo | null {
  try {
    return JSON.parse(fs.readFileSync(infoFile(brandId), 'utf8')) as TemplateInfo;
  } catch {
    return null;
  }
}

export const templatePath = (brandId: string, info: TemplateInfo) => path.join(dirOf(brandId), `template.${info.ext}`);

export function summary(info: TemplateInfo | null): TemplateSummary | null {
  if (!info) return null;
  return {
    fileName: info.fileName,
    uploadedAt: info.uploadedAt,
    size: info.size,
    notes: info.notes,
    layouts: info.layouts.map((l) => ({ file: l.file, name: l.name, spaces: spacesOf(l) })),
    mapping: info.mapping,
  };
}

export function saveTemplate(brandId: string, bytes: Uint8Array, fileName: string): TemplateInfo {
  requireBrand(brandId);
  const ext = path.extname(fileName).toLowerCase().slice(1);
  if (ext === 'pptm' || ext === 'potm') {
    throw new TemplateError('Files with macros are not accepted. In PowerPoint, save the template as a .potx or .pptx.');
  }
  if (ext !== 'pptx' && ext !== 'potx') {
    throw new TemplateError('Upload a PowerPoint template: a .potx file, or a .pptx built on the template.');
  }
  if (bytes.length > MAX_TEMPLATE) throw new TemplateError('This template is over 60 MB. Remove large pictures from it and try again.');
  const files = readPackage(bytes);
  const main = mainPart(files);
  const type = mainContentType(files, main);
  if (/macroEnabled/i.test(type)) {
    throw new TemplateError('This file contains macros. In PowerPoint, save the template as a .potx or .pptx.');
  }
  const { size, notes, layouts } = analyse(files);
  const usable = layouts.filter((l) => l.placeholders.some((p) => p.kind === 'title'));
  if (usable.length === 0) {
    throw new TemplateError('No slide layouts with a title were found in this file, so Voila cannot place slides in it.');
  }
  const info: TemplateInfo = {
    fileName: path.basename(fileName).slice(0, 120),
    ext: type === TYPES.template || ext === 'potx' ? 'potx' : 'pptx',
    uploadedAt: new Date().toISOString(),
    size,
    notes,
    layouts,
    mapping: matchLayouts(layouts, size),
  };
  const dir = dirOf(brandId);
  fs.mkdirSync(dir, { recursive: true });
  writeAtomic(templatePath(brandId, info), bytes);
  for (const other of ['pptx', 'potx'] as const) {
    if (other !== info.ext) fs.rmSync(path.join(dir, `template.${other}`), { force: true });
  }
  writeAtomic(infoFile(brandId), `${JSON.stringify(info, null, 2)}\n`);
  return info;
}

export const mappingSchema = z.partialRecord(z.enum(LAYOUTS as [Layout, ...Layout[]]), z.string().max(200));

export function saveMapping(brandId: string, changes: Partial<Record<Layout, string>>): TemplateInfo {
  requireBrand(brandId);
  const info = readTemplateInfo(brandId);
  if (!info) throw new TemplateError('This brand has no PowerPoint template yet.');
  for (const [type, file] of Object.entries(changes) as [Layout, string][]) {
    if (!info.layouts.some((l) => l.file === file)) throw new TemplateError('That layout is not in the template. Reload the page.');
    info.mapping[type] = file;
  }
  writeAtomic(infoFile(brandId), `${JSON.stringify(info, null, 2)}\n`);
  return info;
}

export function removeTemplate(brandId: string) {
  requireBrand(brandId);
  fs.rmSync(dirOf(brandId), { recursive: true, force: true });
}

export { TemplateError };
