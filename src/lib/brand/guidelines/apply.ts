import { MAX_IMAGES } from '../assets';
import {
  addGraphic,
  addImage,
  COLOUR_ROLES,
  MAX_GRAPHICS,
  removeDisplayFont,
  replaceFont,
  replaceLogo,
  setFromGuidelines,
  snapshotBrand,
  updateGraphic,
  type ColourRole,
} from '../design';
import { loadBrand } from '../load';
import { HEADINGS } from '../looks';
import { unionBox, type Shape } from '../pdf-graphics';
import type { TypeSettings } from '../type';
import type { Applied } from './applied';
import type { Decision } from './decision';
import { downloadGoogleFont, findGoogleFont, type GoogleFamily } from './fonts';
import { svgOf, type Candidate, type Reading } from './read';
import type { Photo } from './photos';
import { pictureCrop } from './render';

/**
 * Puts a decision about the guidelines into the brand: logo (full colour and one
 * colour), palettes, fonts (downloaded from Google Fonts), type settings, deck
 * design, tagline and brand rules. A copy of the brand is kept first, so it can
 * be undone.
 */

const lightness = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 510;
};
const greyish = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return Math.max(r, g, b) - Math.min(r, g, b) < 18;
};

type Built = { mono: string; colour?: string };

async function buildLogo(ids: string[], reading: Reading, bytes: Uint8Array): Promise<Built | null> {
  const picked = ids.map((id) => reading.candidates.find((c) => c.id === id)).filter((c): c is Candidate => !!c);
  if (picked.length === 0) return null;
  const picture = picked.find((c) => c.kind === 'picture');
  if (picture) {
    const page = reading.pages[picture.page - 1];
    const { traceLogo } = await import('../trace');
    const traced = await traceLogo(await pictureCrop(bytes, picture.page, page.w, picture.box));
    return { mono: traced.mono, colour: traced.colours.length > 1 || !traced.colours.every(greyish) ? traced.colour : undefined };
  }
  // A lockup may be listed together with its own parts: every shape is used once.
  const shapes: Shape[] = [];
  for (const c of picked) for (const s of c.group ?? []) if (!shapes.includes(s)) shapes.push(s);
  if (shapes.length === 0) return null;
  const box = unionBox(shapes);
  const fills = [...new Set(shapes.flatMap((s) => [s.fill, s.stroke?.colour ?? 'none']).filter((c) => c !== 'none').map((c) => c.toUpperCase()))];
  // A logo drawn in one plain dark or light colour gains nothing from a colour version.
  const plain = fills.length === 1 && greyish(fills[0]) && (lightness(fills[0]) < 0.25 || lightness(fills[0]) > 0.9);
  const allLight = fills.every((f) => lightness(f) > 0.92);
  return { mono: svgOf(shapes, box, true), colour: plain || allLight ? undefined : svgOf(shapes, box, false) };
}

/** The most nearly square part of a lockup: usually its symbol. */
function symbolPart(ids: string[], reading: Reading): string | null {
  const lockup = ids.map((id) => reading.candidates.find((c) => c.id === id)).find((c) => c?.parts?.length);
  if (!lockup?.parts) return null;
  const parts = lockup.parts.map((id) => reading.candidates.find((c) => c.id === id)!).filter(Boolean);
  const ratio = (c: Candidate) => (c.box[2] - c.box[0]) / Math.max(1, c.box[3] - c.box[1]);
  const square = parts.filter((c) => ratio(c) > 0.6 && ratio(c) < 1.6).sort((a, b) => Math.abs(1 - ratio(a)) - Math.abs(1 - ratio(b)));
  return square[0]?.id ?? null;
}

const headingsFor = (weight: number): (typeof HEADINGS)[number] => (weight <= 400 ? 'light' : weight <= 600 ? 'medium' : 'heavy');

export async function applyDecision(
  brandId: string,
  d: Decision,
  reading: Reading,
  bytes: Uint8Array,
  checked: Map<string, GoogleFamily | null>,
  step: (text: string) => void,
  photos: Photo[] = [],
): Promise<Applied> {
  const notes = [...d.notes];
  snapshotBrand(brandId);

  // Logo.
  step('Putting the logo in');
  const logo = await buildLogo(d.logo.primary, reading, bytes);
  if (!logo) throw new Error('The chosen logo could not be taken from the PDF.');
  // A lockup (symbol and wordmark set together) already shows the symbol wherever the logo appears.
  const lockup = d.logo.primary.length > 1 || d.logo.primary.some((id) => !!reading.candidates.find((c) => c.id === id)?.parts?.length);
  replaceLogo(brandId, 'wordmark', logo.mono, logo.colour, lockup);
  let symbol: Applied['logo']['symbol'] = 'kept';
  const ownSymbol = d.logo.symbol?.length ? await buildLogo(d.logo.symbol, reading, bytes) : null;
  const fromLogo = ownSymbol ? null : symbolPart(d.logo.primary, reading);
  const symbolBuilt = ownSymbol ?? (fromLogo ? await buildLogo([fromLogo], reading, bytes) : null);
  if (symbolBuilt) {
    replaceLogo(brandId, 'mark', symbolBuilt.mono, symbolBuilt.colour);
    symbol = ownSymbol ? 'own' : 'from logo';
  }

  // Fonts: the free file for each typeface, or for the alternative standing in for it.
  step('Adding the fonts');
  const fonts: Applied['fonts'] = [];
  const key = (f: string) => f.toLowerCase().replace(/[^a-z0-9]/g, '');
  const metaFor = async (family: string) => (checked.has(key(family)) ? checked.get(key(family))! : findGoogleFont(family));
  const install = async (role: 'sans' | 'display' | 'mono', pick: Decision['fonts']['body']) => {
    const family = pick.substitute?.family ?? pick.family;
    const meta = await metaFor(family);
    const file = meta ? await downloadGoogleFont(meta, pick.weight) : null;
    if (!meta || !file) {
      const current = loadBrand(brandId).fonts[role === 'display' ? 'sans' : role];
      notes.push(`${family} could not be downloaded, so ${current.family} is still used. Upload the ${pick.family} font files under Typography.`);
      fonts.push({ role, family: current.family, named: pick.family, weight: current.weight, page: pick.page, how: 'kept' });
      return false;
    }
    replaceFont(brandId, role, file.buf, meta.family, file.weight);
    fonts.push({
      role,
      family: meta.family,
      ...(pick.substitute ? { named: pick.family } : {}),
      weight: file.weight,
      page: pick.page,
      how: pick.substitute ? 'substitute' : 'downloaded',
    });
    return true;
  };
  await install('sans', d.fonts.body);
  const headlineFamily = d.fonts.headline.substitute?.family ?? d.fonts.headline.family;
  const bodyFamily = d.fonts.body.substitute?.family ?? d.fonts.body.family;
  if (key(headlineFamily) === key(bodyFamily)) {
    if (loadBrand(brandId).fonts.display) removeDisplayFont(brandId);
  } else {
    await install('display', d.fonts.headline);
  }
  const hasDetail = d.fonts.detail ? await install('mono', d.fonts.detail) : false;

  // Palettes, type, deck design, tagline and rules.
  step('Saving colours, type and brand rules');
  const em = (thousandths: number) => Math.round(thousandths) / 1000;
  const type: TypeSettings = {
    headingWeight: d.fonts.headline.weight,
    headingCase: d.type.headingCase === 'capitals' ? 'upper' : 'none',
    headingTracking: em(d.type.headingTracking),
    labelCase: d.type.labelCase === 'capitals' ? 'upper' : 'none',
    labelTracking: em(d.type.labelTracking),
    labelFont: d.type.labelFont === 'detail' && !hasDetail ? 'body' : d.type.labelFont,
  };
  const design = { look: d.design.look, cover: d.design.cover, corners: d.design.corners, headings: headingsFor(d.fonts.headline.weight) };
  setFromGuidelines(brandId, {
    tagline: d.tagline,
    palettes: d.palettes.map((p) => ({
      label: p.label,
      source: `Brand guidelines, page ${p.page}`,
      colours: Object.fromEntries(COLOUR_ROLES.map((r) => [r, p.colours[r]])) as Record<ColourRole, string>,
    })),
    design,
    type,
    guide: d.guide,
  });

  // Photos: each added to the image library, marked with the page it came from.
  const added: Applied['photos'] = [];
  if (d.photos.length) step('Adding the photos');
  for (const pick of d.photos) {
    const photo = photos.find((p) => p.id === pick.id);
    if (!photo) continue;
    if (loadBrand(brandId).images.length >= MAX_IMAGES) {
      notes.push(`The image library is full (${MAX_IMAGES} images), so ${d.photos.length - added.length} photos were not added.`);
      break;
    }
    try {
      const data = addImage(brandId, photo.jpeg, pick.alt, pick.use, `Brand guidelines, page ${photo.page}`);
      added.push({ image: data.images[data.images.length - 1].id, page: photo.page });
    } catch (err) {
      notes.push(`A photo from page ${photo.page} could not be added: ${(err as Error).message}`);
    }
  }

  // Shapes and characters: drawings keep their colours (and shapes get a one-colour version); cut-outs stay pictures.
  const graphics: NonNullable<Applied['graphics']> = [];
  if (d.graphics.length) step('Adding shapes and characters');
  for (const pick of d.graphics) {
    if (loadBrand(brandId).graphics.length >= MAX_GRAPHICS) {
      notes.push(`The graphics library is full (${MAX_GRAPHICS}), so some shapes or characters were not added.`);
      break;
    }
    try {
      const cut = pick.ids.length === 1 ? photos.find((p) => p.id === pick.ids[0] && p.kind === 'cutout') : undefined;
      let page = cut?.page ?? 0;
      let input: Parameters<typeof addGraphic>[1] | null = null;
      if (cut) input = { kind: pick.kind, png: cut.jpeg, alt: pick.alt, use: pick.use };
      else {
        const parts = pick.ids.map((id) => reading.candidates.find((c) => c.id === id)).filter((c): c is Candidate => !!c && c.kind === 'drawing');
        const shapes: Shape[] = [];
        for (const c of parts) for (const sh of c.group ?? []) if (!shapes.includes(sh)) shapes.push(sh);
        if (shapes.length) {
          page = parts[0].page;
          const box = unionBox(shapes);
          input = { kind: pick.kind, svg: svgOf(shapes, box, false), ...(pick.kind === 'shape' ? { mono: svgOf(shapes, box, true) } : {}), alt: pick.alt, use: pick.use };
        }
      }
      if (!input) continue;
      const data = addGraphic(brandId, { ...input, source: `Brand guidelines, page ${page}` });
      const id = data.graphics[data.graphics.length - 1].id;
      if (pick.main && pick.kind === 'shape') updateGraphic(brandId, id, { main: true });
      graphics.push({ id, kind: pick.kind, page, main: false });
    } catch (err) {
      notes.push(`A ${pick.kind} could not be added: ${(err as Error).message}`);
    }
  }
  const mainShape = loadBrand(brandId).brandShape;
  for (const g of graphics) g.main = g.id === mainShape;

  return {
    summary: d.summary,
    graphics,
    photos: added,
    pages: reading.pageCount,
    logo: { page: d.logo.page, why: d.logo.why, colour: !!logo.colour, symbol },
    palettes: d.palettes.map((p) => ({ label: p.label, page: p.page, colours: p.colours })),
    fonts,
    type,
    design: { ...design, why: d.design.why },
    ...(d.tagline ? { tagline: d.tagline } : {}),
    rules: [...d.guide.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1].trim()).slice(0, 16),
    notes,
  };
}
