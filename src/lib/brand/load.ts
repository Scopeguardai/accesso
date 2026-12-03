import { designChoiceSchema, resolveDesign, type Design } from './looks';
import { typeSchema } from './type';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { BRANDS_DIR, safeId } from '../paths';

const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/);

const paletteSchema = z.object({
  label: z.string(),
  source: z.string().optional(),
  dark: hex,
  onDark: hex,
  accent: hex,
  onAccent: hex,
  light: hex,
  paper: hex,
  tint: hex,
  ink: hex,
  muted: hex,
  line: hex,
});
export type Palette = z.infer<typeof paletteSchema>;

const fontSchema = z.object({ family: z.string(), file: z.string(), weight: z.string() });

/** A brand shape or an illustrated character. Shapes drawn as SVG keep a one-colour version too. */
const graphicSchema = z.object({
  id: z.string(),
  kind: z.enum(['shape', 'character']),
  file: z.string(),
  mono: z.string().optional(),
  alt: z.string(),
  use: z.string(),
  source: z.string().optional(),
});
export type Graphic = z.infer<typeof graphicSchema>;

const brandSchema = z.object({
  id: z.string(),
  name: z.string(),
  tagline: z.string(),
  website: z.string().optional(),
  copyright: z.string(),
  /** Example briefs shown when starting a new presentation. */
  starters: z.array(z.string()).default([]),
  assetBase: z.string(),
  /** sans: body text (and headlines when there is no display font); mono: labels and details; display: headlines. */
  fonts: z.object({ sans: fontSchema, mono: fontSchema, display: fontSchema.optional() }),
  /** wordmark and mark follow the slide's text colour; the colour versions, when there are any, are used on light backgrounds. */
  logo: z.object({
    wordmark: z.string(),
    mark: z.string(),
    wordmarkColour: z.string().optional(),
    markColour: z.string().optional(),
    /** The wordmark is a lockup that already includes the symbol. */
    lockup: z.boolean().optional(),
  }),
  type: typeSchema.optional(),
  graphics: z.array(graphicSchema).default([]),
  /** The shape drawn on cover, section and closing slides. */
  brandShape: z.string().optional(),
  /** The deck design: which look, and a few options. Left out, the brand gets the default look. */
  design: designChoiceSchema.optional(),
  defaultPalette: z.string(),
  palettes: z.record(z.string(), paletteSchema),
  images: z.array(
    z.object({
      id: z.string(),
      file: z.string(),
      orientation: z.enum(['landscape', 'portrait', 'square']),
      alt: z.string(),
      use: z.string(),
      /** Where the image came from, when it was not uploaded by hand (such as a page of the brand guidelines). */
      source: z.string().optional(),
    }),
  ),
});
export type Brand = Omit<z.infer<typeof brandSchema>, 'design'> & {
  design: Design;
  guide: string;
  /** Inline SVG markup, so the logo can take its colour from the slide; the colour versions keep their own colours. */
  svg: { wordmark: string; mark: string; wordmarkColour?: string; markColour?: string };
  /** The brand shape for cover, section and closing slides: SVG markup, or a picture's address. */
  decor?: { colour?: string; mono?: string; src?: string };
};

const cache = new Map<string, Brand>();

export function loadBrand(brandId: string): Brand {
  const cached = cache.get(brandId);
  if (cached && process.env.NODE_ENV === 'production') return cached;

  const dir = path.join(BRANDS_DIR, safeId(brandId));
  const data = brandSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, 'brand.json'), 'utf8')));
  if (!data.palettes[data.defaultPalette]) {
    throw new Error(`Brand ${brandId}: defaultPalette "${data.defaultPalette}" is not defined`);
  }
  const publicDir = path.join(BRANDS_DIR, '..', 'public', data.assetBase);
  const readSvg = (rel: string) => fs.readFileSync(path.join(publicDir, rel), 'utf8');
  const brand: Brand = {
    ...data,
    // Fossefall's file predates the choice of designs; without one it keeps the design made for it.
    design: resolveDesign(data.design ?? (data.id === 'fossefall' ? { look: 'nordic' } : undefined)),
    guide: fs.readFileSync(path.join(dir, 'BRAND.md'), 'utf8'),
    svg: {
      wordmark: readSvg(data.logo.wordmark),
      mark: readSvg(data.logo.mark),
      ...(data.logo.wordmarkColour ? { wordmarkColour: readSvg(data.logo.wordmarkColour) } : {}),
      ...(data.logo.markColour ? { markColour: readSvg(data.logo.markColour) } : {}),
    },
  };
  const shape = data.brandShape ? data.graphics.find((g) => g.id === data.brandShape && g.kind === 'shape') : undefined;
  if (shape) {
    try {
      brand.decor = shape.file.endsWith('.svg')
        ? { colour: readSvg(shape.file), ...(shape.mono ? { mono: readSvg(shape.mono) } : {}) }
        : { src: `${data.assetBase}/${shape.file}` };
    } catch {
      // A missing file leaves the slides without the shape rather than failing them.
    }
  }
  cache.set(brandId, brand);
  return brand;
}

/** Forget a brand's cached copy, so the next load reads its files again. */
export function clearBrandCache(brandId: string) {
  cache.delete(brandId);
}

/** Brand ids, oldest first, so adding a brand never changes which one opens by default. */
export function listBrands(): string[] {
  return fs
    .readdirSync(BRANDS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(BRANDS_DIR, d.name, 'brand.json')))
    .map((d) => {
      let created = '';
      try {
        created = String(JSON.parse(fs.readFileSync(path.join(BRANDS_DIR, d.name, 'brand.json'), 'utf8')).created ?? '');
      } catch {
        // An unreadable pack sorts first and fails loudly when it is loaded.
      }
      return { id: d.name, created };
    })
    .sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id))
    .map((b) => b.id);
}

export function paletteFor(brand: Brand, name: string | undefined): Palette {
  return brand.palettes[name ?? ''] ?? brand.palettes[brand.defaultPalette];
}

export function imageFor(brand: Brand, assetId: string) {
  return brand.images.find((i) => i.id === assetId);
}
