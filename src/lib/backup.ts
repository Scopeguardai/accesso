import fs from 'node:fs';
import path from 'node:path';
import { unzipSync, zipSync, type Zippable } from 'fflate';
import { isRunning } from './agent/run';
import { isSearching } from './brand/folder-agent';
import { isImporting } from './brand/import';
import { clearBrandCache, listBrands, loadBrand } from './brand/load';
import { deleteBrand } from './brand/remove';
import { SOURCES_DIR } from './brand/sources';
import { listDecks } from './deck/store';
import { EXAMPLES_DIR } from './knowledge/examples';
import { BRANDS_DIR, DECKS_DIR, KNOWLEDGE_DIR, ROOT, safeId } from './paths';

/**
 * A backup is one zip holding every brand with its files, knowledge base, brand
 * folder and presentations, so the work can be moved to another copy of Voila
 * (from a codespace to Railway, say) or kept safe. Keys and passwords are never in it.
 *
 *   voila-backup.json                      what is inside
 *   brands/<id>/brand/…                    brands/<id> (brand.json, BRAND.md, PowerPoint template)
 *   brands/<id>/public/…                   public/brands/<id> (logo, fonts, photos, graphics)
 *   brands/<id>/knowledge/…                knowledge/<id>
 *   brands/<id>/sources/…                  data/sources/<id> (the client's brand folder)
 *   brands/<id>/examples/…                 data/examples/<id> (example presentations)
 *   brands/<id>/decks/<deck>.json          the brand's presentations
 *   knowledge/<folder>/…                   knowledge folders that belong to no brand
 */

export class BackupError extends Error {}

const PUBLIC_BRANDS = path.join(ROOT, 'public', 'brands');
const MANIFEST = 'voila-backup.json';
/** Restoring more than this at once is refused (a damaged or hostile file could claim far more). */
export const MAX_RESTORE_BYTES = 1_500_000_000;

/** Left out: undo copies and drafts belong to the copy of Voila they were made in. */
const SKIP_IN_BRAND = new Set(['before-guidelines', 'import.json', 'folder.json']);
/** Already compressed, so storing them saves time and memory for nothing lost. */
const STORED = /\.(jpe?g|png|gif|webp|avif|woff2?|zip|pdf|pptx|potx|mp4|mov)$/i;

type Manifest = {
  format: 'voila-backup';
  version: 1;
  createdAt: string;
  brands: { id: string; name: string; decks: number }[];
};

export type BackupSummary = { brands: { id: string; name: string; decks: number }[]; files: number; bytes: number };

function addFolder(into: Zippable, prefix: string, dir: string, skipTop?: Set<string>) {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  const walk = (abs: string, rel: string, top: boolean) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      if (top && skipTop?.has(entry.name)) continue;
      if (entry.name === '.DS_Store') continue;
      const full = path.join(abs, entry.name);
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, name, false);
      else if (entry.isFile()) {
        const data = new Uint8Array(fs.readFileSync(full));
        into[`${prefix}/${name}`] = [data, { level: STORED.test(entry.name) ? 0 : 6 }];
        n++;
      }
    }
  };
  walk(dir, '', true);
  return n;
}

/** Every brand except the starter template, with everything that belongs to it. */
export function makeBackup(): { bytes: Uint8Array; summary: BackupSummary } {
  const files: Zippable = {};
  const brands: Manifest['brands'] = [];
  let count = 0;
  const allDecks = listDecks();
  const ids = listBrands().filter((id) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(id));
  for (const id of ids) {
    let name = id;
    try {
      name = loadBrand(id).name;
    } catch {
      /* a damaged pack is still worth keeping */
    }
    const base = `brands/${id}`;
    count += addFolder(files, `${base}/brand`, path.join(BRANDS_DIR, id), SKIP_IN_BRAND);
    count += addFolder(files, `${base}/public`, path.join(PUBLIC_BRANDS, id));
    count += addFolder(files, `${base}/knowledge`, path.join(KNOWLEDGE_DIR, id));
    count += addFolder(files, `${base}/sources`, path.join(SOURCES_DIR, id));
    count += addFolder(files, `${base}/examples`, path.join(EXAMPLES_DIR, id));
    const decks = allDecks.filter((d) => d.brand === id);
    for (const d of decks) {
      const file = path.join(DECKS_DIR, `${d.id}.json`);
      if (!fs.existsSync(file)) continue;
      files[`${base}/decks/${d.id}.json`] = [new Uint8Array(fs.readFileSync(file)), { level: 6 }];
      count++;
    }
    brands.push({ id, name, decks: decks.length });
  }
  // Knowledge folders of clients that have no brand.
  if (fs.existsSync(KNOWLEDGE_DIR)) {
    for (const entry of fs.readdirSync(KNOWLEDGE_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory() || ids.includes(entry.name) || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(entry.name)) continue;
      count += addFolder(files, `knowledge/${entry.name}`, path.join(KNOWLEDGE_DIR, entry.name));
    }
  }
  const manifest: Manifest = { format: 'voila-backup', version: 1, createdAt: new Date().toISOString(), brands };
  files[MANIFEST] = [new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`), { level: 6 }];
  const bytes = zipSync(files);
  return { bytes, summary: { brands, files: count, bytes: bytes.length } };
}

type Planned = { name: string; to: string };

/** Where a file in the backup goes, or null when it does not belong in a backup. */
function destination(name: string): { to: string; brand?: string; deck?: string; knowledge?: string } | null {
  if (name.includes('\\') || name.startsWith('/') || name.split('/').some((s) => s === '' || s === '.' || s === '..')) return null;
  const parts = name.split('/');
  if (parts[0] === 'brands' && parts.length >= 4) {
    const id = parts[1];
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) return null;
    const rest = parts.slice(3);
    switch (parts[2]) {
      case 'brand':
        if (SKIP_IN_BRAND.has(rest[0])) return null;
        return { to: path.join(BRANDS_DIR, id, ...rest), brand: id };
      case 'public':
        return { to: path.join(PUBLIC_BRANDS, id, ...rest), brand: id };
      case 'knowledge':
        return { to: path.join(KNOWLEDGE_DIR, id, ...rest), brand: id };
      case 'sources':
        return { to: path.join(SOURCES_DIR, id, ...rest), brand: id };
      case 'examples':
        return { to: path.join(EXAMPLES_DIR, id, ...rest), brand: id };
      case 'decks': {
        const m = rest.length === 1 ? /^([a-z0-9][a-z0-9-]{0,39})\.json$/.exec(rest[0]) : null;
        return m ? { to: path.join(DECKS_DIR, rest[0]), brand: id, deck: m[1] } : null;
      }
      default:
        return null;
    }
  }
  if (parts[0] === 'knowledge' && parts.length >= 3 && /^[a-z0-9][a-z0-9-]{0,39}$/.test(parts[1])) {
    return { to: path.join(KNOWLEDGE_DIR, ...parts.slice(1)), knowledge: parts[1] };
  }
  return null;
}

export type RestoreResult = {
  brands: { id: string; name: string; replaced: boolean }[];
  decks: number;
  skipped: string[];
};

/**
 * Put a backup's brands into this copy of Voila. A brand that exists here already
 * is moved to Recently deleted first, so nothing is lost and it can be put back.
 */
export function restoreBackup(zip: Uint8Array): RestoreResult {
  // First only read the list of files: nothing is unpacked yet.
  const listed: { name: string; size: number }[] = [];
  try {
    unzipSync(zip, {
      filter: (f) => {
        listed.push({ name: f.name, size: f.originalSize });
        return false;
      },
    });
  } catch {
    throw new BackupError('That file is not a Voila backup (it could not be opened as a zip).');
  }
  const manifestEntry = listed.find((f) => f.name === MANIFEST);
  if (!manifestEntry) throw new BackupError('That file is not a Voila backup: it has no voila-backup.json inside.');
  const total = listed.reduce((n, f) => n + f.size, 0);
  if (total > MAX_RESTORE_BYTES) throw new BackupError('That backup is too large to restore here (over 1.5 GB unpacked).');

  let manifest: Manifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(unzipSync(zip, { filter: (f) => f.name === MANIFEST })[MANIFEST]));
    if (manifest.format !== 'voila-backup' || !Array.isArray(manifest.brands)) throw new Error();
  } catch {
    throw new BackupError('That backup’s list of contents is damaged, so it cannot be restored.');
  }

  const skipped: string[] = [];
  const plan: Planned[] = [];
  const brandIds = new Set<string>();
  const decks = new Set<string>();
  const knowledgeOnly = new Set<string>();
  for (const f of listed) {
    if (f.name === MANIFEST || f.name.endsWith('/')) continue;
    const dest = destination(f.name);
    if (!dest) {
      skipped.push(f.name);
      continue;
    }
    if (dest.brand) brandIds.add(dest.brand);
    if (dest.deck) decks.add(dest.deck);
    if (dest.knowledge) knowledgeOnly.add(dest.knowledge);
    plan.push({ name: f.name, to: dest.to });
  }
  const ids = [...brandIds].filter((id) => {
    if (plan.some((p) => p.name === `brands/${id}/brand/brand.json`)) return true;
    skipped.push(`brands/${id} (no brand.json)`);
    return false;
  });
  if (!ids.length && !knowledgeOnly.size) throw new BackupError('That backup has no brands in it.');

  // Refuse before changing anything if the agent is busy with one of these brands.
  for (const id of ids) {
    if (isImporting(id) || isSearching(id)) {
      throw new BackupError(`The agent is reading material for ${id}. Wait for it to finish, then restore.`);
    }
    if (listDecks().some((d) => d.brand === id && isRunning(d.id))) {
      throw new BackupError(`The agent is working on one of ${id}’s presentations. Wait for it to finish, then restore.`);
    }
  }

  const existing = new Set(listBrands());
  const result: RestoreResult = { brands: [], decks: 0, skipped };
  const named = new Map(manifest.brands.map((b) => [b.id, String(b.name ?? b.id).slice(0, 80)]));
  for (const id of ids) {
    const replaced = existing.has(safeId(id));
    if (replaced) deleteBrand(id);
    result.brands.push({ id, name: named.get(id) ?? id, replaced });
  }
  // A presentation with the same name that belongs to another brand is left alone.
  const blockedDecks = new Set([...decks].filter((d) => fs.existsSync(path.join(DECKS_DIR, `${d}.json`))));
  // Knowledge folders of clients with no brand are only added, never replaced.
  const blockedKnowledge = new Set([...knowledgeOnly].filter((k) => fs.existsSync(path.join(KNOWLEDGE_DIR, k))));

  const wanted = new Set(ids);
  for (const p of plan) {
    const dest = destination(p.name)!;
    if (dest.brand && !wanted.has(dest.brand)) continue;
    if (dest.deck && blockedDecks.has(dest.deck)) {
      skipped.push(`${p.name} (a presentation with that name exists here)`);
      continue;
    }
    if (dest.knowledge && blockedKnowledge.has(dest.knowledge)) {
      skipped.push(`${p.name} (that knowledge folder exists here)`);
      continue;
    }
    // One file at a time, so a large backup never needs all of its files in memory.
    const data = unzipSync(zip, { filter: (f) => f.name === p.name })[p.name];
    if (!data) continue;
    fs.mkdirSync(path.dirname(p.to), { recursive: true });
    fs.writeFileSync(p.to, data);
    if (dest.deck) result.decks++;
  }
  for (const id of ids) clearBrandCache(id);
  return result;
}
