import type { Box } from '../pdf-graphics';
import type { Candidate } from './read';

/**
 * Pictures of guideline pages for the agent to look at: the page as it prints,
 * with each drawing that could be the logo outlined and labelled with its id.
 */

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);

export async function renderPage(bytes: Uint8Array, page: number, width: number): Promise<Buffer> {
  const { renderPageAsImage } = await import('unpdf');
  // The PDF library may take over the buffer it is given, so it always gets a copy.
  const png = await renderPageAsImage(new Uint8Array(bytes), page, { canvasImport: () => import('@napi-rs/canvas'), width });
  return Buffer.from(png as Uint8Array);
}

/** The page with candidates outlined. Lockups (a symbol with its wordmark) get a thicker outline. */
export async function annotatedPage(bytes: Uint8Array, page: number, pageWidth: number, marks: Candidate[]): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  const width = 1400;
  const png = await renderPage(bytes, page, width);
  const meta = await sharp(png).metadata();
  const s = width / pageWidth;
  const h = meta.height ?? Math.round(width * 0.7);
  const label = Math.max(15, Math.round(width / 70));
  const parts: string[] = [];
  // Smallest first, so a lockup's label sits on top of its parts' labels.
  for (const c of [...marks].sort((a, b) => (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]) - (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]))) {
    const [x0, y0, x1, y1] = c.box.map((v) => v * s) as Box;
    const pad = c.parts ? 7 : 3;
    const colour = c.parts ? '#E6007E' : c.kind === 'picture' ? '#0066FF' : '#FF7A00';
    const text = c.id.replace(/^P\d+-/, '');
    const tw = Math.round(label * 0.62 * text.length + 10);
    const ty = Math.max(0, y0 - pad - label - 6);
    parts.push(
      `<rect x="${x0 - pad}" y="${y0 - pad}" width="${x1 - x0 + pad * 2}" height="${y1 - y0 + pad * 2}" fill="none" stroke="${colour}" stroke-width="${c.parts ? 4 : 2.5}"/>`,
      `<rect x="${x0 - pad}" y="${ty}" width="${tw}" height="${label + 6}" fill="${colour}"/>`,
      `<text x="${x0 - pad + 5}" y="${ty + label + 1}" font-family="DejaVu Sans, Arial, sans-serif" font-weight="700" font-size="${label}" fill="#fff">${esc(text)}</text>`,
    );
  }
  const overlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}">${parts.join('')}</svg>`);
  return sharp(png).flatten({ background: '#ffffff' }).composite([{ input: overlay, top: 0, left: 0 }]).jpeg({ quality: 78 }).toBuffer();
}

/** A logo as it would be used: in its own colours on white, and in one colour on a dark background. */
export async function logoPreview(colourSvg: string, monoSvg: string): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  const render = async (svg: string, bg: string) => {
    const img = await sharp(Buffer.from(svg), { density: 300 }).resize({ height: 170, width: 520, fit: 'inside' }).png().toBuffer();
    const m = await sharp(img).metadata();
    return sharp({ create: { width: 600, height: 240, channels: 3, background: bg } })
      .composite([{ input: img, left: Math.round((600 - (m.width ?? 0)) / 2), top: Math.round((240 - (m.height ?? 0)) / 2) }])
      .png()
      .toBuffer();
  };
  const [a, b] = await Promise.all([render(colourSvg, '#ffffff'), render(monoSvg.replace(/currentColor/g, '#ffffff'), '#1f2327')]);
  return sharp({ create: { width: 1210, height: 240, channels: 3, background: '#cccccc' } })
    .composite([
      { input: a, left: 0, top: 0 },
      { input: b, left: 610, top: 0 },
    ])
    .jpeg({ quality: 82 })
    .toBuffer();
}

/** A picture logo (a PNG placed in the PDF): the page rendered large enough, cut to the picture. */
export async function pictureCrop(bytes: Uint8Array, page: number, pageWidth: number, box: Box): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  const target = Math.min(3600, Math.max(1400, Math.round((1600 / Math.max(1, box[2] - box[0])) * pageWidth)));
  const png = await renderPage(bytes, page, target);
  const s = target / pageWidth;
  const meta = await sharp(png).metadata();
  const left = Math.max(0, Math.floor(box[0] * s));
  const top = Math.max(0, Math.floor(box[1] * s));
  const w = Math.min((meta.width ?? 0) - left, Math.ceil((box[2] - box[0]) * s));
  const h = Math.min((meta.height ?? 0) - top, Math.ceil((box[3] - box[1]) * s));
  return sharp(png).extract({ left, top, width: Math.max(1, w), height: Math.max(1, h) }).flatten({ background: '#ffffff' }).png().toBuffer();
}
