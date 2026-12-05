/**
 * Preview mode (VOILA_MODE=preview): run Voila as a development server that follows
 * a GitHub branch, so a change shows up about half a minute after it is pushed, with
 * no rebuild and no restart. Started by scripts/start.mjs after the storage disk is set up.
 *
 * Every VOILA_PREVIEW_SECONDS (20 by default) it asks GitHub which version the branch
 * (VOILA_PREVIEW_BRANCH, "preview" by default; "main" when there is none) is on. When it
 * has moved, it downloads that version as one archive, no git needed, and writes the
 * files that differ into the app. Next.js reloads them by itself and the open page
 * updates. New packages or a changed Next.js config restart the server.
 *
 * Brands, knowledge, decks and brand files are never touched: they live on the disk.
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const REPO = process.env.VOILA_REPO || 'Scopeguardai/accesso';
const BRANCH = process.env.VOILA_PREVIEW_BRANCH || 'preview';
const INTERVAL = Math.max(10, Number(process.env.VOILA_PREVIEW_SECONDS) || 20) * 1000;
/** Kept on the storage disk or made on this machine: never replaced from GitHub. */
const KEEP = /^(brands|knowledge|data|public\/brands|node_modules|\.next|\.git)(\/|$)/;
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const log = (msg) => console.log(`[preview] ${msg}`);

/** The commit a branch is on, from GitHub's public list of branches (no API limits, no git). */
export async function branchHead(repo, branch) {
  const res = await fetch(`https://github.com/${repo}.git/info/refs?service=git-upload-pack`, {
    headers: { 'user-agent': 'voila-preview' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const refs = await res.text();
  const name = `refs/heads/${branch}`;
  for (const line of refs.split('\n')) {
    const at = line.indexOf(` ${name}`);
    const end = at + name.length + 1;
    if (at >= 40 && (end === line.length || line[end] === '\0')) return line.slice(at - 40, at);
  }
  return null;
}

/** The files in a .tar archive (GitHub's: one top folder, long names in pax headers). */
export function untar(tar) {
  const files = new Map();
  const text = (b) => b.toString('utf8').replace(/\0.*$/s, '');
  let longName = null;
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const size = parseInt(text(header.subarray(124, 136)).trim() || '0', 8);
    const type = String.fromCharCode(header[156] || 48);
    const body = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      // pax record lines: "<len> key=value\n"
      for (const rec of body.toString('utf8').split('\n')) {
        const m = /^\d+ path=(.*)$/s.exec(rec);
        if (m) longName = m[1];
      }
      continue;
    }
    if (type === 'L') {
      longName = text(body);
      continue;
    }
    if (type === 'g') continue;
    const prefix = text(header.subarray(345, 500));
    const name = longName ?? (prefix ? `${prefix}/` : '') + text(header.subarray(0, 100));
    longName = null;
    if (type !== '0' && type !== '7') continue; // folders, links: nothing to write
    const rel = name.split('/').slice(1).join('/'); // drop "<repo>-<commit>/"
    if (rel) files.set(rel, Buffer.from(body));
  }
  return files;
}

/** Write the files of a version that differ from what is here; remove what the last one had and this one dropped. */
export function applyFiles(root, files, previous = []) {
  const changed = [];
  const safe = (rel) => !rel.split('/').some((s) => s === '..' || s === '') && !path.isAbsolute(rel);
  for (const [rel, data] of files) {
    if (KEEP.test(rel) || !safe(rel)) continue;
    const dest = path.join(root, rel);
    let same = false;
    try {
      same = fs.readFileSync(dest).equals(data);
    } catch {
      /* new file */
    }
    if (same) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.preview-tmp`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, dest); // whole, so the server never reads half a file
    changed.push(rel);
  }
  for (const rel of previous) {
    if (files.has(rel) || KEEP.test(rel) || !safe(rel)) continue;
    fs.rmSync(path.join(root, rel), { force: true });
    changed.push(rel);
  }
  return changed;
}

export async function runPreview({ root, port }) {
  const stateFile = path.join(root, '.preview-version.json');
  const readState = () => {
    try {
      return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    } catch {
      return { commit: null, files: [] };
    }
  };

  let server = null;
  let stopping = false;
  let crashes = 0;

  function start() {
    stopping = false;
    server = spawn(npx, ['next', 'dev', '-p', port, '-H', '0.0.0.0'], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, NODE_ENV: 'development' },
      detached: process.platform !== 'win32',
    });
    const started = Date.now();
    server.on('exit', (code) => {
      if (stopping) return;
      crashes = Date.now() - started > 60_000 ? 1 : crashes + 1;
      if (crashes > 5) {
        log('The server keeps stopping. Giving up so Railway can restart the whole preview.');
        process.exit(code || 1);
      }
      log(`The server stopped (code ${code}). Starting it again…`);
      setTimeout(start, 2000);
    });
  }

  async function stop() {
    if (!server) return;
    stopping = true;
    const pid = server.pid;
    try {
      process.kill(process.platform === 'win32' ? pid : -pid, 'SIGTERM');
    } catch {
      return;
    }
    for (let i = 0; i < 50; i++) {
      try {
        process.kill(process.platform === 'win32' ? pid : -pid, 0);
      } catch {
        return;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    try {
      process.kill(process.platform === 'win32' ? pid : -pid, 'SIGKILL');
    } catch {
      /* gone */
    }
  }

  let busy = false;
  let lastProblem = '';
  async function sync() {
    if (busy) return;
    busy = true;
    try {
      const branch = (await branchHead(REPO, BRANCH)) ? BRANCH : 'main';
      const commit = await branchHead(REPO, branch);
      const state = readState();
      if (!commit || commit === state.commit) return;
      const res = await fetch(`https://codeload.github.com/${REPO}/tar.gz/${commit}`, {
        headers: { 'user-agent': 'voila-preview' },
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) throw new Error(`GitHub answered ${res.status} for the download`);
      const files = untar(gunzipSync(Buffer.from(await res.arrayBuffer())));
      const changed = applyFiles(root, files, state.files);
      fs.writeFileSync(
        stateFile,
        JSON.stringify({ commit, branch, files: [...files.keys()].filter((f) => !KEEP.test(f)) }),
      );
      lastProblem = '';
      log(`Now on ${branch} ${commit.slice(0, 7)} (${changed.length} file${changed.length === 1 ? '' : 's'} changed).`);

      if (server && changed.some((f) => f === 'package.json' || f === 'package-lock.json')) {
        log('New packages are needed. Installing them and restarting…');
        await stop();
        execFileSync(npm, ['install', '--include=dev', '--no-audit', '--no-fund'], { cwd: root, stdio: 'inherit' });
        start();
      } else if (server && changed.some((f) => /^next\.config\./.test(f) || f === 'proxy.ts' || f === 'src/proxy.ts')) {
        log('Settings changed. Restarting…');
        await stop();
        start();
      }
    } catch (err) {
      if (err.message !== lastProblem) log(`Could not check GitHub for changes: ${err.message}. Trying again shortly.`);
      lastProblem = err.message;
    } finally {
      busy = false;
    }
  }

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, async () => {
      await stop();
      process.exit(0);
    });
  }

  log(`Following the ${BRANCH} branch of ${REPO}, checking every ${INTERVAL / 1000} seconds.`);
  await sync();
  start();
  setInterval(sync, INTERVAL);
}
