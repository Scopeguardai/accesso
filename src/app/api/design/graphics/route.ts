import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AssetError } from '@/lib/brand/assets';
import { addGraphic, DesignError, removeGraphic, updateGraphic } from '@/lib/brand/design';
import { listBrands } from '@/lib/brand/load';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Brand shapes and illustrated characters: add one, change its notes or role, remove it. */

const fail = (err: unknown) => {
  if (err instanceof AssetError || err instanceof DesignError) return NextResponse.json({ error: err.message }, { status: 400 });
  throw err;
};
const kinds = z.enum(['shape', 'character']);

/** Upload: a form with brand, kind, file (SVG or PNG), alt and use. */
export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const brand = String(form?.get('brand') ?? '');
  if (!form || !listBrands().includes(brand)) return NextResponse.json({ error: 'That brand no longer exists.' }, { status: 404 });
  const file = form.get('file');
  const kind = kinds.safeParse(form.get('kind'));
  if (!(file instanceof File) || file.size === 0 || !kind.success) {
    return NextResponse.json({ error: 'Choose an SVG or PNG file and say whether it is a shape or a character.' }, { status: 400 });
  }
  if (file.size > 6_000_000) return NextResponse.json({ error: 'That file is too large. Use one under 6 MB.' }, { status: 400 });
  const buf = Buffer.from(await file.arrayBuffer());
  const isSvg = /\.svg$/i.test(file.name) || buf.subarray(0, 400).toString('utf8').includes('<svg');
  try {
    const svg = isSvg ? buf.toString('utf8') : undefined;
    return NextResponse.json(
      addGraphic(brand, {
        kind: kind.data,
        ...(svg ? { svg } : { png: buf }),
        // An uploaded shape gets a one-colour version by taking its own colours away.
        ...(svg && kind.data === 'shape' ? { mono: svg.replace(/(fill|stroke)="(?!none)[^"]*"/gi, '$1="currentColor"') } : {}),
        alt: String(form.get('alt') ?? ''),
        use: String(form.get('use') ?? ''),
      }),
    );
  } catch (err) {
    return fail(err);
  }
}

const patchSchema = z.object({
  brand: z.string(),
  id: z.string(),
  alt: z.string().optional(),
  use: z.string().optional(),
  kind: kinds.optional(),
  main: z.boolean().optional(),
});

export async function PATCH(request: Request) {
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 });
  const { brand, id, ...change } = parsed.data;
  if (!listBrands().includes(brand)) return NextResponse.json({ error: 'That brand no longer exists.' }, { status: 404 });
  try {
    return NextResponse.json(updateGraphic(brand, id, change));
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(request: Request) {
  const url = new URL(request.url);
  const brand = url.searchParams.get('brand') ?? '';
  if (!listBrands().includes(brand)) return NextResponse.json({ error: 'That brand no longer exists.' }, { status: 404 });
  try {
    return NextResponse.json(removeGraphic(brand, url.searchParams.get('id') ?? ''));
  } catch (err) {
    return fail(err);
  }
}
