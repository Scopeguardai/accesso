'use client';

import { useEffect, useState } from 'react';
import type { DesignData } from '@/lib/brand/design';

type G = DesignData['graphics'][number];

/** Brand shapes and illustrated characters: see them, describe them, choose the shape slides show. */
export default function Graphics({ data, version, onSaved }: { data: DesignData; version: number; onSaved: (d: DesignData) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ where: string; tone: 'ok' | 'error'; text: string } | null>(null);
  const [notes, setNotes] = useState<Record<string, { alt: string; use: string }>>({});
  const [confirm, setConfirm] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ file: File; kind: 'shape' | 'character'; alt: string; use: string } | null>(null);
  const dark = data.palettes.find((p) => p.key === data.defaultPalette)?.colours ?? data.palettes[0]?.colours;

  useEffect(() => setNotes(Object.fromEntries(data.graphics.map((g) => [g.id, { alt: g.alt, use: g.use }]))), [data.graphics]);

  async function send(where: string, init: RequestInit, done: string) {
    setBusy(where);
    setMsg(null);
    const res = await fetch("/api/design/graphics", init).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setBusy(null);
    if (!res?.ok) {
      setMsg({ where, tone: 'error', text: body.error ?? 'That did not work. Try again.' });
      return false;
    }
    onSaved(body as DesignData);
    setMsg({ where, tone: 'ok', text: done });
    return true;
  }
  const patch = (g: G, change: Record<string, unknown>, done: string) =>
    send(g.id, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ brand: data.id, id: g.id, ...change }) }, done);

  async function remove(g: G) {
    setBusy(g.id);
    const res = await fetch(`/api/design/graphics?brand=${encodeURIComponent(data.id)}&id=${encodeURIComponent(g.id)}`, { method: 'DELETE' }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setBusy(null);
    setConfirm(null);
    if (!res?.ok) return setMsg({ where: g.id, tone: 'error', text: body.error ?? 'It was not removed. Try again.' });
    onSaved(body as DesignData);
  }

  async function add() {
    if (!adding) return;
    if (!adding.alt.trim()) return setMsg({ where: 'add', tone: 'error', text: 'Say what it shows first: the agent chooses characters by it.' });
    const form = new FormData();
    form.set('brand', data.id);
    form.set('file', adding.file);
    form.set('kind', adding.kind);
    form.set('alt', adding.alt);
    form.set('use', adding.use);
    if (await send('add', { method: 'POST', body: form }, adding.kind === 'shape' ? 'Shape added.' : 'Character added.')) setAdding(null);
  }

  const note = (where: string) =>
    msg?.where === where ? (
      <p className="ds-msg" data-tone={msg.tone === 'error' ? 'error' : undefined} role={msg.tone === 'error' ? 'alert' : 'status'}>
        {msg.text}
      </p>
    ) : null;
  const src = (file: string) => `${data.assetBase}/${file}?v=${version}`;

  const card = (g: G) => {
    const n = notes[g.id] ?? { alt: g.alt, use: g.use };
    const changed = n.alt !== g.alt || n.use !== g.use;
    return (
      <li key={g.id} className="ds-graphic" data-main={g.main ? '' : undefined}>
        <div className="ds-graphic-tiles">
          <span className="ds-graphic-tile">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src(g.file)} alt={g.alt} />
          </span>
          {g.kind === 'shape' && g.mono && dark && (
            <span className="ds-graphic-tile" style={{ background: dark.dark }}>
              <span className="ds-graphic-mono" style={{ backgroundColor: dark.accent, maskImage: `url(${src(g.mono)})`, WebkitMaskImage: `url(${src(g.mono)})` }} />
            </span>
          )}
        </div>
        {g.source && <p className="ds-img-source">From the {g.source.replace(/^Brand guidelines/, 'brand guidelines')}.</p>}
        {g.kind === 'shape' ? (
          <p className="ds-graphic-role">
            {g.main ? (
              <>
                <b>On cover, section and closing slides.</b>{' '}
                <button type="button" className="ds-link" disabled={busy === g.id} onClick={() => patch(g, { main: false }, 'The slides no longer show a brand shape.')}>
                  Stop using it
                </button>
              </>
            ) : (
              <button type="button" className="btn-quiet" disabled={busy === g.id} onClick={() => patch(g, { main: true }, 'Cover, section and closing slides now show this shape.')}>
                Use on cover, section and closing slides
              </button>
            )}
          </p>
        ) : (
          <p className="ds-graphic-role">Character{g.usedBy ? `, in ${g.usedBy === 1 ? 'one presentation' : `${g.usedBy} presentations`}` : ''}. The agent adds it to slides where it fits.</p>
        )}
        <label>
          <span>What it shows</span>
          <input value={n.alt} maxLength={200} onChange={(e) => setNotes({ ...notes, [g.id]: { ...n, alt: e.target.value } })} />
        </label>
        <label>
          <span>When to use it</span>
          <textarea rows={2} value={n.use} maxLength={300} onChange={(e) => setNotes({ ...notes, [g.id]: { ...n, use: e.target.value } })} />
        </label>
        <div className="ds-actions">
          {changed && (
            <button type="button" className="btn-ink" disabled={busy === g.id} onClick={() => patch(g, n, 'Notes saved.')}>
              Save notes
            </button>
          )}
          <button
            type="button"
            className="btn-quiet"
            disabled={busy === g.id}
            onClick={() => patch(g, { kind: g.kind === 'shape' ? 'character' : 'shape' }, 'Changed.')}
          >
            {g.kind === 'shape' ? 'It is a character' : 'It is a shape'}
          </button>
          {confirm === g.id ? (
            <>
              <button type="button" className="btn-quiet ds-ppt-danger" disabled={busy === g.id} onClick={() => remove(g)}>
                Remove
              </button>
              <button type="button" className="btn-quiet" onClick={() => setConfirm(null)}>
                Keep it
              </button>
            </>
          ) : (
            <button type="button" className="btn-quiet" onClick={() => setConfirm(g.id)}>
              Remove
            </button>
          )}
        </div>
        {confirm === g.id && g.usedBy > 0 && <p className="ds-prop-hint">Slides that show it will show nothing in its place.</p>}
        {note(g.id)}
      </li>
    );
  };

  const shapes = data.graphics.filter((g) => g.kind === 'shape');
  const characters = data.graphics.filter((g) => g.kind === 'character');
  return (
    <section id="ds-graphics" className="ds-sec">
      <h2>Graphics</h2>
      <p className="ds-lede">
        Brand shapes and illustrated characters. The shape in use sits behind cover, section and closing slides, in its
        own colours on light slides and in the accent colour on dark ones. The agent adds a character to a slide where it
        suits the message, choosing by these notes.
      </p>
      {data.graphics.length === 0 && <p className="ds-note">None yet. Setting the brand up from its guidelines takes them from there, or add them here.</p>}
      {shapes.length > 0 && (
        <>
          <h3 className="ds-ppt-h">Shapes</h3>
          <ul className="ds-graphics">{shapes.map(card)}</ul>
        </>
      )}
      {characters.length > 0 && (
        <>
          <h3 className="ds-ppt-h">Characters</h3>
          <ul className="ds-graphics">{characters.map(card)}</ul>
        </>
      )}
      {adding ? (
        <div className="ds-add ds-graphic-add">
          <p className="ds-add-file">{adding.file.name}</p>
          <label>
            <span>It is</span>
            <select value={adding.kind} onChange={(e) => setAdding({ ...adding, kind: e.target.value as 'shape' | 'character' })}>
              <option value="shape">A brand shape</option>
              <option value="character">An illustrated character</option>
            </select>
          </label>
          <label>
            <span>What it shows</span>
            <input value={adding.alt} maxLength={200} autoFocus onChange={(e) => setAdding({ ...adding, alt: e.target.value })} />
          </label>
          <label>
            <span>When to use it</span>
            <input value={adding.use} maxLength={300} onChange={(e) => setAdding({ ...adding, use: e.target.value })} />
          </label>
          <div className="ds-add-actions">
            <button type="button" className="btn-ink" onClick={add} disabled={busy === 'add'}>
              {busy === 'add' ? 'Adding…' : 'Add it'}
            </button>
            <button type="button" className="btn-quiet" onClick={() => setAdding(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="ds-actions">
          <label className="btn-quiet ds-file">
            Add a shape or character
            <input
              type="file"
              accept=".svg,.png,image/svg+xml,image/png"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) setAdding({ file, kind: 'character', alt: '', use: '' });
              }}
            />
          </label>
        </div>
      )}
      {note('add')}
      <p className="ds-note">Use SVG files, or PNGs with a see-through background. Changes are saved straight away.</p>
    </section>
  );
}
