import { designChoiceSchema, type Design, type DesignChoice } from './looks';
import type { TypeSettings } from './type';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { listDecks } from '../deck/store';
import type { Slide } from '../deck/schema';
import { BRANDS_DIR, ROOT, safeId } from '../paths';
import {
  AssetError,
  FONT_EXT,
  fontFormat,
  imageInfo,
  MAX_IMAGES,
  MAX_PALETTES,
  orientationOf,
  sanitizeSvg,
  slugify,
} from './assets';
import { PLACEHOLDER_MARK, STARTER_GUIDE_MARK, STARTER_PALETTE_SOURCE } from './create';
import { clearBrandCache, listBrands, loadBrand } from './load';

/** The ten colours of a palette, in the order the design system page shows them. */
export const COLOUR_ROLES = [
  'dark',
  'onDark',
  'accent',
  'onAccent',
  'light',
  'paper',
  'tint',
  'ink',
  'muted',
  'line',
] as const;
export type ColourRole = (typeof COLOUR_ROLES)[number];

/** sans: body text; mono: labels and details; display: headlines, when the brand sets them apart. */
export type FontRole = 'sans' | 'mono' | 'display';

/** Everything the design system page shows for one brand. Plain data, safe to send to the browser. */
export type DesignData = {
  id: string;
  name: string;
  tagline: string;
  website: string;
  assetBase: string;
  /** What still holds starter material and needs the brand's own. */
  todo: { section: string; text: string }[];
  /** The deck design: the look and its options, with the look's defaults filled in. */
  design: Design;
  defaultPalette: string;
  palettes: {
    key: string;
    label: string;
    source?: string;
    colours: Record<ColourRole, string>;
    /** How many of this brand's decks are drawn with the palette. */
    usedBy: number;
  }[];
  fonts: { role: FontRole; family: string; file: string; weight: string }[];
  /** Logo markup; the colour versions are set only when the brand has them. */
  logo: { wordmark: string; mark: string; wordmarkColour?: string; markColour?: string };
  /** How headings and labels are set, beyond the fonts. Empty when the deck design decides. */
  type: TypeSettings;
  images: { id: string; file: string; orientation: string; alt: string; use: string; source?: string; usedBy: number }[];
  starters: string[];
  guide: string;
  /** Brand shapes and illustrated characters; main marks the shape drawn on cover, section and closing slides. */
  graphics: { id: string; kind: 'shape' | 'character'; file: string; mono?: string; alt: string; use: string; source?: string; main: boolean; usedBy: number }[];
};

function imagesIn(slide: Slide): string[] {
  const refs: string[] = [];
  if ('image' in slide && slide.image) refs.push(slide.image.asset);
  if ('images' in slide && slide.images) refs.push(...slide.images.map((i) => i.asset));
  return refs;
}

export function designData(brandId: string): DesignData {
  const b = loadBrand(brandId);
  const decks = listDecks().filter((d) => d.brand === brandId);
  // A deck whose palette is missing is drawn with the default palette.
  const paletteOf = (d: (typeof decks)[number]) => (b.palettes[d.palette] ? d.palette : b.defaultPalette);
  const todo: DesignData['todo'] = [];
  if (b.svg.wordmark.includes(PLACEHOLDER_MARK)) todo.push({ section: 'logo', text: 'Upload the wordmark' });
  if (b.svg.mark.includes(PLACEHOLDER_MARK)) todo.push({ section: 'logo', text: 'Upload the symbol' });
  if (Object.values(b.palettes).some((p) => p.source === STARTER_PALETTE_SOURCE)) {
    todo.push({ section: 'colours', text: "Set the brand's colours" });
  }
  if (b.images.length === 0) todo.push({ section: 'images', text: 'Add images' });
  if (b.guide.includes(STARTER_GUIDE_MARK)) todo.push({ section: 'rules', text: 'Write the brand rules' });
  return {
    id: b.id,
    name: b.name,
    tagline: b.tagline,
    website: b.website ?? '',
    assetBase: b.assetBase,
    todo,
    design: b.design,
    defaultPalette: b.defaultPalette,
    palettes: Object.entries(b.palettes).map(([key, p]) => ({
      key,
      label: p.label,
      source: p.source,
      colours: Object.fromEntries(COLOUR_ROLES.map((r) => [r, p[r].toUpperCase()])) as Record<ColourRole, string>,
      usedBy: decks.filter((d) => paletteOf(d) === key).length,
    })),
    fonts: (['display', 'sans', 'mono'] as const).flatMap((role) => (b.fonts[role] ? [{ role, ...b.fonts[role]! }] : [])),
    logo: b.svg,
    type: b.type ?? {},
    images: b.images.map(({ id, file, orientation, alt, use, source }) => ({
      id,
      file,
      orientation,
      alt,
      use,
      ...(source ? { source } : {}),
      usedBy: decks.filter((d) => d.slides.some((s) => imagesIn(s).includes(id))).length,
    })),
    starters: b.starters,
    guide: b.guide,
    graphics: b.graphics.map((g) => ({
      id: g.id,
      kind: g.kind,
      file: g.file,
      ...(g.mono ? { mono: g.mono } : {}),
      alt: g.alt,
      use: g.use,
      ...(g.source ? { source: g.source } : {}),
      main: b.brandShape === g.id,
      usedBy: decks.filter((d) => d.slides.some((s) => 'illustration' in s && s.illustration === g.id)).length,
    })),
  };
}

const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Colours must be written as # and six digits, like #062C3D.');

export const designInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'The brand needs a name.')
    .max(60, 'Keep the name under 60 characters.')
    .regex(/^[^<>{}\n\r]+$/, 'Use plain text for the name.'),
  tagline: z.string().trim().max(120, 'Keep the tagline under 120 characters.'),
  website: z.string().trim().max(200, 'Keep the website under 200 characters.'),
  design: designChoiceSchema.optional(),
  defaultPalette: z.string(),
  palettes: z
    .record(
      z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'A palette has an invalid id. Reload and try again.'),
      z.object({
        label: z.string().trim().min(1, 'Every palette needs a name.').max(60, 'Keep palette names under 60 characters.'),
        colours: z.object(Object.fromEntries(COLOUR_ROLES.map((r) => [r, hex])) as Record<ColourRole, typeof hex>),
      }),
    )
    .refine((p) => Object.keys(p).length >= 1, 'Keep at least one palette.')
    .refine((p) => Object.keys(p).length <= MAX_PALETTES, `Keep it to ${MAX_PALETTES} palettes or fewer.`),
  images: z.array(
    z.object({
      id: z.string(),
      alt: z.string().trim().min(1, 'Every image needs a description of what it shows.').max(200),
      use: z.string().trim().max(300),
    }),
  ),
  starters: z
    .array(z.string().trim().min(1).max(400, 'Keep each example brief under 400 characters.'))
    .max(8, 'Keep it to eight example briefs or fewer.'),
  guide: z
    .string()
    .trim()
    .min(1, 'The brand rules cannot be empty: the agent reads them before every deck.')
    .max(30000, 'The brand rules are too long. Keep them under 30,000 characters.'),
});
export type DesignInput = z.infer<typeof designInputSchema>;

export class DesignError extends Error {}

type RawBrand = {
  name: string;
  tagline: string;
  website?: string;
  assetBase: string;
  design?: DesignChoice;
  defaultPalette: string;
  palettes: Record<string, Record<string, string>>;
  fonts: Record<'sans' | 'mono', { family: string; file: string; weight: string }> & {
    display?: { family: string; file: string; weight: string };
  };
  logo: { wordmark: string; mark: string; wordmarkColour?: string; markColour?: string; lockup?: boolean };
  type?: TypeSettings;
  images: { id: string; file: string; orientation: string; alt: string; use: string; source?: string }[];
  starters: string[];
  graphics?: { id: string; kind: 'shape' | 'character'; file: string; mono?: string; alt: string; use: string; source?: string }[];
  brandShape?: string;
};

function brandFiles(brandId: string) {
  if (!listBrands().includes(brandId)) throw new DesignError('That brand no longer exists.');
  const dir = path.join(BRANDS_DIR, safeId(brandId));
  const file = path.join(dir, 'brand.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as RawBrand;
  const publicRoot = path.join(ROOT, 'public');
  const publicDir = path.join(publicRoot, raw.assetBase.replace(/^\/+/, ''));
  if (!publicDir.startsWith(publicRoot + path.sep)) throw new DesignError('The brand pack is misconfigured.');
  return { dir, file, raw, publicDir };
}

function commit(brandId: string, file: string, raw: RawBrand) {
  writeAtomic(file, `${JSON.stringify(raw, null, 2)}\n`);
  clearBrandCache(brandId);
  return designData(brandId);
}

/**
 * Save the editable text and colours of a brand: palettes (added, renamed,
 * recoloured or removed), the default palette, image notes, example briefs and
 * the brand rules. Fonts, logo files and image files change through the upload
 * functions below; everything else in brand.json is kept as it is.
 */
export function saveDesign(brandId: string, input: DesignInput): DesignData {
  const { dir, file, raw } = brandFiles(brandId);

  const keys = Object.keys(input.palettes);
  if (!keys.includes(input.defaultPalette)) throw new DesignError('Choose one of the palettes as the default.');
  const imageIds = new Set(raw.images.map((i) => i.id));
  if (input.images.length !== imageIds.size || !input.images.every((i) => imageIds.has(i.id))) {
    throw new DesignError('The images have changed since the page was opened. Reload and try again.');
  }

  raw.name = input.name;
  raw.tagline = input.tagline;
  if (input.design?.look) raw.design = input.design;
  if (input.website) raw.website = input.website;
  else delete raw.website;
  raw.defaultPalette = input.defaultPalette;
  raw.palettes = Object.fromEntries(
    keys.map((key) => {
      const p = input.palettes[key];
      const before = raw.palettes[key] ?? {};
      const colours = uppercase(p.colours);
      const next: Record<string, string> = { ...before, label: p.label, ...colours };
      // Once a starter palette's colours are changed, it is the brand's own.
      const changed = Object.entries(colours).some(([k, v]) => (before[k] ?? '').toUpperCase() !== v);
      if (before.source === STARTER_PALETTE_SOURCE && changed) delete next.source;
      return [key, next];
    }),
  );
  raw.images = raw.images.map((img) => {
    const edit = input.images.find((i) => i.id === img.id)!;
    return { ...img, alt: edit.alt, use: edit.use };
  });
  raw.starters = input.starters;

  writeAtomic(path.join(dir, 'BRAND.md'), `${input.guide}\n`);
  return commit(brandId, file, raw);
}

/** Replace the wordmark or the symbol with an uploaded SVG, cleaned first. */
export function replaceLogo(
  brandId: string,
  which: 'wordmark' | 'mark',
  svgText: string,
  colourText?: string,
  /** For the wordmark: whether it is a lockup that already includes the symbol. */
  lockup = false,
): DesignData {
  const { file, raw, publicDir } = brandFiles(brandId);
  if (which === 'wordmark') {
    if (lockup) raw.logo.lockup = true;
    else delete raw.logo.lockup;
  }
  const svg = sanitizeSvg(svgText, raw.name);
  const current = path.join(publicDir, raw.logo[which]);
  if (!current.startsWith(publicDir + path.sep) || !raw.logo[which].endsWith('.svg')) {
    raw.logo[which] = `logo/${which}.svg`;
  }
  const dest = path.join(publicDir, raw.logo[which]);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  writeAtomic(dest, `${svg}\n`);
  // A colour version belongs to the logo it was made with: a new logo without one drops the old one.
  const key = which === 'wordmark' ? 'wordmarkColour' : 'markColour';
  const oldColour = raw.logo[key];
  if (colourText) {
    raw.logo[key] = `logo/${which}-colour.svg`;
    writeAtomic(path.join(publicDir, raw.logo[key]!), `${sanitizeSvg(colourText, raw.name)}\n`);
  } else {
    delete raw.logo[key];
    if (oldColour) removeInside(publicDir, oldColour);
  }
  return commit(brandId, file, raw);
}

/** Set how headings and labels are set; an empty object leaves it to the deck design. */
export function saveType(brandId: string, type: TypeSettings): DesignData {
  const { file, raw } = brandFiles(brandId);
  if (Object.keys(type).length) raw.type = type;
  else delete raw.type;
  return commit(brandId, file, raw);
}

/** Stop using a separate headline font: headlines go back to the body font. */
export function removeDisplayFont(brandId: string): DesignData {
  const { file, raw, publicDir } = brandFiles(brandId);
  const old = raw.fonts.display?.file;
  delete raw.fonts.display;
  if (old && old !== raw.fonts.sans.file && old !== raw.fonts.mono.file) removeInside(publicDir, old);
  return commit(brandId, file, raw);
}

/** Replace the headline font or the detail font with an uploaded font file. */
export function replaceFont(
  brandId: string,
  role: FontRole,
  buf: Buffer,
  family: string,
  weight: string,
): DesignData {
  const { file, raw, publicDir } = brandFiles(brandId);
  if (buf.length > 6_000_000) throw new AssetError('That font file is too large. Use one under 6 MB.');
  const format = fontFormat(buf);
  if (!format) throw new AssetError('That file is not a font. Upload a .ttf, .otf, .woff or .woff2 file.');
  const name = family.trim();
  if (!/^[\p{L}\p{N} .'-]{1,60}$/u.test(name)) throw new AssetError('Give the font a plain name, like Inter.');
  const w = weight.trim();
  if (!/^\d{3}( \d{3})?$/.test(w)) {
    throw new AssetError('Write the weight as one number, like 400, or a range for a variable font, like 100 900.');
  }

  const old = raw.fonts[role]?.file;
  const rel = `fonts/${slugify(name, role)}-${role}.${FONT_EXT[format]}`;
  const dest = path.join(publicDir, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  raw.fonts[role] = { family: name, file: rel, weight: w };

  const others = (['sans', 'mono', 'display'] as const).filter((r) => r !== role).map((r) => raw.fonts[r]?.file);
  if (old && old !== rel && !others.includes(old)) removeInside(publicDir, old);
  return commit(brandId, file, raw);
}

/** Add an uploaded photograph to the image library, with the notes the agent picks it by. */
export function addImage(brandId: string, buf: Buffer, alt: string, use: string, source?: string): DesignData {
  const { file, raw, publicDir } = brandFiles(brandId);
  if (raw.images.length >= MAX_IMAGES) throw new AssetError(`The library holds up to ${MAX_IMAGES} images. Remove one first.`);
  if (buf.length > 10_000_000) throw new AssetError('That image is too large. Use one under 10 MB.');
  const info = imageInfo(buf);
  if (!info || !info.width || !info.height) {
    throw new AssetError('That file is not a photo Voila can use. Upload a JPG, PNG or WebP.');
  }
  const description = alt.trim();
  if (!description) throw new AssetError('Say what the image shows: the agent chooses images by it.');
  if (description.length > 200 || use.trim().length > 300) {
    throw new AssetError('Keep the notes short: under 200 characters for what it shows, 300 for when to use it.');
  }

  const base = slugify(description, 'image');
  let id = base;
  for (
    let n = 2;
    raw.images.some((i) => i.id === id) || fs.existsSync(path.join(publicDir, `images/${id}.${info.ext}`));
    n += 1
  ) {
    id = `${base}-${n}`;
  }
  const rel = `images/${id}.${info.ext}`;
  const dest = path.join(publicDir, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf, { flag: 'wx' });

  raw.images.push({
    id,
    file: rel,
    orientation: orientationOf(info.width, info.height),
    alt: description,
    use: use.trim(),
    ...(source ? { source: source.slice(0, 120) } : {}),
  });
  return commit(brandId, file, raw);
}

/** Remove an image from the library and delete its file. Slides that used it show a marked gap. */
export function removeImage(brandId: string, imageId: string): DesignData {
  const { file, raw, publicDir } = brandFiles(brandId);
  const img = raw.images.find((i) => i.id === imageId);
  if (!img) throw new DesignError('That image has already been removed.');
  raw.images = raw.images.filter((i) => i.id !== imageId);
  removeInside(publicDir, img.file);
  return commit(brandId, file, raw);
}

function removeInside(publicDir: string, rel: string) {
  const target = path.join(publicDir, rel);
  if (target.startsWith(publicDir + path.sep) && fs.existsSync(target)) fs.unlinkSync(target);
}

function uppercase(colours: Record<ColourRole, string>) {
  return Object.fromEntries(Object.entries(colours).map(([k, v]) => [k, v.toUpperCase()]));
}

function writeAtomic(file: string, text: string) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

/** Set only the deck design of a brand: the look and its options. */
export function saveLook(brandId: string, choice: DesignChoice): DesignData {
  const { file, raw } = brandFiles(brandId);
  if (!choice.look) throw new DesignError('Choose a design.');
  raw.design = choice;
  return commit(brandId, file, raw);
}

/* ---------- Setting a brand up from its guidelines ---------- */

const BEFORE = 'before-guidelines';

/** Keep a copy of the brand as it is, so setting it up from guidelines can be undone. */
export function snapshotBrand(brandId: string) {
  const { dir, publicDir } = brandFiles(brandId);
  const keep = path.join(dir, BEFORE);
  fs.rmSync(keep, { recursive: true, force: true });
  fs.mkdirSync(keep, { recursive: true });
  for (const f of ['brand.json', 'BRAND.md']) fs.copyFileSync(path.join(dir, f), path.join(keep, f));
  for (const sub of ['logo', 'fonts', 'images', 'graphics']) {
    const from = path.join(publicDir, sub);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(keep, `public-${sub}`), { recursive: true });
  }
}

export const hasSnapshot = (brandId: string) =>
  listBrands().includes(brandId) && fs.existsSync(path.join(BRANDS_DIR, safeId(brandId), BEFORE, 'brand.json'));

/** Put the brand back as it was before it was set up from guidelines. */
export function restoreSnapshot(brandId: string): DesignData {
  const { dir, file, publicDir } = brandFiles(brandId);
  const keep = path.join(dir, BEFORE);
  if (!fs.existsSync(path.join(keep, 'brand.json'))) throw new DesignError('There is nothing to undo.');
  for (const sub of ['logo', 'fonts', 'images', 'graphics']) {
    const saved = path.join(keep, `public-${sub}`);
    fs.rmSync(path.join(publicDir, sub), { recursive: true, force: true });
    if (fs.existsSync(saved)) fs.cpSync(saved, path.join(publicDir, sub), { recursive: true });
  }
  writeAtomic(path.join(dir, 'BRAND.md'), fs.readFileSync(path.join(keep, 'BRAND.md'), 'utf8'));
  const raw = JSON.parse(fs.readFileSync(path.join(keep, 'brand.json'), 'utf8')) as RawBrand;
  fs.rmSync(keep, { recursive: true, force: true });
  return commit(brandId, file, raw);
}

export function forgetSnapshot(brandId: string) {
  if (listBrands().includes(brandId)) fs.rmSync(path.join(BRANDS_DIR, safeId(brandId), BEFORE), { recursive: true, force: true });
}

/** Palettes, deck design, type settings, tagline and rules, decided from the guidelines, saved together. */
export function setFromGuidelines(
  brandId: string,
  input: {
    tagline?: string;
    palettes: { label: string; source: string; colours: Record<ColourRole, string> }[];
    design: DesignChoice;
    type: TypeSettings;
    guide: string;
  },
): DesignData {
  const { dir, file, raw } = brandFiles(brandId);
  if (input.palettes.length === 0) throw new DesignError('The guidelines gave no colours to use.');
  const taken = new Set<string>();
  const palettes: RawBrand['palettes'] = {};
  for (const p of input.palettes.slice(0, MAX_PALETTES)) {
    const base = slugify(p.label, 'palette').replace(/^[^a-z]+/, '') || 'palette';
    let key = base.slice(0, 36);
    for (let n = 2; taken.has(key); n += 1) key = `${base.slice(0, 33)}-${n}`;
    taken.add(key);
    palettes[key] = { label: p.label.slice(0, 60), source: p.source.slice(0, 120), ...uppercase(p.colours) };
  }
  raw.palettes = palettes;
  raw.defaultPalette = Object.keys(palettes)[0];
  if (input.tagline?.trim()) raw.tagline = input.tagline.trim().slice(0, 120);
  raw.design = designChoiceSchema.parse(input.design);
  if (Object.keys(input.type).length) raw.type = input.type;
  else delete raw.type;
  writeAtomic(path.join(dir, 'BRAND.md'), `${input.guide.trim()}\n`);
  return commit(brandId, file, raw);
}

/* ---------- Brand shapes and illustrated characters ---------- */

export const MAX_GRAPHICS = 30;

export type GraphicInput = {
  kind: 'shape' | 'character';
  /** An SVG in its own colours, or a PNG with a see-through background. */
  svg?: string;
  png?: Buffer;
  /** For a shape drawn as SVG: the one-colour version. */
  mono?: string;
  alt: string;
  use: string;
  source?: string;
};

export function addGraphic(brandId: string, input: GraphicInput): DesignData {
  const { file, raw, publicDir } = brandFiles(brandId);
  const graphics = raw.graphics ?? [];
  if (graphics.length >= MAX_GRAPHICS) throw new AssetError(`The library holds up to ${MAX_GRAPHICS} graphics. Remove one first.`);
  const alt = input.alt.trim();
  if (!alt) throw new AssetError('Say what the graphic shows: the agent chooses characters by it.');
  if (alt.length > 200 || input.use.trim().length > 300) {
    throw new AssetError('Keep the notes short: under 200 characters for what it shows, 300 for when to use it.');
  }
  const base = slugify(alt, input.kind).slice(0, 40);
  let id = base;
  for (let n = 2; graphics.some((g) => g.id === id); n += 1) id = `${base}-${n}`;
  fs.mkdirSync(path.join(publicDir, 'graphics'), { recursive: true });
  let rel: string;
  let monoRel: string | undefined;
  if (input.svg) {
    rel = `graphics/${id}.svg`;
    writeAtomic(path.join(publicDir, rel), `${sanitizeSvg(input.svg, raw.name)}\n`);
    if (input.mono) {
      monoRel = `graphics/${id}-mono.svg`;
      writeAtomic(path.join(publicDir, monoRel), `${sanitizeSvg(input.mono, raw.name)}\n`);
    }
  } else if (input.png) {
    const info = imageInfo(input.png);
    if (!info || info.ext !== 'png') throw new AssetError('Use an SVG, or a PNG with a see-through background.');
    if (input.png.length > 6_000_000) throw new AssetError('That picture is too large. Use one under 6 MB.');
    rel = `graphics/${id}.png`;
    fs.writeFileSync(path.join(publicDir, rel), input.png);
  } else {
    throw new AssetError('Choose an SVG or PNG file.');
  }
  graphics.push({
    id,
    kind: input.kind,
    file: rel,
    ...(monoRel ? { mono: monoRel } : {}),
    alt,
    use: input.use.trim(),
    ...(input.source ? { source: input.source.slice(0, 120) } : {}),
  });
  raw.graphics = graphics;
  // The first shape a brand gets is the one its slides show, until another is chosen.
  if (input.kind === 'shape' && !raw.brandShape) raw.brandShape = id;
  return commit(brandId, file, raw);
}

export function updateGraphic(
  brandId: string,
  id: string,
  change: { alt?: string; use?: string; kind?: 'shape' | 'character'; main?: boolean },
): DesignData {
  const { file, raw } = brandFiles(brandId);
  const g = (raw.graphics ?? []).find((x) => x.id === id);
  if (!g) throw new DesignError('That graphic is no longer in the library. Reload the page.');
  if (change.alt !== undefined) {
    if (!change.alt.trim() || change.alt.length > 200) throw new AssetError('Say what the graphic shows, in under 200 characters.');
    g.alt = change.alt.trim();
  }
  if (change.use !== undefined) {
    if (change.use.length > 300) throw new AssetError('Keep when to use it under 300 characters.');
    g.use = change.use.trim();
  }
  if (change.kind) {
    g.kind = change.kind;
    if (change.kind === 'character' && raw.brandShape === id) delete raw.brandShape;
  }
  if (change.main === true) {
    if (g.kind !== 'shape') throw new DesignError('Only a shape can be drawn on the slides.');
    raw.brandShape = id;
  } else if (change.main === false && raw.brandShape === id) delete raw.brandShape;
  return commit(brandId, file, raw);
}

export function removeGraphic(brandId: string, id: string): DesignData {
  const { file, raw, publicDir } = brandFiles(brandId);
  const g = (raw.graphics ?? []).find((x) => x.id === id);
  if (!g) throw new DesignError('That graphic is no longer in the library. Reload the page.');
  raw.graphics = (raw.graphics ?? []).filter((x) => x.id !== id);
  if (raw.brandShape === id) delete raw.brandShape;
  removeInside(publicDir, g.file);
  if (g.mono) removeInside(publicDir, g.mono);
  return commit(brandId, file, raw);
}
