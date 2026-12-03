import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '@/lib/paths';

/**
 * Brand files (logos, fonts, photos) added after the app was built. A built app
 * only serves the files that were in `public` when it was built, so requests for
 * /brands/... that it can't find are sent here (see next.config.ts) and read
 * from disk.
 */

const BRAND_FILES = path.join(ROOT, 'public', 'brands');

const TYPES: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const parts = (await params).path ?? [];
  const type = TYPES[path.extname(parts.at(-1) ?? '').toLowerCase()];
  if (!type || parts.some((p) => !p || p === '.' || p === '..' || /[\\/\0]/.test(p))) {
    return new Response('Not found', { status: 404 });
  }
  const file = path.join(BRAND_FILES, ...parts);
  if (!file.startsWith(BRAND_FILES + path.sep)) return new Response('Not found', { status: 404 });
  try {
    const body = await fs.promises.readFile(file);
    return new Response(new Uint8Array(body), {
      headers: {
        'Content-Type': type,
        'Cache-Control': 'public, max-age=0',
        'X-Content-Type-Options': 'nosniff',
        // An uploaded SVG opened on its own must not be able to run scripts.
        ...(type === 'image/svg+xml' ? { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" } : {}),
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
