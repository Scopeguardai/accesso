#!/usr/bin/env node
/**
 * `npm start`: run the built app on a server (Railway or anywhere else).
 *
 * Hosting services usually throw away anything written inside the app's own
 * folder when they restart or redeploy it. When a storage disk is attached
 * (Railway sets RAILWAY_VOLUME_MOUNT_PATH; elsewhere set VOILA_DATA_DIR), the
 * brands, knowledge, decks, uploads and brand files are kept on that disk and
 * the app's folders point to it. The first start copies in what ships with the
 * app (the starter brand, Fossefall, the sample deck).
 *
 * On a server the team password is required: without it anyone who found the
 * address could use the app, and the Anthropic key with it.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.env.ACCESSO_ROOT ?? process.cwd();
const STORE = process.env.VOILA_DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || '';
const KEPT = ['brands', 'knowledge', 'data', 'public/brands'];
// Shipped with the app and updated with it, so refreshed on the disk at every start.
const REFRESHED = ['brands/_starter', 'knowledge/README.md'];

const log = (msg) => console.log(`[voila] ${msg}`);

if (!process.env.ACCESSO_PASSWORD?.trim()) {
  console.error(
    '[voila] ACCESSO_PASSWORD is not set. Add it as a variable on the server (the team password), then redeploy.',
  );
  process.exit(1);
}
if (!process.env.ANTHROPIC_API_KEY?.trim()) {
  log('ANTHROPIC_API_KEY is not set: the app will open, but the agent cannot design anything until it is added.');
}

if (STORE) {
  for (const rel of KEPT) {
    const inApp = path.join(ROOT, rel);
    const onDisk = path.join(STORE, rel);
    const isLink = fs.lstatSync(inApp, { throwIfNoEntry: false })?.isSymbolicLink();
    if (isLink) continue; // Already pointed at the disk by an earlier start in this container.

    if (!fs.existsSync(onDisk)) {
      fs.mkdirSync(path.dirname(onDisk), { recursive: true });
      if (fs.existsSync(inApp)) fs.cpSync(inApp, onDisk, { recursive: true });
      else fs.mkdirSync(onDisk, { recursive: true });
      log(`Set up ${rel} on the storage disk.`);
    }
    for (const shipped of REFRESHED.filter((r) => r.startsWith(`${rel}/`))) {
      const from = path.join(ROOT, shipped);
      if (fs.existsSync(from)) fs.cpSync(from, path.join(STORE, shipped), { recursive: true, force: true });
    }
    fs.rmSync(inApp, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(inApp), { recursive: true });
    fs.symlinkSync(onDisk, inApp, 'dir');
  }
  log(`Keeping brands, decks and uploads on ${STORE}.`);
} else {
  log('No storage disk attached: brands and decks made here are lost when the server restarts.');
}

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const port = process.env.PORT || '3000';
if (process.env.VOILA_MODE === 'preview') {
  // A preview copy: follows a GitHub branch and shows changes within half a minute (scripts/preview.mjs).
  const { runPreview } = await import('./preview.mjs');
  await runPreview({ root: ROOT, port });
} else {
  const server = spawn(npx, ['next', 'start', '-p', port, '-H', '0.0.0.0'], { cwd: ROOT, stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));
  server.on('exit', (code) => process.exit(code ?? 0));
}
