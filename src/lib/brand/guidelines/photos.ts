import type { Box, Matrix } from '../pdf-graphics';

/**
 * Photographs placed in brand guidelines, taken out at the quality they were
 * placed in (not screenshots of the page). Icons, blank blocks and repeats of
 * the same photo are left out here; the agent then decides which are the
 * brand's own photography and describes them.
 */

export type Photo = {
  id: string;
  /** A photo fills its rectangle; a cut-out has a see-through background (an illustration, a character, a shape). */
  kind: 'photo' | 'cutout';
  page: number;
  /** Where it sits on the page, in points. */
  box: Box;
  /** Its own size, in pixels, as placed in the PDF. */
  width: number;
  height: number;
  /** The picture to keep: JPEG for a photo, PNG (with its see-through background) for a cut-out. */
  jpeg: Buffer;
  thumb: Buffer;
  /** Other pages it is placed on. */
  alsoOn: number[];
  /** Every place it is put, including repeats on other pages. */
  placements: { page: number; box: Box }[];
};

const MAX_PAGES = 80;
const MAX_PHOTOS = 48;
const MAX_SIDE = 2400;

/** A tiny fingerprint of a picture, so the same photo placed twice (or saved twice) is kept once. */
async function fingerprint(sharp: (typeof import('sharp'))['default'], rgba: Buffer, width: number, height: number) {
  const { data } = await sharp(rgba, { raw: { width, height, channels: 4 } })
    .flatten({ background: '#ffffff' })
    .resize(9, 8, { fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let bits = '';
  for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) bits += data[y * 9 + x] > data[y * 9 + x + 1] ? '1' : '0';
  return bits;
}
const distance = (a: string, b: string) => [...a].filter((c, i) => c !== b[i]).length;

export async function extractPhotos(bytes: Uint8Array, pageCount: number, step?: (text: string) => void): Promise<Photo[]> {
  const { extractImages, getDocumentProxy } = await import('unpdf');
  const sharp = (await import('sharp')).default;
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const found: (Photo & { print: string; key: string | null; area: number })[] = [];
  try {
    for (let n = 1; n <= Math.min(pageCount, MAX_PAGES); n += 1) {
      if (n % 5 === 1) step?.(`Collecting photos (page ${n} of ${pageCount})`);
      let images: Awaited<ReturnType<typeof extractImages>>;
      let vt: Matrix;
      try {
        const page = await pdf.getPage(n);
        vt = page.getViewport({ scale: 1 }).transform as Matrix;
        images = await extractImages(pdf, n);
      } catch {
        continue;
      }
      for (const img of images) {
        const { width, height } = img;
        // Icons and small graphics are not photographs.
        if (Math.max(width, height) < 400 || Math.min(width, height) < 150) continue;
        const b = img.bounds;
        const corners = [
          [b.x, b.y],
          [b.x + b.width, b.y + b.height],
        ].map(([x, y]) => [vt[0] * x + vt[2] * y + vt[4], vt[1] * x + vt[3] * y + vt[5]]);
        const box: Box = [
          Math.min(corners[0][0], corners[1][0]),
          Math.min(corners[0][1], corners[1][1]),
          Math.max(corners[0][0], corners[1][0]),
          Math.max(corners[0][1], corners[1][1]),
        ];
        if (Math.max(box[2] - box[0], box[3] - box[1]) < 72) continue;
        const rgba = Buffer.from(img.data as Uint8Array);
        try {
          const raw = { raw: { width, height, channels: 4 as const } };
          // A plain block of colour, or a picture that is nearly all see-through, is not a photo.
          const stats = await sharp(rgba, raw).stats();
          const alpha = stats.channels[3]?.mean ?? 255;
          const spread = Math.max(...stats.channels.slice(0, 3).map((c) => c.stdev));
          if (spread < 10 || alpha < 25) continue;
          const kind: Photo['kind'] = alpha < 235 ? 'cutout' : 'photo';
          const print = await fingerprint(sharp, rgba, width, height);
          const same = found.find((f) => (img.key && f.key === img.key) || distance(f.print, print) <= 4);
          if (same) {
            // The same photo again: keep the larger copy, note the page.
            same.placements.push({ page: n, box });
            if (same.page !== n && !same.alsoOn.includes(n)) same.alsoOn.push(n);
            if (width * height <= same.width * same.height) continue;
          }
          const base = sharp(rgba, raw);
          const sized = base.clone().resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true });
          const jpeg =
            kind === 'photo'
              ? await sized.flatten({ background: '#ffffff' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer()
              : await sized.png({ compressionLevel: 9 }).toBuffer();
          const thumb = await base.clone().flatten({ background: '#ececec' }).resize({ width: 360, height: 270, fit: 'inside' }).jpeg({ quality: 72 }).toBuffer();
          const entry = {
            id: '',
            kind,
            page: n,
            box,
            width,
            height,
            jpeg,
            thumb,
            alsoOn: same?.alsoOn ?? [],
            placements: same?.placements ?? [{ page: n, box }],
            print,
            key: img.key,
            area: width * height,
          };
          if (same) Object.assign(same, { ...entry, page: same.page, box: same.box, alsoOn: same.alsoOn, placements: same.placements });
          else found.push(entry);
        } catch {
          /* a picture that cannot be decoded is skipped */
        }
      }
    }
  } finally {
    await pdf.loadingTask.destroy();
  }
  // In the order they appear, numbered for the agent.
  return found
    .sort((a, b) => b.area - a.area)
    .slice(0, MAX_PHOTOS)
    .sort((a, b) => a.page - b.page || a.box[1] - b.box[1] || a.box[0] - b.box[0])
    .map(({ print: _p, key: _k, area: _a, ...p }) => p)
    .map((p, _i, all) => ({ ...p, id: `${p.kind === 'photo' ? 'PH' : 'CO'}${all.filter((q) => q.kind === p.kind).indexOf(p) + 1}` }));
}

/** A contact sheet: up to twelve photos with their ids, for the agent to look at together. */
export async function contactSheet(photos: Photo[]): Promise<Buffer> {
  const sharp = (await import('sharp')).default;
  const cell = { w: 380, h: 320 };
  const cols = 4;
  const rows = Math.max(1, Math.ceil(photos.length / cols));
  const tiles = await Promise.all(
    photos.map(async (p, i) => {
      const meta = await sharp(p.thumb).metadata();
      const left = (i % cols) * cell.w + Math.round((cell.w - (meta.width ?? 0)) / 2);
      const top = Math.floor(i / cols) * cell.h + 10;
      const label = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${cell.w}" height="34"><rect width="${cell.w}" height="34" fill="#ffffff"/><text x="12" y="23" font-family="DejaVu Sans, Arial, sans-serif" font-size="17" font-weight="700" fill="#111">${p.id}</text><text x="80" y="23" font-family="DejaVu Sans, Arial, sans-serif" font-size="15" fill="#555">page ${p.page}${p.alsoOn.length ? ` (also ${p.alsoOn.join(', ')})` : ''}, ${p.width}×${p.height}</text></svg>`,
      );
      return [
        { input: p.thumb, left, top },
        { input: label, left: (i % cols) * cell.w, top: Math.floor(i / cols) * cell.h + 280 },
      ];
    }),
  );
  return sharp({ create: { width: cols * cell.w, height: rows * cell.h, channels: 3, background: '#e9e9e9' } })
    .composite(tiles.flat())
    .jpeg({ quality: 78 })
    .toBuffer();
}
