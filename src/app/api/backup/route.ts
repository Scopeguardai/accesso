import { makeBackup } from '@/lib/backup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Download every brand, with its files, knowledge base and presentations, as one zip. */
export async function GET() {
  const { bytes } = makeBackup();
  const day = new Date().toISOString().slice(0, 10);
  return new Response(bytes as Uint8Array<ArrayBuffer>, {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="voila-backup-${day}.zip"`,
      'content-length': String(bytes.byteLength),
      'cache-control': 'no-store',
    },
  });
}
