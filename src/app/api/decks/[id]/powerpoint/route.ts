import { NextResponse } from 'next/server';
import { readDeck } from '@/lib/deck/store';
import { buildPowerPoint, TemplateError } from '@/lib/powerpoint/export';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };

/** The presentation as a PowerPoint file, built on its brand's template. */
export async function GET(_request: Request, { params }: Ctx) {
  const { id } = await params;
  const deck = /^[a-z0-9][a-z0-9-]{0,39}$/.test(id) ? readDeck(id) : null;
  if (!deck) return NextResponse.json({ error: 'That presentation no longer exists.' }, { status: 404 });
  try {
    const file = await buildPowerPoint(deck);
    const ascii = file.fileName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
    return new Response(new Blob([file.bytes as Uint8Array<ArrayBuffer>]), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
        'Cache-Control': 'no-store',
        // What was left out, so the screen can say so after the download.
        'X-Voila-Notes': encodeURIComponent(JSON.stringify(file.notes)),
      },
    });
  } catch (err) {
    if (err instanceof TemplateError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
