import { zipSync, type Zippable } from 'fflate';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { loadBrand, type Brand } from '../brand/load';
import type { Deck, ImageRef, Layout, Slide } from '../deck/schema';
import { ROOT } from '../paths';
import {
  child,
  children,
  descendants,
  escapeXml,
  NS,
  readPackage,
  readRels,
  readXml,
  REL,
  relsPart,
  relTarget,
  strFromU8,
  strToU8,
  TemplateError,
  TYPES,
  writeXml,
  type Document,
  type Element,
  type Unzipped,
} from './ooxml';
import { SLIDE_TYPES } from './slide-types';
import {
  analyse,
  mainContentType,
  mainPart,
  matchLayouts,
  NEEDS_TEXT,
  readTemplateInfo,
  templatePath,
  type LayoutInfo,
  type Placeholder,
} from './template';

/**
 * Builds a PowerPoint file from a deck on the brand's own template. Every slide
 * uses one of the template's layouts and fills its placeholders, so the text
 * takes the template's fonts, sizes and colours and the master brings the logo
 * and backgrounds. Nothing is positioned by hand: the file stays easy to edit.
 */

type Run = { text: string; bold?: boolean } | { br: true };
type Para = { runs: Run[]; bullet?: boolean };
/** A slide's content in template terms: a title, text, separate items that may go in their own spaces, pictures. */
type Content = { title?: string; lead: Para[]; items: Para[][]; images: ImageRef[] };

const t = (text: string): Run => ({ text });
const b = (text: string): Run => ({ text, bold: true });
const BR: Run = { br: true };
const para = (...runs: Run[]): Para => ({ runs });
const bullet = (...runs: Run[]): Para => ({ runs, bullet: true });
const maybe = (text: string | undefined | null, make: (s: string) => Para = (s) => para(t(s))): Para[] => (text?.trim() ? [make(text.trim())] : []);

function contentOf(slide: Slide, deck: Deck, brand: Brand): Content {
  const none = { lead: [] as Para[], items: [] as Para[][], images: [] as ImageRef[] };
  switch (slide.layout) {
    case 'cover':
      return { ...none, title: slide.title ?? deck.title ?? brand.name, lead: maybe(slide.subtitle ?? brand.tagline) };
    case 'agenda':
      return {
        ...none,
        title: slide.title,
        lead: slide.items.map((i) => bullet(b(i.title), ...(i.note ? [BR, t(i.note)] : []))),
        images: slide.image ? [slide.image] : [],
      };
    case 'section':
      return { ...none, title: slide.title, lead: maybe(slide.body), images: slide.image ? [slide.image] : [] };
    case 'statement':
      return {
        ...none,
        title: slide.heading,
        lead: maybe(slide.body),
        items: slide.stat ? [[para(b(slide.stat.value), BR, t(slide.stat.label))]] : [],
      };
    case 'split':
      return {
        ...none,
        title: slide.heading,
        lead: [...maybe(slide.body), ...(slide.bullets ?? []).map((x) => bullet(t(x)))],
        images: [slide.image],
      };
    case 'stats':
      return {
        ...none,
        title: slide.heading,
        lead: maybe(slide.body),
        items: slide.stats.map((s) => [para(b(s.value), BR, t(s.label), ...(s.note ? [BR, t(s.note)] : []))]),
      };
    case 'list':
      return { ...none, title: slide.heading, lead: slide.items.map((i) => bullet(b(i.title), BR, t(i.body))) };
    case 'quote': {
      const said = slide.name ? [para(b(slide.name), ...(slide.role ? [t(`, ${slide.role}`)] : []))] : [];
      const quote = `“${slide.quote}”`;
      // A short quotation reads best as the slide's headline; a long one belongs in the text.
      return slide.quote.length <= 120
        ? { ...none, title: quote, lead: said }
        : { ...none, lead: [para(t(quote))], items: said.length ? [said] : [] };
    }
    case 'gallery':
      return { ...none, title: slide.heading, lead: maybe(slide.body), images: slide.images };
    case 'timeline':
      return {
        ...none,
        title: slide.heading,
        lead: maybe(slide.body),
        items: slide.steps.map((s) => [para(b(`${s.label}  ${s.title}`), ...(s.body ? [BR, t(s.body)] : []))]),
      };
    case 'bigNumber':
      return { ...none, title: slide.value, lead: [para(b(slide.caption)), ...maybe(slide.body)] };
    case 'photo':
      return { ...none, title: slide.title, lead: maybe(slide.kicker), images: [slide.image] };
    case 'closing':
      return { ...none, title: slide.title, lead: (slide.contacts ?? []).map((c) => para(b(`${c.label}  `), t(c.value))) };
  }
}

/* ---------- Pictures ---------- */

type Picture = { data: Uint8Array<ArrayBuffer>; ext: 'png' | 'jpeg' | 'gif'; w: number; h: number; alt: string };

const BRAND_FILES = path.join(ROOT, 'public', 'brands');

async function loadPicture(brand: Brand, ref: ImageRef): Promise<Picture | null> {
  const entry = brand.images.find((i) => i.id === ref.asset);
  if (!entry) return null;
  const file = path.join(ROOT, 'public', brand.assetBase.replace(/^\/+/, ''), entry.file);
  if (!file.startsWith(BRAND_FILES + path.sep)) return null;
  const buf = await fs.promises.readFile(file).catch(() => null);
  if (!buf) return null;
  try {
    const meta = await sharp(buf, { failOn: 'none' }).metadata();
    const kept = meta.format === 'jpeg' || meta.format === 'png' || meta.format === 'gif' ? meta.format : null;
    const rotated = (meta.orientation ?? 1) > 1;
    const big = (meta.width ?? 0) > 2560 || (meta.height ?? 0) > 2560;
    if (kept && !rotated && !big && meta.width && meta.height) {
      return { data: new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer), ext: kept, w: meta.width, h: meta.height, alt: ref.alt ?? entry.alt };
    }
    // PowerPoint cannot be relied on for WebP or AVIF, and very large photos make the file slow to send.
    const pipeline = sharp(buf, { failOn: 'none' }).rotate().resize({ width: 2560, height: 2560, fit: 'inside', withoutEnlargement: true });
    const out = meta.hasAlpha ? await pipeline.png().toBuffer({ resolveWithObject: true }) : await pipeline.jpeg({ quality: 85 }).toBuffer({ resolveWithObject: true });
    return { data: new Uint8Array(out.data.buffer.slice(out.data.byteOffset, out.data.byteOffset + out.data.byteLength) as ArrayBuffer), ext: meta.hasAlpha ? 'png' : 'jpeg', w: out.info.width, h: out.info.height, alt: ref.alt ?? entry.alt };
  } catch {
    return null;
  }
}

/** Crop the picture to fill its space without stretching, as the slides on screen do. */
function crop(pic: Picture, box: Placeholder['box']): string {
  if (!box) return '';
  const ri = pic.w / pic.h;
  const rb = box.w / box.h;
  if (Math.abs(ri - rb) / rb < 0.01) return '';
  if (ri > rb) {
    const c = Math.round(((1 - rb / ri) / 2) * 100000);
    return `<a:srcRect l="${c}" r="${c}"/>`;
  }
  const c = Math.round(((1 - ri / rb) / 2) * 100000);
  return `<a:srcRect t="${c}" b="${c}"/>`;
}

/* ---------- Placing content in a layout ---------- */

type Fill = { ph: Placeholder; paras?: Para[]; picture?: { ref: ImageRef } };

function readingOrder(a: Placeholder, b: Placeholder) {
  const dy = (a.box?.y ?? 0) - (b.box?.y ?? 0);
  // Spaces whose tops are within about a centimetre count as one row.
  if (Math.abs(dy) > 360000) return dy;
  return (a.box?.x ?? 0) - (b.box?.x ?? 0);
}

const area = (p: Placeholder) => (p.box ? p.box.w * p.box.h : 0);

function place(
  layout: LayoutInfo,
  content: Content,
  warn: (text: string) => void,
  matters: { pictures: boolean; text: boolean },
  slideArea: number,
): Fill[] {
  const fills: Fill[] = [];
  const phs = layout.placeholders;
  const titlePh = phs.find((p) => p.kind === 'title');
  let textPhs = phs.filter((p) => p.kind === 'text' || p.kind === 'content').sort(readingOrder);
  const picPhs = phs.filter((p) => p.kind === 'picture').sort(readingOrder);
  const lead = [...content.lead];
  if (!titlePh && content.title) lead.unshift(para(b(content.title)));
  const hasText = lead.length > 0 || content.items.length > 0;

  // Pictures: picture spaces first, then content spaces that the text can spare.
  const images = [...content.images];
  for (const ph of picPhs) {
    const ref = images.shift();
    if (!ref) break;
    fills.push({ ph, picture: { ref } });
  }
  const dedicatedText = textPhs.filter((p) => p.kind === 'text' && area(p) >= 0.06 * slideArea);
  if (images.length && dedicatedText.length) {
    // The layout has its own space for text, so its content spaces are picture slots, filled in order.
    const slots = textPhs.filter((p) => p.kind === 'content').slice(0, images.length);
    // Text stays in the text spaces; a picture slot left over stays empty rather than taking it.
    textPhs = textPhs.filter((p) => p.kind === 'text');
    slots.forEach((ph) => fills.push({ ph, picture: { ref: images.shift()! } }));
  }
  if (images.length) {
    const spare: Placeholder[] = [];
    for (const ph of [...textPhs].reverse()) {
      if (spare.length >= images.length) break;
      if (ph.kind !== 'content') continue;
      // Keep a space for the text, unless the picture is the point and the text only a caption.
      if (textPhs.length - spare.length - 1 < (hasText && (matters.text || !matters.pictures) ? 1 : 0)) break;
      spare.unshift(ph);
    }
    textPhs = textPhs.filter((p) => !spare.includes(p));
    spare.forEach((ph) => fills.push({ ph, picture: { ref: images.shift()! } }));
  }
  // An agenda or section picture is decoration; only say so when the picture was the point of the slide.
  if (images.length && matters.pictures) {
    warn(images.length === 1 ? 'a picture was left out: the layout has no space for it' : `${images.length} pictures were left out: the layout has no space for them`);
  }

  if (titlePh && content.title) fills.push({ ph: titlePh, paras: [para(t(content.title))] });

  if (!hasText) return fills;
  if (textPhs.length === 0) {
    if (titlePh && !content.title) {
      // A layout with only a title space: the text becomes the headline.
      fills.push({ ph: titlePh, paras: [...lead, ...content.items.flat()] });
    } else if (matters.text) {
      warn('its text was left out: the layout has no text space');
    }
    return fills;
  }

  const items = content.items;
  const tallest = Math.max(0, ...textPhs.map((p) => p.box?.h ?? 0));
  // Small spaces such as column headings don't take a whole item.
  const big = tallest > 0 ? textPhs.filter((p) => (p.box?.h ?? 0) >= tallest * 0.5) : textPhs;
  if (items.length >= 2 && items.length <= big.length) {
    if (lead.length && big.length >= items.length + 1) {
      fills.push({ ph: big[0], paras: lead });
      items.forEach((item, i) => fills.push({ ph: big[i + 1], paras: item }));
    } else {
      items.forEach((item, i) => fills.push({ ph: big[i], paras: i === 0 ? [...lead, ...item] : item }));
    }
  } else if (items.length === 1 && lead.length && textPhs.length >= 2) {
    fills.push({ ph: textPhs[0], paras: lead });
    fills.push({ ph: textPhs[1], paras: items[0] });
  } else {
    const target = [...textPhs].sort((a, b) => area(b) - area(a))[0];
    fills.push({ ph: target, paras: [...lead, ...items.flat()] });
  }
  return fills;
}

/* ---------- Writing slide XML ---------- */

const SLIDE_NS = `xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}"`;
const phXml = (p: Placeholder) => `<p:ph${p.type ? ` type="${p.type}"` : ''}${p.idx ? ` idx="${p.idx}"` : ''}/>`;
const runXml = (r: Run) =>
  'br' in r
    ? '<a:br><a:rPr lang="en-GB" dirty="0"/></a:br>'
    : `<a:r><a:rPr lang="en-GB"${r.bold ? ' b="1"' : ''} dirty="0"/><a:t>${escapeXml(r.text)}</a:t></a:r>`;

function parasXml(paras: Para[], plain: boolean) {
  // Text that is not a list must not pick up the bullets body spaces usually have.
  return paras
    .map((p) => `<a:p>${!plain && !p.bullet ? '<a:pPr marL="0" indent="0"><a:buNone/></a:pPr>' : ''}${p.runs.map(runXml).join('')}</a:p>`)
    .join('');
}

const textShape = (id: number, name: string, ph: Placeholder, body: string) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${escapeXml(name)}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${phXml(ph)}</p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${body}</p:txBody></p:sp>`;

const NAMES: Record<string, string> = { title: 'Title', text: 'Text', content: 'Content', picture: 'Picture', footer: 'Footer', number: 'Slide Number' };

/* ---------- The package ---------- */

const SECTIONS_EXT = '{521415D9-36F7-43E2-AB2F-B90AF26B5E84}';

/** Take the template's own slides out, along with everything only they used. */
function removeSlides(files: Unzipped, pres: string) {
  const doc = readXml(files, pres)!;
  const root = doc.documentElement!;
  // The slide list is emptied rather than removed: some tools write it in an unusual place, and
  // PowerPoint only opens those files if it stays there.
  const list = child(root, NS.p, 'sldIdLst');
  if (list) while (list.firstChild) list.removeChild(list.firstChild);
  const shows = child(root, NS.p, 'custShowLst');
  if (shows) root.removeChild(shows);
  // Sections list slides by id; with the slides gone they would point at nothing.
  for (const ext of descendants(root, NS.p, 'ext')) {
    if (ext.getAttribute('uri') !== SECTIONS_EXT) continue;
    const owner = ext.parentNode as Element | null;
    owner?.removeChild(ext);
    if (owner && children(owner, NS.p, 'ext').length === 0) owner.parentNode?.removeChild(owner);
  }
  writeXml(files, pres, doc);
  const relsDoc = readXml(files, relsPart(pres));
  if (relsDoc?.documentElement) {
    for (const r of descendants(relsDoc, NS.rels, 'Relationship')) {
      if (r.getAttribute('Type') === REL.slide) r.parentNode?.removeChild(r);
    }
    writeXml(files, relsPart(pres), relsDoc);
  }
  prune(files);
}

/** Delete every part nothing points to any more, and its content type entry. */
function prune(files: Unzipped) {
  const keep = new Set(['[Content_Types].xml']);
  const queue = [''];
  while (queue.length) {
    const part = queue.shift()!;
    if (files[relsPart(part)]) keep.add(relsPart(part));
    for (const r of readRels(files, part)) {
      if (r.external || keep.has(r.part) || !files[r.part]) continue;
      keep.add(r.part);
      queue.push(r.part);
    }
  }
  for (const name of Object.keys(files)) if (!keep.has(name)) delete files[name];
  const types = readXml(files, '[Content_Types].xml')!;
  for (const o of descendants(types, NS.types, 'Override')) {
    if (!files[(o.getAttribute('PartName') ?? '').replace(/^\//, '')]) o.parentNode?.removeChild(o);
  }
  writeXml(files, '[Content_Types].xml', types);
}

function addOverride(types: Document, part: string, type: string) {
  const o = types.createElementNS(NS.types, 'Override');
  o.setAttribute('PartName', `/${part}`);
  o.setAttribute('ContentType', type);
  types.documentElement!.appendChild(o);
}

function ensureDefault(types: Document, ext: string, type: string) {
  const has = descendants(types, NS.types, 'Default').some((d) => d.getAttribute('Extension')?.toLowerCase() === ext);
  if (has) return;
  const d = types.createElementNS(NS.types, 'Default');
  d.setAttribute('Extension', ext);
  d.setAttribute('ContentType', type);
  const first = types.documentElement!.firstChild;
  types.documentElement!.insertBefore(d, first);
}

/** presentation.xml lists slides in sldIdLst, which must sit before sldSz/notesSz. */
function slideList(doc: Document): Element {
  const root = doc.documentElement!;
  const existing = child(root, NS.p, 'sldIdLst');
  if (existing) return existing;
  const prefix = root.prefix ? `${root.prefix}:` : '';
  const lst = doc.createElementNS(NS.p, `${prefix}sldIdLst`);
  const after = ['sldSz', 'notesSz', 'smartTags', 'embeddedFontLst', 'custShowLst', 'photoAlbum', 'custDataLst', 'kinsoku', 'defaultTextStyle', 'modifyVerifier', 'extLst'];
  const next = Array.from(root.childNodes).find((n) => n.nodeType === 1 && n.namespaceURI === NS.p && after.includes((n as Element).localName ?? ''));
  root.insertBefore(lst, next ?? null);
  return lst;
}

function freeName(files: Unzipped, make: (n: number) => string, from = 1) {
  let n = from;
  while (files[make(n)]) n++;
  return make(n);
}

export type PowerPointFile = { bytes: Uint8Array; fileName: string; notes: string[] };

/**
 * The deck as a PowerPoint file on its brand's saved template, or on the template
 * given (used by the tests, so they never touch a brand's own template).
 */
export async function buildPowerPoint(
  deck: Deck,
  given?: { bytes: Uint8Array; mapping?: Partial<Record<Layout, string>> },
): Promise<PowerPointFile> {
  const info = given ? null : readTemplateInfo(deck.brand);
  if (!given && !info) throw new TemplateError('Add this brand’s PowerPoint template in its design system first.');
  if (deck.slides.length === 0) throw new TemplateError('This presentation has no slides yet.');
  const brand = loadBrand(deck.brand);
  const files = readPackage(given ? given.bytes : new Uint8Array(fs.readFileSync(templatePath(deck.brand, info!))));
  const chosen: Partial<Record<Layout, string>> = given?.mapping ?? info?.mapping ?? {};
  const pres = mainPart(files);
  const { layouts, size } = analyse(files);
  const byFile = new Map(layouts.map((l) => [l.file, l]));
  const fallback = matchLayouts(layouts, size);

  removeSlides(files, pres);

  const presDoc = readXml(files, pres)!;
  const presRelsDoc = readXml(files, relsPart(pres))!;
  const types = readXml(files, '[Content_Types].xml')!;
  // A template file opens as a new, untitled presentation; the download must open as itself.
  if (mainContentType(files, pres) === TYPES.template) {
    for (const o of descendants(types, NS.types, 'Override')) {
      if (o.getAttribute('PartName') === `/${pres}`) o.setAttribute('ContentType', TYPES.presentation);
    }
  }
  const notesMaster = readRels(files, pres).find((r) => r.type === REL.notesMaster && files[r.part])?.part;
  let nextRel = Math.max(0, ...readRels(files, pres).map((r) => Number(/^rId(\d+)$/.exec(r.id)?.[1] ?? 0))) + 1;
  const list = slideList(presDoc);
  const rPrefix = presDoc.documentElement!.lookupPrefix(NS.r) ?? 'r';

  const notes: string[] = [];
  const pictures = new Map<string, Picture | null>();
  const media = new Map<string, string>();
  const usedExts = new Set<string>();

  for (const [i, slide] of deck.slides.entries()) {
    const n = i + 1;
    const typeName = SLIDE_TYPES.find((s) => s.layout === slide.layout)?.name ?? slide.layout;
    const layout = byFile.get(chosen[slide.layout as Layout] ?? '') ?? byFile.get(fallback[slide.layout as Layout]) ?? layouts[0];
    if (!layout) throw new TemplateError('The template has no slide layouts.');
    const warn = (text: string) => notes.push(`Slide ${n} (${typeName}): ${text}.`);
    const fills = place(layout, contentOf(slide, deck, brand), warn, {
      pictures: !!SLIDE_TYPES.find((s) => s.layout === slide.layout)?.pictureNeeded,
      text: NEEDS_TEXT[slide.layout as Layout],
    }, size.w * size.h);

    const slidePart = freeName(files, (k) => `ppt/slides/slide${k}.xml`, n);
    const rels: string[] = [`<Relationship Id="rId1" Type="${REL.slideLayout}" Target="${relTarget(slidePart, layout.file)}"/>`];
    const shapes: string[] = [];
    let id = 2;
    // Keep the layout's stacking order, so a title drawn over a full-bleed picture stays on top.
    const order = (p: Placeholder) => layout.placeholders.indexOf(p);
    for (const fill of fills.sort((a, c) => order(a.ph) - order(c.ph))) {
      const name = `${NAMES[fill.ph.kind] ?? 'Placeholder'} ${id - 1}`;
      if (fill.picture) {
        const key = fill.picture.ref.asset;
        if (!pictures.has(key)) pictures.set(key, await loadPicture(brand, fill.picture.ref));
        const pic = pictures.get(key);
        if (!pic) {
          warn('a picture could not be found in the brand’s image library and was left out');
          continue;
        }
        let mediaPart = media.get(key);
        if (!mediaPart) {
          mediaPart = freeName(files, (k) => `ppt/media/voila-${k}.${pic.ext}`);
          files[mediaPart] = pic.data;
          media.set(key, mediaPart);
          usedExts.add(pic.ext);
        }
        const rid = `rId${rels.length + 1}`;
        rels.push(`<Relationship Id="${rid}" Type="${REL.image}" Target="${relTarget(slidePart, mediaPart)}"/>`);
        const alt = escapeXml(fill.picture.ref.alt ?? pic.alt);
        shapes.push(
          `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name}" descr="${alt}"/><p:cNvPicPr><a:picLocks noGrp="1" noChangeAspect="1"/></p:cNvPicPr><p:nvPr>${phXml(fill.ph)}</p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/>${crop(pic, fill.ph.box)}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr/></p:pic>`,
        );
      } else if (fill.paras?.length) {
        const plain = fill.ph.kind === 'title' || fill.ph.type === 'subTitle';
        shapes.push(textShape(id, name, fill.ph, parasXml(fill.paras, plain)));
      }
      id++;
    }
    // The template's footer text and slide number, where its layout has them (not on the cover).
    for (const ph of layout.placeholders) {
      if (ph.kind === 'footer' && ph.text) {
        shapes.push(textShape(id, `Footer ${id - 1}`, ph, `<a:p><a:r><a:rPr lang="en-GB" dirty="0"/><a:t>${escapeXml(ph.text)}</a:t></a:r></a:p>`));
        id++;
      } else if (ph.kind === 'number' && slide.layout !== 'cover') {
        shapes.push(
          textShape(id, `Slide Number ${id - 1}`, ph, `<a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-GB"/><a:t>${n}</a:t></a:fld><a:endParaRPr lang="en-GB"/></a:p>`),
        );
        id++;
      }
    }

    if (slide.notes?.trim() && notesMaster) {
      const notesPart = freeName(files, (k) => `ppt/notesSlides/notesSlide${k}.xml`, n);
      const body = slide.notes
        .trim()
        .split(/\n+/)
        .map((line) => `<a:p><a:r><a:rPr lang="en-GB" dirty="0"/><a:t>${escapeXml(line)}</a:t></a:r></a:p>`)
        .join('');
      writeXml(
        files,
        notesPart,
        `<p:notes ${SLIDE_NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${body}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`,
      );
      writeXml(
        files,
        relsPart(notesPart),
        `<Relationships xmlns="${NS.rels}"><Relationship Id="rId1" Type="${REL.notesMaster}" Target="${relTarget(notesPart, notesMaster)}"/><Relationship Id="rId2" Type="${REL.slide}" Target="${relTarget(notesPart, slidePart)}"/></Relationships>`,
      );
      addOverride(types, notesPart, TYPES.notesSlide);
      rels.push(`<Relationship Id="rId${rels.length + 1}" Type="${REL.notesSlide}" Target="${relTarget(slidePart, notesPart)}"/>`);
    }

    writeXml(
      files,
      slidePart,
      `<p:sld ${SLIDE_NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
    );
    writeXml(files, relsPart(slidePart), `<Relationships xmlns="${NS.rels}">${rels.join('')}</Relationships>`);
    addOverride(types, slidePart, TYPES.slide);

    const rid = `rId${nextRel++}`;
    const rel = presRelsDoc.createElementNS(NS.rels, 'Relationship');
    rel.setAttribute('Id', rid);
    rel.setAttribute('Type', REL.slide);
    rel.setAttribute('Target', relTarget(pres, slidePart));
    presRelsDoc.documentElement!.appendChild(rel);
    const sldId = presDoc.createElementNS(NS.p, `${list.prefix ? `${list.prefix}:` : ''}sldId`);
    sldId.setAttribute('id', String(255 + n));
    sldId.setAttributeNS(NS.r, `${rPrefix}:id`, rid);
    list.appendChild(sldId);
  }

  for (const ext of usedExts) ensureDefault(types, ext, ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`);
  writeXml(files, pres, presDoc);
  writeXml(files, relsPart(pres), presRelsDoc);
  writeXml(files, '[Content_Types].xml', types);
  tidyProperties(files, deck);

  // [Content_Types].xml first, as Office writes it; pictures are already compressed.
  const out: Zippable = { '[Content_Types].xml': files['[Content_Types].xml'] };
  for (const [name, data] of Object.entries(files)) {
    if (name === '[Content_Types].xml' || name.endsWith('/')) continue;
    out[name] = /\.(jpe?g|png|gif)$/i.test(name) ? [data, { level: 0 }] : data;
  }
  const fileName = `${(deck.title || 'Presentation').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Presentation'}.pptx`;
  return { bytes: zipSync(out, { level: 6 }), fileName, notes };
}

/** The file's own title and slide count, which PowerPoint shows in its properties. */
function tidyProperties(files: Unzipped, deck: Deck) {
  const core = files['docProps/core.xml'];
  if (core) {
    const text = strFromU8(core).replace(/<dc:title>[\s\S]*?<\/dc:title>|<dc:title\/>/, `<dc:title>${escapeXml(deck.title)}</dc:title>`);
    files['docProps/core.xml'] = strToU8(text);
  }
  const app = files['docProps/app.xml'];
  if (app) {
    const noteCount = deck.slides.filter((s) => s.notes?.trim()).length;
    const text = strFromU8(app)
      .replace(/<Slides>\d*<\/Slides>/, `<Slides>${deck.slides.length}</Slides>`)
      .replace(/<Notes>\d*<\/Notes>/, `<Notes>${noteCount}</Notes>`);
    files['docProps/app.xml'] = strToU8(text);
  }
}

export { TemplateError };
