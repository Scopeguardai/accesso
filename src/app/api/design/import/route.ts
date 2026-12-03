import { after, NextResponse } from 'next/server';
import { runGuidelines } from '@/lib/brand/guidelines/agent';
import { GuidelinesError, readGuidelines } from '@/lib/brand/guidelines/read';
import { beginGuidelines, beginImport, clearImport, isImporting, readImport, runImport } from '@/lib/brand/import';
import { isSearching } from '@/lib/brand/folder-agent';
import { fetchPublic, SourceError, urlText } from '@/lib/brand/import-source';
import { listBrands } from '@/lib/brand/load';
import { readFile, SourceFileError } from '@/lib/brand/sources';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const noBrand = () => NextResponse.json({ error: 'That brand no longer exists.' }, { status: 404 });
const brandParam = (request: Request) => new URL(request.url).searchParams.get('brand') ?? '';

/** Where reading the guidelines has got to: none, working, error, or ready with a proposal. */
export async function GET(request: Request) {
  const brand = brandParam(request);
  return listBrands().includes(brand) ? NextResponse.json(readImport(brand)) : noBrand();
}

/** Start reading guidelines: a form with brand and either file (a PDF) or url. */
export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const brand = String(form?.get('brand') ?? '');
  if (!form || !listBrands().includes(brand)) return noBrand();
  if (isImporting(brand) || isSearching(brand)) {
    return NextResponse.json({ error: 'The agent is already reading material for this brand. Wait for it to finish.' }, { status: 409 });
  }
  const file = form.get('file');
  const url = String(form.get('url') ?? '').trim();
  // A PDF too large to send in one request is sent to the brand folder first, in pieces.
  const folderFile = String(form.get('folderFile') ?? '').trim();
  try {
    // A PDF of guidelines is read page by page and applied straight to the design system.
    let pdf: { bytes: Uint8Array; label: string } | null = null;
    if (file instanceof File && file.size > 0) pdf = { bytes: new Uint8Array(await file.arrayBuffer()), label: file.name.slice(0, 120) };
    else if (folderFile) pdf = { bytes: new Uint8Array(readFile(brand, folderFile)), label: folderFile.split('/').pop()!.slice(0, 120) };
    else if (url) {
      const fetched = await fetchPublic(url, 40_000_000);
      if (fetched.type.includes('pdf') || Buffer.from(fetched.bytes.subarray(0, 5)).toString('latin1') === '%PDF-') {
        pdf = { bytes: fetched.bytes, label: fetched.url.hostname + (fetched.url.pathname.length > 1 ? fetched.url.pathname : '') };
      }
    }
    if (pdf) {
      const reading = await readGuidelines(pdf.bytes);
      if (!beginGuidelines(brand, pdf.label)) {
        return NextResponse.json({ error: 'Guidelines are already being read for this brand.' }, { status: 409 });
      }
      const { bytes, label } = pdf;
      after(() => runGuidelines(brand, label, bytes, reading));
      return NextResponse.json(readImport(brand), { status: 202 });
    }

    // A website: the agent proposes colours, fonts and rules for a person to check.
    const source = url ? await urlText(url) : null;
    if (!source) return NextResponse.json({ error: 'Upload a PDF or paste a link first.' }, { status: 400 });
    if (!beginImport(brand, source)) {
      return NextResponse.json({ error: 'Guidelines are already being read for this brand.' }, { status: 409 });
    }
    after(() => runImport(brand, source));
    return NextResponse.json(readImport(brand), { status: 202 });
  } catch (err) {
    if (err instanceof SourceError || err instanceof SourceFileError || err instanceof GuidelinesError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    throw err;
  }
}

/** Dismiss the proposal or the error; after guidelines were applied, keep the changes for good. */
export async function DELETE(request: Request) {
  const brand = brandParam(request);
  if (!listBrands().includes(brand)) return noBrand();
  if (isImporting(brand)) return NextResponse.json({ error: 'Wait for the reading to finish first.' }, { status: 409 });
  clearImport(brand);
  return NextResponse.json({ status: 'none' });
}
