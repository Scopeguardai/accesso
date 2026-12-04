import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { BackupError, restoreBackup } from '@/lib/backup';
import { ROOT } from '@/lib/paths';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * A backup arrives in pieces, because some connections (a codespace's, for one)
 * refuse any single request over about 16 MB. Pieces wait in data/uploads-tmp
 * until the last one arrives; then the backup is put together and restored.
 */

const TMP = path.join(ROOT, 'data', 'uploads-tmp', '_backup');
const MAX_PIECES = 150;
const MAX_TOTAL = 1_000_000_000;

function sweep() {
  try {
    for (const f of fs.readdirSync(TMP)) {
      const full = path.join(TMP, f);
      if (Date.now() - fs.statSync(full).mtimeMs > 86_400_000) fs.rmSync(full, { force: true });
    }
  } catch {
    /* nothing to tidy */
  }
}

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const upload = String(form?.get('upload') ?? '');
  const index = Number(form?.get('index'));
  const count = Number(form?.get('count'));
  const piece = form?.get('piece');
  if (
    !form ||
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
  sweep();
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(path.join(TMP, `${upload}.${index}`), Buffer.from(await piece.arrayBuffer()));
  if (index < count - 1) return NextResponse.json({ received: index + 1 });

  const parts = Array.from({ length: count }, (_, i) => path.join(TMP, `${upload}.${i}`));
  try {
    if (!parts.every((p) => fs.existsSync(p))) {
      return NextResponse.json({ error: 'Part of the backup went missing on the way. Try again.' }, { status: 400 });
    }
    const total = parts.reduce((n, p) => n + fs.statSync(p).size, 0);
    if (total > MAX_TOTAL) return NextResponse.json({ error: 'That backup is too large (over 1 GB).' }, { status: 400 });
    const zip = new Uint8Array(Buffer.concat(parts.map((p) => fs.readFileSync(p))));
    return NextResponse.json(restoreBackup(zip));
  } catch (err) {
    if (err instanceof BackupError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  } finally {
    for (const p of parts) fs.rmSync(p, { force: true });
  }
}
