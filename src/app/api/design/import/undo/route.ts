import { NextResponse } from 'next/server';
import { designData, DesignError, restoreSnapshot } from '@/lib/brand/design';
import { clearImport, isImporting } from '@/lib/brand/import';
import { listBrands } from '@/lib/brand/load';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Put the design system back as it was before it was set up from guidelines. */
export async function POST(request: Request) {
  const brand = new URL(request.url).searchParams.get('brand') ?? '';
  if (!listBrands().includes(brand)) return NextResponse.json({ error: 'That brand no longer exists.' }, { status: 404 });
  if (isImporting(brand)) return NextResponse.json({ error: 'Wait for the reading to finish first.' }, { status: 409 });
  try {
    restoreSnapshot(brand);
    clearImport(brand);
    return NextResponse.json(designData(brand));
  } catch (err) {
    if (err instanceof DesignError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
