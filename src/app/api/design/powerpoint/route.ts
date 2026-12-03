import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { listBrands } from '@/lib/brand/load';
import { ROOT } from '@/lib/paths';
import {
  mappingSchema,
  MAX_TEMPLATE,
  readTemplateInfo,
  removeTemplate,
  saveMapping,
  saveTemplate,
  summary,
  TemplateError,
} from '@/lib/powerpoint/template';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * A brand's PowerPoint template: see it, upload it, change which layout each
 * slide type uses, remove it. Uploads arrive in pieces of up to 8 MB, because the
 * connection to a codespace refuses any single request over about 16 MB.
 */

const TMP = path.join(ROOT, 'data', 'uploads-tmp');
const MAX_PIECES = 8;

const fail = (err: unknown) => {
  if (err instanceof TemplateError) return NextResponse.json({ error: err.message }, { status: 400 });
  throw err;
};

const known = (brand: string) => listBrands().includes(brand);

export async function GET(request: Request) {
  const brand = new URL(request.url).searchParams.get('brand') ?? '';
  if (!known(brand)) return NextResponse.json({ error: 'That brand no longer exists.' }, { status: 404 });
  return NextResponse.json({ template: summary(readTemplateInfo(brand)) });
}

function sweep(dir: string) {
  // Pieces of uploads abandoned more than a day ago.
  try {
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      if (f.startsWith('pptx-') && Date.now() - fs.statSync(full).mtimeMs > 86_400_000) fs.rmSync(full, { force: true });
    }
  } catch {
    /* nothing to tidy */
  }
}

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const brand = String(form?.get('brand') ?? '');
  if (!form || !known(brand)) return NextResponse.json({ error: 'That brand no longer exists.' }, { status: 404 });
  const upload = String(form.get('upload') ?? '');
  const index = Number(form.get('index'));
  const count = Number(form.get('count'));
  const name = String(form.get('name') ?? '');
  const piece = form.get('piece');
  if (
    !/^[a-z0-9]{8,32}$/.test(upload) ||
    !Number.isInteger(index) ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > MAX_PIECES ||
    index < 0 ||
    index >= count ||
    !(piece instanceof File)
  ) {
    return NextResponse.json({ error: 'The upload was interrupted. Try again.' }, { status: 400 });
  }
  const dir = path.join(TMP, brand);
  fs.mkdirSync(dir, { recursive: true });
  sweep(dir);
  fs.writeFileSync(path.join(dir, `pptx-${upload}.${index}`), Buffer.from(await piece.arrayBuffer()));
  if (index < count - 1) return NextResponse.json({ received: index + 1 });

  const parts = Array.from({ length: count }, (_, i) => path.join(dir, `pptx-${upload}.${i}`));
  try {
    if (!parts.every((p) => fs.existsSync(p))) {
      return NextResponse.json({ error: 'Part of the file went missing on the way. Try again.' }, { status: 400 });
    }
    const total = parts.reduce((n, p) => n + fs.statSync(p).size, 0);
    if (total > MAX_TEMPLATE) {
      return NextResponse.json({ error: 'This template is over 60 MB. Remove large pictures from it and try again.' }, { status: 400 });
    }
    const bytes = new Uint8Array(Buffer.concat(parts.map((p) => fs.readFileSync(p))));
    return NextResponse.json({ template: summary(saveTemplate(brand, bytes, name)) });
  } catch (err) {
    return fail(err);
  } finally {
    for (const p of parts) fs.rmSync(p, { force: true });
  }
}

const patchSchema = z.object({ brand: z.string(), mapping: mappingSchema });

/** Change which template layout one or more slide types use. */
export async function PATCH(request: Request) {
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 });
  if (!known(parsed.data.brand)) return NextResponse.json({ error: 'That brand no longer exists.' }, { status: 404 });
  try {
    return NextResponse.json({ template: summary(saveMapping(parsed.data.brand, parsed.data.mapping)) });
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(request: Request) {
  const brand = new URL(request.url).searchParams.get('brand') ?? '';
  if (!known(brand)) return NextResponse.json({ error: 'That brand no longer exists.' }, { status: 404 });
  try {
    removeTemplate(brand);
    return NextResponse.json({ template: null });
  } catch (err) {
    return fail(err);
  }
}
