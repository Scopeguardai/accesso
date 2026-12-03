/**
 * Free font files for the typefaces brand guidelines name. Google Fonts
 * publishes every family it serves, with a METADATA.pb describing its files,
 * in the google/fonts repository on GitHub; that is read directly, so no API
 * key is needed. Fonts there are under open licences (OFL, Apache, UFL) that
 * allow embedding them in presentations.
 */

const RAW = 'https://raw.githubusercontent.com/google/fonts/main';
const LICENCES = ['ofl', 'apache', 'ufl'] as const;
const MAX_FONT = 6_000_000;

export type GoogleFile = { filename: string; style: 'normal' | 'italic'; weight: number };
export type GoogleFamily = {
  family: string;
  dir: string;
  files: GoogleFile[];
  /** The weight axis of the variable font, when there is one. */
  axis: { min: number; max: number } | null;
  category: string;
};

const cache = new Map<string, GoogleFamily | null>();

async function get(url: string, timeoutMs = 10_000): Promise<Response | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
    return res.ok ? res : null;
  } catch {
    return null;
  }
}

/** Parse the parts of METADATA.pb that matter: the family name, its files and its weight axis. */
export function parseMetadata(text: string, dir: string): GoogleFamily | null {
  const family = /^name:\s*"([^"]+)"/m.exec(text)?.[1];
  if (!family) return null;
  const files: GoogleFile[] = [];
  for (const block of text.matchAll(/fonts\s*\{([\s\S]*?)\n\}/g)) {
    const filename = /filename:\s*"([^"]+)"/.exec(block[1])?.[1];
    const style = /style:\s*"([^"]+)"/.exec(block[1])?.[1] === 'italic' ? 'italic' : 'normal';
    const weight = Number(/weight:\s*(\d+)/.exec(block[1])?.[1] ?? 400);
    if (filename && /^[\w.\-[\],]+$/.test(filename)) files.push({ filename, style, weight });
  }
  let axis: GoogleFamily['axis'] = null;
  for (const block of text.matchAll(/axes\s*\{([\s\S]*?)\n\}/g)) {
    if (/tag:\s*"wght"/.test(block[1])) {
      const min = Number(/min_value:\s*([\d.]+)/.exec(block[1])?.[1]);
      const max = Number(/max_value:\s*([\d.]+)/.exec(block[1])?.[1]);
      if (min > 0 && max >= min) axis = { min: Math.round(min), max: Math.round(max) };
    }
  }
  const category = /^category:\s*"([^"]+)"/m.exec(text)?.[1] ?? '';
  return files.length ? { family, dir, files, axis, category } : null;
}

/** The family on Google Fonts under this name, or null when it is not there (or GitHub cannot be reached). */
export async function findGoogleFont(name: string): Promise<GoogleFamily | null> {
  const slug = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!slug || slug.length > 60) return null;
  if (cache.has(slug)) return cache.get(slug)!;
  for (const lic of LICENCES) {
    const res = await get(`${RAW}/${lic}/${slug}/METADATA.pb`);
    if (!res) continue;
    const meta = parseMetadata(await res.text(), `${lic}/${slug}`);
    if (meta && meta.family.toLowerCase().replace(/[^a-z0-9]/g, '') === slug) {
      cache.set(slug, meta);
      return meta;
    }
  }
  cache.set(slug, null);
  return null;
}

/**
 * One file for a role: the variable font when there is one (every weight in one
 * file), otherwise the upright file closest to the weight wanted.
 */
export async function downloadGoogleFont(meta: GoogleFamily, weight: number): Promise<{ buf: Buffer; weight: string; file: string } | null> {
  const upright = meta.files.filter((f) => f.style === 'normal');
  const variable = upright.find((f) => f.filename.includes('['));
  const choices = variable
    ? [variable]
    : [...upright].sort((a, b) => Math.abs(a.weight - weight) - Math.abs(b.weight - weight)).slice(0, 1);
  for (const f of choices) {
    const res = await get(`${RAW}/${meta.dir}/${encodeURIComponent(f.filename)}`, 30_000);
    if (!res) continue;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_FONT) continue;
    const range = f.filename.includes('[') && meta.axis ? `${meta.axis.min} ${meta.axis.max}` : String(f.weight);
    return { buf, weight: range, file: f.filename };
  }
  // A variable font too large to embed: fall back to the closest static weight.
  if (variable) {
    const statics = upright.filter((f) => !f.filename.includes('['));
    if (statics.length) return downloadGoogleFont({ ...meta, files: statics }, weight);
  }
  return null;
}
