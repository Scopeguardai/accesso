import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DesignError, saveType } from '@/lib/brand/design';
import { listBrands } from '@/lib/brand/load';
import { typeSchema } from '@/lib/brand/type';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({ brand: z.string(), type: typeSchema });

/** Save how a brand's headings and labels are set. */
export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Those type settings are not valid.' }, { status: 400 });
  if (!listBrands().includes(parsed.data.brand)) return NextResponse.json({ error: 'That brand no longer exists.' }, { status: 404 });
  try {
    return NextResponse.json(saveType(parsed.data.brand, parsed.data.type));
  } catch (err) {
    if (err instanceof DesignError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
