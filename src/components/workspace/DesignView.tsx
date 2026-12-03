'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { cssFontFormat, MAX_IMAGES, MAX_PALETTES } from '@/lib/brand/assets';
import type { ColourRole, DesignData, FontRole } from '@/lib/brand/design';
import type { ImportState } from '@/lib/brand/import';
import { CORNERS, COVERS, HEADINGS, LOOK_INFO, LOOKS, type Design } from '@/lib/brand/looks';
import type { Applied } from '@/lib/brand/guidelines/applied';
import { trackingText } from '@/lib/brand/type';
import BrandFolder from './BrandFolder';
import PowerPointTemplate from './PowerPointTemplate';
import TypeSettings from './TypeSettings';
import Graphics from './Graphics';
import { sendGuidelines } from './folder-upload';
import { useAutosize } from './Composer';
import './design.css';

const ROLES: { role: ColourRole; name: string; hint: string }[] = [
  { role: 'dark', name: 'Dark background', hint: 'Cover, section and closing slides' },
  { role: 'onDark', name: 'Text on dark', hint: 'Headlines and body on the dark background' },
  { role: 'accent', name: 'Accent', hint: 'Highlights, rules and key numbers' },
  { role: 'onAccent', name: 'Text on accent', hint: 'Text that sits on the accent colour' },
  { role: 'light', name: 'Light background', hint: 'Content slides' },
  { role: 'paper', name: 'Paper', hint: 'White panels and cards' },
  { role: 'tint', name: 'Tint', hint: 'Soft blocks behind quotes and stats' },
  { role: 'ink', name: 'Text', hint: 'Body text on light backgrounds' },
  { role: 'muted', name: 'Quiet text', hint: 'Captions, labels and page numbers' },
  { role: 'line', name: 'Lines', hint: 'Dividers and borders' },
];

/** Text and background pairs that must stay readable. */
const PAIRS: { text: ColourRole; on: ColourRole; label: string }[] = [
  { text: 'onDark', on: 'dark', label: 'Text on dark' },
  { text: 'onAccent', on: 'accent', label: 'Text on accent' },
  { text: 'ink', on: 'light', label: 'Text on light' },
  { text: 'ink', on: 'paper', label: 'Text on paper' },
  { text: 'muted', on: 'paper', label: 'Quiet text on paper' },
];

const SECTIONS = [
  ['import', 'From guidelines'],
  ['folder', 'Brand folder'],
  ['details', 'Brand details'],
  ['deck', 'Deck design'],
  ['powerpoint', 'PowerPoint template'],
  ['logo', 'Logo'],
  ['colours', 'Colour palettes'],
  ['type', 'Typography'],
  ['images', 'Images'],
  ['graphics', 'Graphics'],
  ['rules', 'Brand rules'],
  ['briefs', 'Example briefs'],
] as const;

type Draft = Pick<
  DesignData,
  'name' | 'tagline' | 'website' | 'design' | 'defaultPalette' | 'palettes' | 'images' | 'starters' | 'guide'
>;

const isHex = (v: string) => /^#[0-9A-Fa-f]{6}$/.test(v);

function luminance(hex: string) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function draftOf(d: DesignData): Draft {
  return {
    name: d.name,
    tagline: d.tagline,
    website: d.website,
    design: { ...d.design },
    defaultPalette: d.defaultPalette,
    palettes: d.palettes.map((p) => ({ ...p, colours: { ...p.colours } })),
    images: d.images.map((i) => ({ ...i })),
    starters: [...d.starters],
    guide: d.guide.trimEnd(),
  };
}

/** A button that opens the file chooser. The file is handed over as soon as it is chosen. */
function FileButton({
  label,
  accept,
  busy,
  disabled,
  onFile,
}: {
  label: string;
  accept: string;
  busy?: boolean;
  disabled?: boolean;
  onFile: (file: File) => void;
}) {
  return (
    <label className="btn-quiet ds-file" aria-busy={busy} data-disabled={busy || disabled ? 'true' : undefined}>
      {busy ? 'Uploading…' : label}
      <input
        type="file"
        accept={accept}
        disabled={busy || disabled}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onFile(file);
        }}
      />
    </label>
  );
}

/** Sample slides drawn at full slide size and scaled down to fit, so they look as they will on a screen. */
function SlidePreview({ src }: { src: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setScale(el.clientWidth / 1280);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <div className="ds-look-preview" ref={box}>
      <iframe title="Sample slides in this design" src={src} style={{ transform: `scale(${scale})` }} />
    </div>
  );
}

/** "SpaceMono-Regular.ttf" becomes "Space Mono". */
function familyFromFile(name: string) {
  const stem = name.replace(/\.[^.]+$/, '').split(/[-_]/)[0] ?? '';
  return stem.replace(/([a-z])([A-Z])/g, '$1 $2').trim();
}

function weightFromFile(name: string) {
  const n = name.toLowerCase();
  if (/variable|\bvf\b|\[wght\]/.test(n)) return '100 900';
  if (/bold/.test(n)) return '700';
  if (/medium/.test(n)) return '500';
  if (/light/.test(n)) return '300';
  return '400';
}

const decks = (n: number) => (n === 1 ? '1 deck' : `${n} decks`);

/**
 * The brand's design system: what the agent follows when it designs a deck.
 * Colours, image notes, the brand rules and the example briefs are edited on
 * the page and saved together. Logo, font and image files are uploaded or
 * removed one at a time, and those changes are saved straight away.
 */
export default function DesignView({
  design: initial,
  brands,
}: {
  design: DesignData;
  brands: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState<Draft>(() => draftOf(initial));
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ where: string; text: string; tone: 'ok' | 'error' } | null>(null);
  const [fontForm, setFontForm] = useState<{ role: FontRole; file: File; family: string; weight: string } | null>(
    null,
  );
  const [imageForm, setImageForm] = useState<{ file: File; alt: string; use: string } | null>(null);
  const [confirmImage, setConfirmImage] = useState<string | null>(null);
  const [justAdded, setJustAdded] = useState<string | null>(null);
  const [newBrand, setNewBrand] = useState<{ name: string; tagline: string; website: string } | null>(null);
  const [newBrandError, setNewBrandError] = useState('');

  const [imp, setImp] = useState<ImportState>({ status: 'none' });
  const [impUrl, setImpUrl] = useState('');
  const [impError, setImpError] = useState('');
  const [impApplied, setImpApplied] = useState(false);
  const [traced, setTraced] = useState<{ colour: string; mono: string; colours: string[]; notes: string[]; name: string } | null>(null);
  const [tracedAs, setTracedAs] = useState<'colour' | 'mono'>('colour');
  const [impPick, setImpPick] = useState(0);
  const impLogos = imp.status === 'none' || imp.status === 'applied' ? [] : (imp.logos ?? []);
  const impApi = `/api/design/import?brand=${encodeURIComponent(initial.id)}`;

  // Load any proposal waiting for this brand, and keep checking while the guidelines are being read.
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const res = await fetch(impApi, { cache: 'no-store' });
        const data = (await res.json()) as ImportState;
        if (stop) return;
        if (res.ok) setImp(data);
        if (res.ok && data.status === 'working') timer = setTimeout(check, 3000);
      } catch {
        if (!stop) timer = setTimeout(check, 6000);
      }
    };
    if (imp.status === 'none' || imp.status === 'working') check();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
    // Runs on opening the page and again each time a reading starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [impApi, imp.status === 'working']);

  /** Take the design system as the server has it now, replacing what the page shows. */
  const refreshDesign = useCallback(async () => {
    const res = await fetch(`/api/design?brand=${encodeURIComponent(initial.id)}`, { cache: 'no-store' }).catch(() => null);
    if (!res?.ok) return;
    const data = (await res.json()) as DesignData;
    setSaved(data);
    setDraft(draftOf(data));
    setAssetVersion((v) => v + 1);
    router.refresh();
  }, [initial.id, router]);

  // When a reading that was under way has been applied, the page shows the new design system.
  const lastStatus = useRef(imp.status);
  useEffect(() => {
    if (lastStatus.current === 'working' && imp.status === 'applied') void refreshDesign();
    lastStatus.current = imp.status;
  }, [imp.status, refreshDesign]);

  async function undoImport() {
    setBusy('undo');
    setImpError('');
    const res = await fetch(`/api/design/import/undo?brand=${encodeURIComponent(initial.id)}`, { method: 'POST' }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusy(null);
    if (!res?.ok) return setImpError(data.error ?? 'Undo did not work. Try again.');
    setSaved(data as DesignData);
    setDraft(draftOf(data as DesignData));
    setAssetVersion((v) => v + 1);
    setImp({ status: 'none' });
    router.refresh();
  }

  const reloadImport = useCallback(async () => {
    const res = await fetch(impApi, { cache: 'no-store' }).catch(() => null);
    if (res?.ok) setImp(await res.json());
  }, [impApi]);

  async function startImport(fields: { file?: File; url?: string }) {
    setBusy('import');
    setImpError('');
    setImpApplied(false);
    setImpPick(0);
    try {
      setImp(await sendGuidelines(saved.id, fields));
      setImpUrl('');
    } catch (err) {
      setImpError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function dismissImport() {
    const res = await fetch(impApi, { method: 'DELETE' }).catch(() => null);
    if (res?.ok) {
      setImp({ status: 'none' });
      setImpApplied(false);
    }
  }

  /** Turn a PNG or JPG logo into SVG, and show both versions to choose from. */
  async function convertLogo(file: File) {
    if (file.size > 12_000_000) return setNotice({ where: 'trace', text: 'That picture is too large. Use one under 12 MB.', tone: 'error' });
    setBusy('trace');
    setNotice(null);
    setTraced(null);
    try {
      const form = new FormData();
      form.set('file', file);
      const res = await fetch('/api/design/trace', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'That picture could not be converted. Try again.');
      setTraced({ ...data, name: file.name.replace(/\.\w+$/, '') });
      setTracedAs('colour');
    } catch (err) {
      setNotice({ where: 'trace', text: (err as Error).message, tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  function applyTraced(which: 'wordmark' | 'mark') {
    if (!traced) return;
    const file = new File([traced[tracedAs]], `${traced.name}.svg`, { type: 'image/svg+xml' });
    void upload(which, which === 'wordmark' ? 'Wordmark replaced.' : 'Symbol replaced.', { kind: which, file });
  }

  /** Use the logo found on the website. It goes through the same checks as an uploaded logo. */
  function takeFoundLogo(which: 'wordmark' | 'mark') {
    const found = impLogos[impPick];
    if (!found) return;
    const file = new File([found.svg], 'found-logo.svg', { type: 'image/svg+xml' });
    upload(which, which === 'wordmark' ? 'Wordmark replaced.' : 'Symbol replaced.', { kind: which, file });
  }

  /** Put the proposal into the page as unsaved changes, for a person to check and save. */
  function applyImport() {
    if (imp.status !== 'ready') return;
    const { proposal } = imp;
    update((d) => {
      const starterOnly = d.palettes.every((p) => p.source?.startsWith('the starter set'));
      const kept = starterOnly && proposal.palettes.length > 0 ? [] : d.palettes;
      const taken = new Set([...d.palettes, ...saved.palettes].map((p) => p.key));
      const added = proposal.palettes.slice(0, Math.max(0, MAX_PALETTES - kept.length)).map((p) => {
        let n = 1;
        while (taken.has(`guide-${n}`)) n += 1;
        taken.add(`guide-${n}`);
        return { key: `guide-${n}`, label: p.label, colours: { ...p.colours }, usedBy: 0 };
      });
      const palettes = [...kept, ...added];
      return {
        ...d,
        tagline: proposal.tagline || d.tagline,
        palettes,
        defaultPalette: palettes.some((p) => p.key === d.defaultPalette) ? d.defaultPalette : palettes[0].key,
        guide: proposal.guide,
      };
    });
    setImpApplied(true);
  }

  async function createBrand(e: FormEvent) {
    e.preventDefault();
    if (!newBrand) return;
    if (!newBrand.name.trim()) {
      setNewBrandError('Give the brand a name first.');
      return;
    }
    setBusy('new-brand');
    setNewBrandError('');
    try {
      const res = await fetch('/api/brands', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(newBrand),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'The brand could not be created. Try again.');
      window.location.assign(`/design?brand=${encodeURIComponent(data.id)}`);
    } catch (err) {
      setNewBrandError((err as Error).message);
      setBusy(null);
    }
  }
  const [assetVersion, setAssetVersion] = useState(0);
  const guideRef = useAutosize(draft.guide);

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(draftOf(saved)), [draft, saved]);
  const badColours = draft.palettes.some((p) => Object.values(p.colours).some((v) => !isHex(v)));
  const def = draft.palettes.find((p) => p.key === draft.defaultPalette) ?? draft.palettes[0];

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const update = (fn: (d: Draft) => Draft) => {
    setDraft(fn);
    setStatus('idle');
    setError('');
  };

  function setColour(key: string, role: ColourRole, value: string) {
    update((d) => ({
      ...d,
      palettes: d.palettes.map((p) => (p.key === key ? { ...p, colours: { ...p.colours, [role]: value } } : p)),
    }));
  }

  function addPalette() {
    const taken = new Set([...draft.palettes, ...saved.palettes].map((p) => p.key));
    let n = 1;
    while (taken.has(`custom-${n}`)) n += 1;
    const key = `custom-${n}`;
    const base = def;
    setJustAdded(key);
    update((d) => ({
      ...d,
      palettes: [...d.palettes, { key, label: 'New palette', colours: { ...base.colours }, usedBy: 0 }],
    }));
  }

  /** Take the server's logo, fonts and image list after an upload, keeping any unsaved edits on the page. */
  function syncAssets(data: DesignData) {
    setSaved(data);
    setDraft((d) => ({
      ...d,
      images: [
        ...d.images.filter((x) => data.images.some((i) => i.id === x.id)),
        ...data.images.filter((i) => !d.images.some((x) => x.id === i.id)).map((i) => ({ ...i })),
      ],
    }));
    setAssetVersion((v) => v + 1);
    router.refresh();
  }

  async function upload(where: string, done: string, fields: Record<string, string | File>): Promise<boolean> {
    setBusy(where);
    setNotice(null);
    try {
      const form = new FormData();
      form.set('brand', saved.id);
      for (const [k, v] of Object.entries(fields)) form.set(k, v);
      const res = await fetch('/api/design/asset', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? (res.status === 413 ? 'That file is too large to send. Use one under 10 MB.' : 'The upload did not work. Try again.'));
      }
      syncAssets(data);
      setNotice({ where, text: done, tone: 'ok' });
      return true;
    } catch (err) {
      setNotice({ where, text: (err as Error).message, tone: 'error' });
      return false;
    } finally {
      setBusy(null);
    }
  }

  /** What each font is used for, as the slides use it now. */
  function fontUse(role: FontRole): string {
    const hasDisplay = saved.fonts.some((f) => f.role === 'display');
    const labels = saved.type.labelFont;
    if (role === 'display') return 'for headlines and big figures';
    if (role === 'sans') return hasDisplay ? 'for body text' : 'for headlines and body text';
    if (labels === 'headline' || labels === 'body') {
      return `is not used at the moment: labels, captions and page numbers are set in the ${labels === 'headline' && hasDisplay ? 'headline' : 'body'} font (see How type is set)`;
    }
    return 'for small labels, captions and page numbers';
  }

  async function removeHeadlineFont() {
    setBusy('font-display');
    setNotice(null);
    const res = await fetch(`/api/design/asset?brand=${encodeURIComponent(saved.id)}&font=display`, { method: 'DELETE' }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusy(null);
    if (!res?.ok) return setNotice({ where: 'font-sans', text: data.error ?? 'That did not work. Try again.', tone: 'error' });
    syncAssets(data);
    setNotice({ where: 'font-sans', text: 'Headlines now use the body font.', tone: 'ok' });
  }

  async function submitFont(e: FormEvent) {
    e.preventDefault();
    if (!fontForm) return;
    const where = `font-${fontForm.role}`;
    if (!fontForm.family.trim()) {
      setNotice({ where, text: 'Give the font a name first, like Inter.', tone: 'error' });
      return;
    }
    const ok = await upload(where, `${fontForm.family.trim()} is now in use.`, {
      kind: where,
      file: fontForm.file,
      family: fontForm.family,
      weight: fontForm.weight,
    });
    if (ok) setFontForm(null);
  }

  async function submitImage(e: FormEvent) {
    e.preventDefault();
    if (!imageForm) return;
    if (!imageForm.alt.trim()) {
      setNotice({ where: 'image', text: 'Say what the image shows first. The agent chooses images by it.', tone: 'error' });
      return;
    }
    const ok = await upload('image', 'Image added.', {
      kind: 'image',
      file: imageForm.file,
      alt: imageForm.alt,
      use: imageForm.use,
    });
    if (ok) setImageForm(null);
  }

  async function removeImage(id: string) {
    setBusy(`remove-${id}`);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/design/asset?brand=${encodeURIComponent(saved.id)}&image=${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'The image could not be removed. Try again.');
      syncAssets(data);
      setConfirmImage(null);
      setNotice({ where: 'image', text: 'Image removed.', tone: 'ok' });
    } catch (err) {
      setNotice({ where: 'image', text: (err as Error).message, tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  const note = (where: string) =>
    notice?.where === where ? (
      <p className="ds-msg" data-tone={notice.tone} role="status">
        {notice.text}
      </p>
    ) : null;

  const removedInUse = saved.palettes.filter((p) => p.usedBy > 0 && !draft.palettes.some((d) => d.key === p.key));

  async function save() {
    if (badColours) {
      setError('Fix the colours marked in red first. Write them as # and six digits, like #062C3D.');
      return;
    }
    setStatus('saving');
    setError('');
    try {
      const res = await fetch(`/api/design?brand=${encodeURIComponent(saved.id)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: draft.name,
          tagline: draft.tagline,
          website: draft.website,
          design: draft.design,
          defaultPalette: draft.defaultPalette,
          palettes: Object.fromEntries(draft.palettes.map((p) => [p.key, { label: p.label, colours: p.colours }])),
          images: draft.images.map(({ id, alt, use }) => ({ id, alt, use })),
          starters: draft.starters.map((s) => s.trim()).filter(Boolean),
          guide: draft.guide,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'The changes could not be saved. Try again.');
      setSaved(data);
      setDraft(draftOf(data));
      setStatus('saved');
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setStatus('idle');
    }
  }

  const fontFaces = saved.fonts
    .map(
      (f) =>
        `@font-face{font-family:"ds-${f.role}";src:url("${saved.assetBase}/${f.file}${assetVersion ? `?v=${assetVersion}` : ''}") format("${cssFontFormat(f.file)}");font-weight:${f.weight};font-display:swap}`,
    )
    .join('');

  return (
    <div className="ds">
      <style>{fontFaces}</style>
      <nav className="ds-nav" aria-label="Design system sections">
        <p className="ds-nav-title">{saved.name}</p>
        <ul>
          {SECTIONS.map(([id, label]) => (
            <li key={id}>
              <a href={`#ds-${id}`}>{label}</a>
            </li>
          ))}
        </ul>
        <p className="ds-nav-title ds-nav-brands">Also in this design system</p>
        <ul>
          <li>
            <a href={`/design?brand=${saved.id}&tab=styles`}>Presentation styles</a>
          </li>
          <li>
            <a href={`/design?brand=${saved.id}&tab=knowledge`}>Knowledge base</a>
          </li>
        </ul>
        <p className="ds-nav-title ds-nav-brands">Brands</p>
        <ul>
          {brands.map((b) => (
            <li key={b.id}>
              <a href={`/design?brand=${b.id}`} aria-current={b.id === saved.id ? 'page' : undefined}>
                {b.name}
              </a>
            </li>
          ))}
        </ul>
        <button type="button" className="btn-quiet ds-new" onClick={() => setNewBrand({ name: '', tagline: '', website: '' })}>
          New brand
        </button>
      </nav>

      <div className="ds-main">
        <header className="ds-head">
          <h1>{saved.name} design system</h1>
          <p>
            What the agent follows when it designs a {saved.name} deck. Changes apply to every {saved.name} deck,
            including ones already made, the next time they are opened.
          </p>
          <button
            type="button"
            className="btn-quiet ds-new-narrow"
            onClick={() => setNewBrand({ name: '', tagline: '', website: '' })}
          >
            New brand
          </button>
        </header>

        {newBrand && (
          <form className="ds-add ds-add-brand" onSubmit={createBrand} noValidate aria-label="New brand">
            <p className="ds-add-file">New brand</p>
            <label>
              <span>Name</span>
              <input
                value={newBrand.name}
                maxLength={60}
                autoFocus
                onChange={(e) => setNewBrand({ ...newBrand, name: e.target.value })}
              />
            </label>
            <label>
              <span>Tagline (optional)</span>
              <input
                value={newBrand.tagline}
                maxLength={120}
                onChange={(e) => setNewBrand({ ...newBrand, tagline: e.target.value })}
              />
            </label>
            <label>
              <span>Website (optional)</span>
              <input
                value={newBrand.website}
                maxLength={200}
                placeholder="www.example.com"
                onChange={(e) => setNewBrand({ ...newBrand, website: e.target.value })}
              />
            </label>
            {newBrandError && (
              <p className="ds-msg" data-tone="error" role="alert">
                {newBrandError}
              </p>
            )}
            <p className="ds-add-hint">
              It starts with a placeholder logo, starter colours, fonts and rules. You then add the brand&apos;s own.
            </p>
            <div className="ds-add-actions">
              <button type="submit" className="btn-ink" disabled={busy === 'new-brand'}>
                {busy === 'new-brand' ? 'Creating…' : 'Create brand'}
              </button>
              <button type="button" className="btn-quiet" onClick={() => setNewBrand(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}

        {saved.todo.length > 0 && (
          <div className="ds-todo" role="status">
            <p>
              <b>Still to add before making decks</b>
            </p>
            <ul>
              {saved.todo.map((t) => (
                <li key={t.text}>
                  <a href={`#ds-${t.section}`}>{t.text}</a>
                </li>
              ))}
            </ul>
          </div>
        )}

        <section id="ds-import" className="ds-sec">
          <h2>Set up from brand guidelines</h2>
          <p className="ds-lede">
            Upload the guidelines as a PDF, or paste a link to it. The agent reads every page, looks at the logo, colour,
            typography and layout pages, and sets the design system up: the logo exactly as the guidelines present it,
            the colours as written, the fonts (downloaded when they are free), type settings, deck design and brand
            rules. You can undo it in one step. With no guidelines, paste the brand&rsquo;s website instead: the agent
            then proposes colours, fonts and rules for you to check.
          </p>
          {imp.status === 'working' ? (
            <p className="ds-imp-working" role="status">
              <span className="dot" data-status="generating" aria-hidden="true" />
              <span>
                {imp.step ? `${imp.step}…` : `Reading ${imp.source}…`} This takes a few minutes; you can leave this page.
              </span>
            </p>
          ) : (
            <form
              className="ds-imp-form"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                if (!impUrl.trim()) setImpError('Paste a link first, or upload a PDF.');
                else startImport({ url: impUrl.trim() });
              }}
            >
              <FileButton
                label="Upload a PDF"
                accept=".pdf,application/pdf"
                busy={busy === 'import'}
                onFile={(file) => startImport({ file })}
              />
              <span className="ds-imp-or">or</span>
              <input
                value={impUrl}
                onChange={(e) => {
                  setImpUrl(e.target.value);
                  setImpError('');
                }}
                placeholder="Link to the guidelines, or the website"
                aria-label="Link to the guidelines or the website"
                inputMode="url"
              />
              <button type="submit" className="btn-quiet" disabled={busy === 'import'}>
                Read link
              </button>
              {saved.website && !impUrl.trim() && (
                <button
                  type="button"
                  className="btn-quiet ds-imp-site"
                  disabled={busy === 'import'}
                  onClick={() => startImport({ url: saved.website })}
                >
                  Read {saved.website.replace(/^https?:\/\//, '').replace(/\/$/, '')}
                </button>
              )}
            </form>
          )}
          {(impError || imp.status === 'error') && (
            <p className="ds-msg" data-tone="error" role="alert">
              {impError || (imp.status === 'error' ? imp.error : '')}
            </p>
          )}
          {imp.status === 'applied' && <AppliedCard imp={imp} saved={saved} busy={busy === 'undo'} onUndo={undoImport} onClose={dismissImport} />}
          {impLogos.length > 0 && (
            <article className="ds-prop" aria-label="Logos found">
              <p className="ds-prop-head">
                <b>
                  {impLogos.length === 1 ? 'A logo was found' : `${impLogos.length} drawings were found`} in{' '}
                  {imp.status !== 'none' ? imp.source : ''}
                </b>
              </p>
              {impLogos.length > 1 && (
                <p className="ds-prop-hint">
                  These are the drawings found in the {imp.status === 'ready' && imp.kind === 'site' ? 'page' : 'source'},
                  most likely logos first. Some will be icons or outlined text. Pick the one that is the logo, then say
                  what to use it as.
                </p>
              )}
              <div className="ds-found" role="radiogroup" aria-label="Drawings found">
                {impLogos.map((l, i) => (
                  <button
                    key={i}
                    type="button"
                    role="radio"
                    aria-checked={i === impPick}
                    aria-label={`Drawing ${i + 1}, from ${l.from}`}
                    title={`From ${l.from}`}
                    className="ds-found-tile"
                    onClick={() => setImpPick(i)}
                    dangerouslySetInnerHTML={{ __html: l.svg }}
                  />
                ))}
              </div>
              <div className="ds-add-actions">
                <button type="button" className="btn-ink" disabled={busy !== null} onClick={() => takeFoundLogo('wordmark')}>
                  Use as the wordmark
                </button>
                <button type="button" className="btn-quiet" disabled={busy !== null} onClick={() => takeFoundLogo('mark')}>
                  Use as the symbol
                </button>
                <a
                  className="btn-quiet"
                  download={`${saved.id}-logo-${impPick + 1}.svg`}
                  href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(impLogos[impPick]?.svg ?? '')}`}
                >
                  Download SVG
                </a>
                {imp.status !== 'ready' && imp.status !== 'working' && (
                  <button type="button" className="btn-quiet" onClick={dismissImport}>
                    Dismiss
                  </button>
                )}
              </div>
              <p className="ds-prop-hint">
                Each is a vector SVG in one colour, as logos are in presentations. Using one replaces the current
                logo straight away. Only use it if you have the brand&rsquo;s permission.
              </p>
            </article>
          )}
          {imp.status === 'ready' && (
            <article className="ds-prop" aria-label="Proposal from the guidelines">
              <p className="ds-prop-head">
                <b>{imp.kind === 'site' ? 'Worked out from the website' : 'Proposed from'} {imp.source}</b>
              </p>
              {imp.kind === 'site' && (
                <p className="ds-prop-hint">
                  A website shows how a brand looks but does not state its rules, so treat this as a first draft and
                  check it against anything official.
                </p>
              )}
              <p>{imp.proposal.summary}</p>
              {imp.proposal.tagline && (
                <p>
                  <span className="ds-prop-label">Tagline</span> {imp.proposal.tagline}
                </p>
              )}
              {imp.proposal.palettes.length > 0 && (
                <ul className="ds-prop-pals">
                  {imp.proposal.palettes.map((p) => (
                    <li key={p.label + p.where}>
                      <span className="ds-prop-swatches" aria-hidden="true">
                        {(['dark', 'accent', 'light', 'tint', 'ink', 'muted'] as const).map((r) => (
                          <i key={r} style={{ background: p.colours[r] }} />
                        ))}
                      </span>
                      <span>{p.label}</span>
                      <span className="ds-prop-where">{p.where}</span>
                    </li>
                  ))}
                </ul>
              )}
              {(imp.proposal.fonts.headline || imp.proposal.fonts.detail) && (
                <div>
                  <p className="ds-prop-label">{imp.kind === 'site' ? 'Fonts the website uses' : 'Fonts named in the guidelines'}</p>
                  <ul className="ds-prop-list">
                    {imp.proposal.fonts.headline && (
                      <li>
                        <b>{imp.proposal.fonts.headline.family}</b> for headlines. {imp.proposal.fonts.headline.note}
                      </li>
                    )}
                    {imp.proposal.fonts.detail && (
                      <li>
                        <b>{imp.proposal.fonts.detail.family}</b> for details. {imp.proposal.fonts.detail.note}
                      </li>
                    )}
                  </ul>
                  <p className="ds-prop-hint">
                    Font files are not taken automatically. If these differ from the fonts below, upload the files
                    under Typography.
                  </p>
                </div>
              )}
              {imp.proposal.openPoints.length > 0 && (
                <div>
                  <p className="ds-prop-label">Check these</p>
                  <ul className="ds-prop-list">
                    {imp.proposal.openPoints.map((o) => (
                      <li key={o}>{o}</li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="ds-prop-hint">
                Applying puts the tagline, {imp.proposal.palettes.length === 1 ? 'palette' : 'palettes'} and brand
                rules into this page as unsaved changes, replacing the brand rules that are there. Check them, then
                save. {impLogos.length > 0 ? 'Images are not taken automatically' : 'The logo and images are not taken automatically'}:
                add them below.
              </p>
              <div className="ds-add-actions">
                <button type="button" className="btn-ink" onClick={applyImport} disabled={impApplied}>
                  {impApplied ? 'Applied: check and save' : 'Apply to this page'}
                </button>
                <button type="button" className="btn-quiet" onClick={dismissImport}>
                  Dismiss
                </button>
              </div>
            </article>
          )}
        </section>

        <BrandFolder brand={saved.id} onDesign={syncAssets} onProposal={reloadImport} />

        <section id="ds-details" className="ds-sec">
          <h2>Brand details</h2>
          <div className="ds-details">
            <label>
              <span>Name</span>
              <input value={draft.name} maxLength={60} onChange={(e) => update((d) => ({ ...d, name: e.target.value }))} />
            </label>
            <label>
              <span>Tagline</span>
              <input
                value={draft.tagline}
                maxLength={120}
                onChange={(e) => update((d) => ({ ...d, tagline: e.target.value }))}
              />
            </label>
            <label>
              <span>Website</span>
              <input
                value={draft.website}
                maxLength={200}
                onChange={(e) => update((d) => ({ ...d, website: e.target.value }))}
              />
            </label>
          </div>
        </section>

        <section id="ds-deck" className="ds-sec">
          <h2>Deck design</h2>
          <p className="ds-lede">
            How this brand&rsquo;s slides are designed: where the logo sits, how headings are set, how pictures are
            shaped and how the cover is composed. Colours, fonts and logo come from the sections below. The preview
            shows sample slides in the design you pick; it applies to every presentation for this brand once you save.
          </p>
          <div className="ds-looks" role="radiogroup" aria-label="Design">
            {LOOKS.map((look) => (
              <button
                key={look}
                type="button"
                role="radio"
                aria-checked={draft.design.look === look}
                className="ds-look"
                onClick={() => update((d) => ({ ...d, design: { look, ...LOOK_INFO[look].defaults } }))}
              >
                <b>{LOOK_INFO[look].name}</b>
                <span>{LOOK_INFO[look].text}</span>
              </button>
            ))}
          </div>
          <div className="ds-look-opts">
            {(
              [
                ['cover', 'Cover and closing', COVERS, { dark: 'Dark', light: 'Light', accent: 'Accent colour' }],
                ['corners', 'Picture corners', CORNERS, { square: 'Square', soft: 'Soft', round: 'Round' }],
                ['headings', 'Headings', HEADINGS, { light: 'Light', medium: 'Medium', heavy: 'Heavy' }],
              ] as const
            ).map(([key, label, values, names]) => (
              <div key={key} className="ds-look-opt">
                <span id={`ds-opt-${key}`}>{label}</span>
                <div className="seg" role="group" aria-labelledby={`ds-opt-${key}`}>
                  {values.map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={draft.design[key] === v}
                      onClick={() => update((d) => ({ ...d, design: { ...d.design, [key]: v } as Design }))}
                    >
                      {(names as Record<string, string>)[v]}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <SlidePreview
            src={`/design/preview?brand=${encodeURIComponent(saved.id)}&look=${draft.design.look}&cover=${draft.design.cover}&corners=${draft.design.corners}&headings=${draft.design.headings}&palette=${encodeURIComponent(saved.palettes.some((p) => p.key === draft.defaultPalette) ? draft.defaultPalette : saved.defaultPalette)}&v=${assetVersion}`}
          />
          <p className="ds-note">
            Scroll inside the preview to see each kind of slide. It uses the brand&rsquo;s saved colours, fonts and logo.
            {draft.design.cover !== 'dark' && ' A logo in its own colours shows best on a light cover.'}
          </p>
        </section>

        <PowerPointTemplate brandId={saved.id} brandName={saved.name} />

        <section id="ds-logo" className="ds-sec">
          <h2>Logo</h2>
          <div className="ds-logos">
            <figure className="ds-logo">
              <span className="ds-logo-tile" style={{ background: def.colours.paper, color: def.colours.ink }}>
                <span className="ds-logo-word" dangerouslySetInnerHTML={{ __html: saved.logo.wordmarkColour ?? saved.logo.wordmark }} />
              </span>
              <figcaption>{saved.logo.wordmarkColour ? 'Full colour, on light backgrounds' : 'Wordmark on paper'}</figcaption>
            </figure>
            <figure className="ds-logo">
              <span className="ds-logo-tile" style={{ background: def.colours.dark, color: def.colours.onDark }}>
                <span className="ds-logo-word" dangerouslySetInnerHTML={{ __html: saved.logo.wordmark }} />
              </span>
              <figcaption>{saved.logo.wordmarkColour ? 'One colour, on dark backgrounds and photos' : 'Wordmark on dark'}</figcaption>
            </figure>
            <figure className="ds-logo">
              <span className="ds-logo-tile" style={{ background: def.colours.accent, color: def.colours.onAccent }}>
                <span className="ds-logo-mark" dangerouslySetInnerHTML={{ __html: saved.logo.mark }} />
              </span>
              <figcaption>Symbol on accent</figcaption>
            </figure>
          </div>
          <div className="ds-actions">
            <FileButton
              label="Replace wordmark"
              accept=".svg,image/svg+xml"
              busy={busy === 'wordmark'}
              onFile={(file) => upload('wordmark', 'Wordmark replaced.', { kind: 'wordmark', file })}
            />
            <FileButton
              label="Replace symbol"
              accept=".svg,image/svg+xml"
              busy={busy === 'mark'}
              onFile={(file) => upload('mark', 'Symbol replaced.', { kind: 'mark', file })}
            />
          </div>
          {note('wordmark')}
          {note('mark')}
          <p className="ds-note">
            Upload SVG files. A logo with no colour of its own takes its colour from the slide, so one file works on
            every background. Logos taken from brand guidelines keep both versions: full colour on light slides, one
            colour on dark slides and photos. Uploads are saved straight away.
          </p>

          <div className="ds-convert">
            <h3>Only have a PNG or JPG?</h3>
            <p className="ds-note">
              Convert it. The logo&rsquo;s shapes are traced into an SVG, in its own colours and in one colour, and you
              choose which to use. Best with a flat logo on a transparent or plain background.
            </p>
            <div className="ds-actions">
              <FileButton
                label={traced ? 'Convert another picture' : 'Convert a PNG or JPG logo'}
                accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
                busy={busy === 'trace'}
                onFile={convertLogo}
              />
            </div>
            {note('trace')}
            {traced && (
              <article className="ds-prop" aria-label="Converted logo">
                <div className="ds-traced" role="radiogroup" aria-label="Which version to use">
                  {(['colour', 'mono'] as const).map((v) => (
                    <button key={v} type="button" role="radio" aria-checked={tracedAs === v} className="ds-traced-opt" onClick={() => setTracedAs(v)}>
                      <span className="ds-traced-tiles">
                        <span style={{ background: def.colours.paper, color: def.colours.ink }} dangerouslySetInnerHTML={{ __html: traced[v] }} />
                        <span style={{ background: def.colours.dark, color: def.colours.onDark }} dangerouslySetInnerHTML={{ __html: traced[v] }} />
                      </span>
                      <b>{v === 'colour' ? 'In its own colours' : 'In one colour'}</b>
                      <span className="ds-prop-hint">
                        {v === 'colour'
                          ? 'Keeps these colours on every slide, light or dark.'
                          : 'Takes its colour from the slide, so it stays readable on any background.'}
                      </span>
                    </button>
                  ))}
                </div>
                <p className="ds-traced-colours">
                  <span className="ds-prop-label">Colours found</span>
                  {traced.colours.map((c) => (
                    <span key={c}>
                      <i style={{ background: c }} aria-hidden="true" />
                      {c}
                    </span>
                  ))}
                </p>
                {traced.notes.length > 0 && (
                  <ul className="ds-prop-list">
                    {traced.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                )}
                <div className="ds-add-actions">
                  <button type="button" className="btn-ink" disabled={busy !== null} onClick={() => applyTraced('wordmark')}>
                    Use as the wordmark
                  </button>
                  <button type="button" className="btn-quiet" disabled={busy !== null} onClick={() => applyTraced('mark')}>
                    Use as the symbol
                  </button>
                  <a
                    className="btn-quiet"
                    download={`${traced.name}-${tracedAs === 'colour' ? 'colour' : 'one-colour'}.svg`}
                    href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(
                      tracedAs === 'mono' ? traced.mono.replace('currentColor', '#111111') : traced.colour,
                    )}`}
                  >
                    Download SVG
                  </a>
                  <button type="button" className="btn-quiet" onClick={() => setTraced(null)}>
                    Close
                  </button>
                </div>
                <p className="ds-prop-hint">
                  The two tiles show the logo on this brand&rsquo;s light and dark backgrounds. If the coloured version is
                  hard to see on dark, use the one-colour version. A traced logo is close to the original, not identical:
                  if the client has the original SVG, use that.
                </p>
              </article>
            )}
          </div>
        </section>

        <section id="ds-colours" className="ds-sec">
          <h2>Colour palettes</h2>
          <p className="ds-lede">
            Each deck uses one palette. The default is used when a brief doesn&apos;t ask for another.
          </p>
          {draft.palettes.map((p) => {
            const isDefault = p.key === draft.defaultPalette;
            const valid = Object.values(p.colours).every(isHex);
            const weak = valid
              ? PAIRS.map((pair) => ({ ...pair, ratio: contrast(p.colours[pair.text], p.colours[pair.on]) })).filter(
                  (pair) => pair.ratio < 4.5,
                )
              : [];
            return (
              <article key={p.key} className="ds-pal" aria-label={`${p.label} palette`}>
                <div className="ds-pal-head">
                  <label className="ds-pal-name">
                    <span className="sr-only">Palette name</span>
                    <input
                      value={p.label}
                      maxLength={60}
                      autoFocus={p.key === justAdded}
                      onFocus={(e) => p.key === justAdded && e.currentTarget.select()}
                      onChange={(e) =>
                        update((d) => ({
                          ...d,
                          palettes: d.palettes.map((x) => (x.key === p.key ? { ...x, label: e.target.value } : x)),
                        }))
                      }
                    />
                  </label>
                  {isDefault ? (
                    <span className="ds-badge">Default</span>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn-quiet"
                        onClick={() => update((d) => ({ ...d, defaultPalette: p.key }))}
                      >
                        Make default
                      </button>
                      <button
                        type="button"
                        className="btn-quiet"
                        aria-label={`Remove the ${p.label} palette`}
                        onClick={() => update((d) => ({ ...d, palettes: d.palettes.filter((x) => x.key !== p.key) }))}
                      >
                        Remove
                      </button>
                    </>
                  )}
                </div>
                {(p.source || p.usedBy > 0) && (
                  <p className="ds-pal-source">
                    {p.source && <span>From {p.source}</span>}
                    {p.usedBy > 0 && <span>Used by {decks(p.usedBy)}</span>}
                  </p>
                )}

                <div className="ds-pal-body">
                  <div className="ds-swatches">
                    {ROLES.map(({ role, name, hint }) => {
                      const value = p.colours[role];
                      const ok = isHex(value);
                      return (
                        <div key={role} className="ds-sw" data-invalid={ok ? undefined : 'true'}>
                          <input
                            type="color"
                            className="ds-sw-pick"
                            value={ok ? value.toLowerCase() : '#000000'}
                            onChange={(e) => setColour(p.key, role, e.target.value.toUpperCase())}
                            aria-label={`${name} colour picker`}
                          />
                          <div className="ds-sw-text">
                            <span className="ds-sw-name" title={hint}>
                              {name}
                            </span>
                            <input
                              className="ds-sw-hex"
                              value={value}
                              maxLength={7}
                              spellCheck={false}
                              aria-label={`${name}, colour code`}
                              aria-invalid={!ok}
                              onChange={(e) => {
                                const v = e.target.value.trim();
                                setColour(p.key, role, (v.startsWith('#') ? v : `#${v}`).toUpperCase());
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {valid && (
                    <div className="ds-preview" aria-hidden="true">
                      <div
                        className="ds-preview-dark"
                        style={{ background: p.colours.dark, color: p.colours.onDark }}
                      >
                        <span className="ds-preview-kicker" style={{ color: p.colours.accent }}>
                          {saved.tagline}
                        </span>
                        <span className="ds-preview-title">One idea per slide</span>
                      </div>
                      <div
                        className="ds-preview-light"
                        style={{ background: p.colours.light, color: p.colours.ink }}
                      >
                        <span className="ds-preview-num" style={{ background: p.colours.tint }}>
                          <b style={{ color: p.colours.ink }}>42</b>
                          <i style={{ color: p.colours.muted }}>sites</i>
                        </span>
                        <span className="ds-preview-rule" style={{ background: p.colours.accent }} />
                        <span className="ds-preview-body" style={{ borderColor: p.colours.line }}>
                          Body text on the light background
                        </span>
                        <span className="ds-preview-chip" style={{ background: p.colours.accent, color: p.colours.onAccent }}>
                          Accent
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {weak.length > 0 && (
                  <p className="ds-warn">
                    May be hard to read:{' '}
                    {weak.map((w, i) => (
                      <span key={w.label}>
                        {i > 0 && ', '}
                        {w.label.toLowerCase()} ({w.ratio.toFixed(1)}:1)
                      </span>
                    ))}
                    . Aim for at least 4.5:1.
                  </p>
                )}
              </article>
            );
          })}
          {removedInUse.length > 0 && (
            <p className="ds-warn">
              {removedInUse.map((p) => `${p.label} is used by ${decks(p.usedBy)}`).join('. ')}. They switch to the
              default palette when you save.
            </p>
          )}
          <div className="ds-actions">
            <button
              type="button"
              className="btn-quiet"
              onClick={addPalette}
              disabled={draft.palettes.length >= MAX_PALETTES}
            >
              Add a palette
            </button>
            {draft.palettes.length >= MAX_PALETTES && (
              <span className="ds-limit">A brand holds up to {MAX_PALETTES} palettes.</span>
            )}
          </div>
        </section>

        <section id="ds-type" className="ds-sec">
          <h2>Typography</h2>
          <div className="ds-fonts">
            {[
              ...saved.fonts,
              // A headline font being added has no entry yet; its form needs a place.
              ...(fontForm?.role === 'display' && !saved.fonts.some((f) => f.role === 'display')
                ? [{ role: 'display' as const, family: fontForm.family, file: '', weight: fontForm.weight }]
                : []),
            ].map((f) => (
              <div key={f.role} className="ds-font">
                <p className="ds-font-sample" style={{ fontFamily: `"ds-${f.role}", ${f.role === 'mono' ? 'monospace' : 'sans-serif'}` }}>
                  {f.role === 'mono' ? saved.tagline || 'Labels, captions and page numbers' : f.role === 'display' ? saved.name : 'Clarity, sustainability and control'}
                </p>
                <p className="ds-font-meta">
                  <b>{f.family}</b> {fontUse(f.role)}
                </p>
                {fontForm?.role === f.role ? (
                  <form className="ds-add" onSubmit={submitFont} noValidate>
                    <p className="ds-add-file">{fontForm.file.name}</p>
                    <label>
                      <span>Font name</span>
                      <input
                        value={fontForm.family}
                        maxLength={60}
                        autoFocus
                        onChange={(e) => setFontForm({ ...fontForm, family: e.target.value })}
                      />
                    </label>
                    <label>
                      <span>Weight: one number, or a range for a variable font</span>
                      <input
                        value={fontForm.weight}
                        maxLength={7}
                        placeholder="400 or 100 900"
                        onChange={(e) => setFontForm({ ...fontForm, weight: e.target.value })}
                      />
                    </label>
                    <div className="ds-add-actions">
                      <button type="submit" className="btn-ink" disabled={busy === `font-${f.role}`}>
                        {busy === `font-${f.role}` ? 'Uploading…' : 'Use this font'}
                      </button>
                      <button type="button" className="btn-quiet" onClick={() => setFontForm(null)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="ds-actions">
                    <FileButton
                      label="Replace font"
                      accept=".ttf,.otf,.woff,.woff2"
                      onFile={(file) => {
                        setNotice(null);
                        setFontForm({
                          role: f.role,
                          file,
                          family: familyFromFile(file.name),
                          weight: weightFromFile(file.name),
                        });
                      }}
                    />
                    {f.role === 'display' && (
                      <button type="button" className="btn-quiet" onClick={removeHeadlineFont} disabled={busy === 'font-display'}>
                        Use the body font for headlines
                      </button>
                    )}
                    {f.role === 'sans' && !saved.fonts.some((x) => x.role === 'display') && (
                      <FileButton
                        label="Add a separate headline font"
                        accept=".ttf,.otf,.woff,.woff2"
                        onFile={(file) => {
                          setNotice(null);
                          setFontForm({ role: 'display', file, family: familyFromFile(file.name), weight: weightFromFile(file.name) });
                        }}
                      />
                    )}
                  </div>
                )}
                {note(`font-${f.role}`)}
              </div>
            ))}
          </div>
          <TypeSettings data={saved} onSaved={syncAssets} />
          <p className="ds-note">
            Upload a .ttf, .otf, .woff or .woff2 file you have a licence to use. Uploads are saved straight away. How the
            fonts are used is set in the brand rules below.
          </p>
        </section>

        <section id="ds-images" className="ds-sec">
          <h2>Images</h2>
          <p className="ds-lede">The agent picks images by these notes, so say plainly what each shows and when to use it.</p>
          <div className="ds-images">
            {draft.images.map((img) => (
              <figure key={img.id} className="ds-img">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`${saved.assetBase}/${img.file}`} alt={img.alt} loading="lazy" />
                <figcaption>
                  {img.source && (
                    <p className="ds-img-source">
                      From the {img.source.replace(/^Brand guidelines/, 'brand guidelines')}. Check its licence before using it with clients.
                    </p>
                  )}
                  <label>
                    <span>What it shows</span>
                    <input
                      value={img.alt}
                      maxLength={200}
                      onChange={(e) =>
                        update((d) => ({
                          ...d,
                          images: d.images.map((x) => (x.id === img.id ? { ...x, alt: e.target.value } : x)),
                        }))
                      }
                    />
                  </label>
                  <label>
                    <span>When to use it</span>
                    <textarea
                      rows={3}
                      value={img.use}
                      maxLength={300}
                      onChange={(e) =>
                        update((d) => ({
                          ...d,
                          images: d.images.map((x) => (x.id === img.id ? { ...x, use: e.target.value } : x)),
                        }))
                      }
                    />
                  </label>
                  <div className="ds-img-foot">
                    {confirmImage === img.id ? (
                      <>
                        <span>
                          {img.usedBy > 0
                            ? `Used in ${decks(img.usedBy)}. Those slides will show a gap. Remove it?`
                            : 'Remove this image?'}
                        </span>
                        <button
                          type="button"
                          className="btn-danger"
                          onClick={() => removeImage(img.id)}
                          disabled={busy === `remove-${img.id}`}
                        >
                          {busy === `remove-${img.id}` ? 'Removing…' : 'Remove'}
                        </button>
                        <button type="button" className="btn-quiet" onClick={() => setConfirmImage(null)}>
                          Keep
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn-quiet"
                        aria-label={`Remove the image: ${img.alt}`}
                        onClick={() => setConfirmImage(img.id)}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </figcaption>
              </figure>
            ))}
          </div>
          {imageForm ? (
            <form className="ds-add ds-add-image" onSubmit={submitImage} noValidate>
              <p className="ds-add-file">{imageForm.file.name}</p>
              <label>
                <span>What it shows</span>
                <input
                  value={imageForm.alt}
                  maxLength={200}
                  autoFocus
                  placeholder="A waterfall dropping into a fjord"
                  onChange={(e) => setImageForm({ ...imageForm, alt: e.target.value })}
                />
              </label>
              <label>
                <span>When to use it</span>
                <input
                  value={imageForm.use}
                  maxLength={300}
                  placeholder="Covers and section openers"
                  onChange={(e) => setImageForm({ ...imageForm, use: e.target.value })}
                />
              </label>
              <div className="ds-add-actions">
                <button type="submit" className="btn-ink" disabled={busy === 'image'}>
                  {busy === 'image' ? 'Adding…' : 'Add image'}
                </button>
                <button type="button" className="btn-quiet" onClick={() => setImageForm(null)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div className="ds-actions">
              <FileButton
                label="Add an image"
                accept="image/jpeg,image/png,image/webp"
                disabled={saved.images.length >= MAX_IMAGES}
                onFile={(file) => {
                  setNotice(null);
                  setImageForm({ file, alt: '', use: '' });
                }}
              />
              {saved.images.length >= MAX_IMAGES && (
                <span className="ds-limit">The library holds up to {MAX_IMAGES} images.</span>
              )}
            </div>
          )}
          {note('image')}
          <p className="ds-note">JPG, PNG or WebP. Adding and removing images is saved straight away.</p>
        </section>

        <Graphics data={saved} version={assetVersion} onSaved={syncAssets} />

        <section id="ds-rules" className="ds-sec">
          <h2>Brand rules</h2>
          <p className="ds-lede">
            The agent reads these before it designs every deck: voice, typography, colour, layout and imagery. Write
            them as plain rules.
          </p>
          <textarea
            ref={guideRef}
            className="ds-guide"
            value={draft.guide}
            spellCheck
            aria-label="Brand rules"
            onChange={(e) => update((d) => ({ ...d, guide: e.target.value }))}
          />
        </section>

        <section id="ds-briefs" className="ds-sec">
          <h2>Example briefs</h2>
          <p className="ds-lede">Shown on the home page as starting points for a new deck. Up to eight.</p>
          <ol className="ds-briefs">
            {draft.starters.map((s, i) => (
              <li key={i}>
                <textarea
                  rows={2}
                  value={s}
                  maxLength={400}
                  aria-label={`Example brief ${i + 1}`}
                  onChange={(e) =>
                    update((d) => ({ ...d, starters: d.starters.map((x, j) => (j === i ? e.target.value : x)) }))
                  }
                />
                <button
                  type="button"
                  className="btn-quiet"
                  onClick={() => update((d) => ({ ...d, starters: d.starters.filter((_, j) => j !== i) }))}
                >
                  Remove
                </button>
              </li>
            ))}
          </ol>
          {draft.starters.length < 8 && (
            <button
              type="button"
              className="btn-quiet"
              onClick={() => update((d) => ({ ...d, starters: [...d.starters, ''] }))}
            >
              Add an example
            </button>
          )}
        </section>
      </div>

      {(dirty || status === 'saved' || error) && (
        <div className="ds-bar" role="region" aria-label="Save changes">
          <p role="status">
            {error ? <span className="ds-bar-error">{error}</span> : dirty ? 'You have unsaved changes.' : 'Changes saved.'}
          </p>
          {dirty && (
            <div className="ds-bar-actions">
              <button
                type="button"
                className="btn-quiet"
                onClick={() => {
                  setDraft(draftOf(saved));
                  setError('');
                }}
                disabled={status === 'saving'}
              >
                Discard
              </button>
              <button type="button" className="btn-ink" onClick={save} aria-busy={status === 'saving'}>
                {status === 'saving' ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const ROLE_NAME = { display: 'Headlines', sans: 'Body text', mono: 'Details' } as const;
const caseText = (c: string | undefined) => (c === 'upper' ? 'in capitals' : 'as written');

/** What setting the brand up from its guidelines did, with where each part came from. */
function AppliedCard({
  imp,
  saved,
  busy,
  onUndo,
  onClose,
}: {
  imp: Extract<ImportState, { status: 'applied' }>;
  saved: DesignData;
  busy: boolean;
  onUndo: () => void;
  onClose: () => void;
}) {
  const a: Applied = { ...imp.applied, photos: imp.applied.photos ?? [] };
  const hasDisplay = a.fonts.some((f) => f.role === 'display');
  const weight = (w: string) => (w.includes(' ') ? 'every weight' : `weight ${w}`);
  return (
    <article className="ds-prop ds-applied" aria-label="Set up from the guidelines">
      <p className="ds-prop-head">
        <b>Set up from {imp.source}</b> <span className="ds-prop-where">{a.pages} pages read</span>
      </p>
      <p>{a.summary}</p>
      <dl className="ds-applied-list">
        <div>
          <dt>Logo</dt>
          <dd>
            <span className="ds-applied-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: saved.logo.wordmarkColour ?? saved.logo.wordmark }} />
            <span>
              From page {a.logo.page}. {a.logo.why}
              {a.logo.colour ? ' Full colour on light slides; one colour on dark slides and photos.' : ''}
              {a.logo.symbol === 'own' ? ' The symbol is the one the guidelines show on its own.' : a.logo.symbol === 'from logo' ? ' The symbol is taken from the logo.' : ''}
            </span>
          </dd>
        </div>
        <div>
          <dt>Colours</dt>
          <dd>
            <ul className="ds-prop-pals">
              {a.palettes.map((p) => (
                <li key={p.label}>
                  <span className="ds-prop-swatches" aria-hidden="true">
                    {(['dark', 'accent', 'light', 'tint', 'ink', 'muted'] as const).map((r) => (
                      <i key={r} style={{ background: p.colours[r] }} />
                    ))}
                  </span>
                  <span>{p.label}</span>
                  <span className="ds-prop-where">page {p.page}</span>
                </li>
              ))}
            </ul>
          </dd>
        </div>
        <div>
          <dt>Fonts</dt>
          <dd>
            {[...a.fonts].sort((x, y) => ['display', 'sans', 'mono'].indexOf(x.role) - ['display', 'sans', 'mono'].indexOf(y.role)).map((f) => (
              <p key={f.role}>
                {f.role === 'sans' && !hasDisplay ? 'Headlines and body text' : ROLE_NAME[f.role]}: <b>{f.family}</b>
                {f.how === 'downloaded' && `, ${weight(f.weight)}, added from Google Fonts (page ${f.page}).`}
                {f.how === 'substitute' && `, standing in for ${f.named}, which is not free to download. Upload the ${f.named} files under Typography to use it.`}
                {f.how === 'kept' && ` is still used: ${f.named} could not be added. Upload its files under Typography.`}
              </p>
            ))}
          </dd>
        </div>
        <div>
          <dt>Type</dt>
          <dd>
            Headings at weight {a.type.headingWeight}, {caseText(a.type.headingCase)}, letter spacing {trackingText(a.type.headingTracking)}. Labels in the{' '}
            {a.type.labelFont === 'headline' ? 'headline' : a.type.labelFont === 'detail' ? 'detail' : 'body'} font, {caseText(a.type.labelCase)}, letter
            spacing {trackingText(a.type.labelTracking)}.
          </dd>
        </div>
        <div>
          <dt>Deck design</dt>
          <dd>
            {LOOK_INFO[a.design.look].name}, with a {a.design.cover} cover and {a.design.corners} corners. {a.design.why}
          </dd>
        </div>
        {(a.graphics ?? []).length > 0 && (
          <div>
            <dt>Graphics</dt>
            <dd>
              <span className="ds-applied-photos">
                {(a.graphics ?? []).map((g) => {
                  const lib = saved.graphics.find((x) => x.id === g.id);
                  return lib ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={g.id} className="ds-applied-graphic" src={`${saved.assetBase}/${lib.file}`} alt={lib.alt} title={`${lib.alt} (page ${g.page})`} />
                  ) : null;
                })}
              </span>
              <span>
                {(() => {
                  const list = a.graphics ?? [];
                  const shapes = list.filter((g) => g.kind === 'shape').length;
                  const characters = list.length - shapes;
                  const parts = [shapes ? `${shapes} ${shapes === 1 ? 'shape' : 'shapes'}` : '', characters ? `${characters} ${characters === 1 ? 'character' : 'characters'}` : ''].filter(Boolean);
                  const main = list.find((g) => g.main);
                  return `${parts.join(' and ')} added to Graphics.${main ? ` The shape from page ${main.page} now sits on cover, section and closing slides.` : ''}${characters ? ' The agent adds characters to slides where they fit.' : ''}`;
                })()}
              </span>
            </dd>
          </div>
        )}
        <div>
          <dt>Photos</dt>
          <dd>
            {a.photos.length === 0 ? (
              <span>None: the guidelines have no brand photography to take.</span>
            ) : (
              <>
                <span className="ds-applied-photos">
                  {a.photos.map((p) => {
                    const img = saved.images.find((i) => i.id === p.image);
                    return img ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={p.image} src={`${saved.assetBase}/${img.file}`} alt={img.alt} title={`${img.alt} (page ${p.page})`} loading="lazy" />
                    ) : null;
                  })}
                </span>
                <span>
                  {a.photos.length === 1 ? 'One photo' : `${a.photos.length} photos`} added to Images, from{' '}
                  {[...new Set(a.photos.map((p) => p.page))].length === 1 ? 'page' : 'pages'} {[...new Set(a.photos.map((p) => p.page))].join(', ')}, each
                  described for the agent. Photos in guidelines are sometimes licensed only for the guidelines: check before
                  using them with clients.
                </span>
              </>
            )}
          </dd>
        </div>
        {a.tagline && (
          <div>
            <dt>Tagline</dt>
            <dd>{a.tagline}</dd>
          </div>
        )}
        <div>
          <dt>Brand rules</dt>
          <dd>Written from the guidelines{a.rules.length ? `: ${a.rules.join(', ')}` : ''}.</dd>
        </div>
      </dl>
      {a.notes.length > 0 && (
        <div>
          <p className="ds-prop-label">Worth knowing</p>
          <ul className="ds-prop-list">
            {a.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="ds-actions">
        {imp.undo && (
          <button type="button" className="btn-quiet" onClick={onUndo} disabled={busy}>
            {busy ? 'Undoing…' : 'Undo: put the design system back as it was'}
          </button>
        )}
        <button type="button" className="btn-quiet" onClick={onClose} disabled={busy}>
          Close
        </button>
      </div>
      {imp.undo && <p className="ds-prop-hint">Closing keeps these changes; after that they can no longer be undone in one step.</p>}
    </article>
  );
}
