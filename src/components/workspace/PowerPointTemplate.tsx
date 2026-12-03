'use client';

import { useEffect, useState } from 'react';
import type { Layout } from '@/lib/deck/schema';
import {
  NEEDS_TEXT,
  pictureRoom,
  SLIDE_TYPES,
  type TemplateLayout,
  type TemplateSummary,
} from '@/lib/powerpoint/slide-types';

/** Pieces small enough for the codespace connection, which refuses requests over about 16 MB. */
const PIECE = 8 * 1024 * 1024;
const MAX = 60_000_000;

const COLOURS = { title: '#454b47', text: '#cfd3cd', picture: '#b9cdd6', content: '#e7e9e5' } as const;

/** A small drawing of a layout: where its title, text and picture spaces sit. */
function Sketch({ layout, size }: { layout: TemplateLayout | undefined; size: TemplateSummary['size'] }) {
  return (
    <svg className="ds-ppt-sketch" viewBox={`0 0 ${size.w} ${size.h}`} role="img" aria-label={layout ? `Sketch of the ${layout.name} layout` : 'No layout'}>
      <rect x="0" y="0" width={size.w} height={size.h} fill="#fff" />
      {layout?.spaces.map((s, i) =>
        s.box ? (
          <rect
            key={i}
            x={s.box.x}
            y={s.box.y}
            width={s.box.w}
            height={s.box.h}
            fill={COLOURS[s.kind]}
            stroke={s.kind === 'content' ? '#9aa19c' : 'none'}
            strokeWidth={size.w / 300}
            strokeDasharray={s.kind === 'content' ? `${size.w / 80} ${size.w / 120}` : undefined}
            opacity={0.95}
          />
        ) : null,
      )}
    </svg>
  );
}

/** What the person should know about a match, or nothing when it fits. */
function fitNote(type: Layout, layout: TemplateLayout | undefined): string | null {
  if (!layout) return 'Choose a layout.';
  const info = SLIDE_TYPES.find((t) => t.layout === type)!;
  const hasTitle = layout.spaces.some((s) => s.kind === 'title');
  const textSpaces = layout.spaces.filter((s) => s.kind === 'text' || s.kind === 'content').length;
  if (info.pictureNeeded) {
    const room = pictureRoom(layout, NEEDS_TEXT[type]);
    if (room === 0) return 'No space for a picture here, so the picture will be left out.';
    if (type === 'gallery' && room < 2) return 'Room for one picture only; the others will be left out.';
  }
  if (NEEDS_TEXT[type] && textSpaces === 0) return hasTitle ? 'No text space here, so only the headline will show.' : 'No space for text here.';
  return null;
}

export default function PowerPointTemplate({ brandId, brandName }: { brandId: string; brandName: string }) {
  const [template, setTemplate] = useState<TemplateSummary | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    let live = true;
    setTemplate(undefined);
    fetch(`/api/design/powerpoint?brand=${encodeURIComponent(brandId)}`)
      .then((r) => r.json())
      .then((d: { template?: TemplateSummary | null }) => live && setTemplate(d.template ?? null))
      .catch(() => live && setTemplate(null));
    return () => {
      live = false;
    };
  }, [brandId]);

  async function upload(file: File) {
    setMsg(null);
    setConfirmRemove(false);
    const ext = file.name.toLowerCase().split('.').pop();
    if (ext !== 'potx' && ext !== 'pptx') {
      setMsg({ tone: 'error', text: 'Choose a PowerPoint template: a .potx file, or a .pptx built on the template.' });
      return;
    }
    if (file.size > MAX) {
      setMsg({ tone: 'error', text: 'This template is over 60 MB. Remove large pictures from it and try again.' });
      return;
    }
    const count = Math.max(1, Math.ceil(file.size / PIECE));
    const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
    try {
      for (let i = 0; i < count; i++) {
        setBusy(count > 1 ? `Uploading ${i + 1} of ${count}…` : 'Uploading…');
        const form = new FormData();
        form.set('brand', brandId);
        form.set('upload', id);
        form.set('index', String(i));
        form.set('count', String(count));
        form.set('name', file.name);
        form.set('piece', file.slice(i * PIECE, (i + 1) * PIECE));
        const res = await fetch('/api/design/powerpoint', { method: 'POST', body: form });
        const data = (await res.json().catch(() => ({}))) as { error?: string; template?: TemplateSummary };
        if (!res.ok) throw new Error(data.error ?? 'The template could not be added. Try again.');
        if (data.template) {
          setTemplate(data.template);
          setMsg({ tone: 'ok', text: 'Template added. Each slide type below has been matched to one of its layouts; change any that look wrong.' });
        }
      }
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'The template could not be added. Try again.' });
    } finally {
      setBusy(null);
    }
  }

  async function choose(type: Layout, file: string) {
    if (!template) return;
    const before = template;
    setTemplate({ ...template, mapping: { ...template.mapping, [type]: file } });
    setMsg(null);
    const res = await fetch('/api/design/powerpoint', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ brand: brandId, mapping: { [type]: file } }),
    }).catch(() => null);
    const data = res ? ((await res.json().catch(() => ({}))) as { error?: string; template?: TemplateSummary }) : {};
    if (!res?.ok || !data.template) {
      setTemplate(before);
      setMsg({ tone: 'error', text: data.error ?? 'The change was not saved. Try again.' });
      return;
    }
    setTemplate(data.template);
  }

  async function remove() {
    setBusy('Removing…');
    const res = await fetch(`/api/design/powerpoint?brand=${encodeURIComponent(brandId)}`, { method: 'DELETE' }).catch(() => null);
    setBusy(null);
    setConfirmRemove(false);
    if (!res?.ok) {
      setMsg({ tone: 'error', text: 'The template was not removed. Try again.' });
      return;
    }
    setTemplate(null);
    setMsg({ tone: 'ok', text: 'Template removed.' });
  }

  const fileButton = (label: string) => (
    <label className="btn-quiet ds-file" aria-busy={!!busy} data-disabled={busy ? 'true' : undefined}>
      {busy ?? label}
      <input
        type="file"
        accept=".potx,.pptx,application/vnd.openxmlformats-officedocument.presentationml.template,application/vnd.openxmlformats-officedocument.presentationml.presentation"
        disabled={!!busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) upload(file);
        }}
      />
    </label>
  );

  return (
    <section id="ds-powerpoint" className="ds-sec">
      <h2>PowerPoint template</h2>
      <p className="ds-lede">
        The {brandName} PowerPoint template, as a .potx file or a .pptx built on it. Presentations download as PowerPoint
        on this template: its backgrounds, logo, fonts and colours, with every slide in one of its layouts, ready to edit.
        On screen, presentations keep the deck design above.
      </p>

      {template === undefined ? (
        <p className="ds-note">Loading…</p>
      ) : template === null ? (
        <div className="ds-actions">{fileButton('Upload PowerPoint template')}</div>
      ) : (
        <>
          <p className="ds-ppt-file">
            <b>{template.fileName}</b>
            <span>
              {template.layouts.length} layouts, added{' '}
              {new Date(template.uploadedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
            </span>
          </p>
          <div className="ds-actions">
            {fileButton('Replace template')}
            {confirmRemove ? (
              <span className="ds-ppt-confirm" role="group" aria-label="Remove the template?">
                <span>Remove the template? PowerPoint downloads stop until another is added.</span>
                <button type="button" className="btn-quiet ds-ppt-danger" onClick={remove} disabled={!!busy}>
                  Remove
                </button>
                <button type="button" className="btn-quiet" onClick={() => setConfirmRemove(false)}>
                  Keep it
                </button>
              </span>
            ) : (
              <button type="button" className="btn-quiet" onClick={() => setConfirmRemove(true)} disabled={!!busy}>
                Remove
              </button>
            )}
          </div>
        </>
      )}
      {msg && (
        <p className="ds-msg" data-tone={msg.tone === 'error' ? 'error' : undefined} role={msg.tone === 'error' ? 'alert' : 'status'}>
          {msg.text}
        </p>
      )}

      {template && (
        <>
          <h3 className="ds-ppt-h">Which layout each kind of slide uses</h3>
          <p className="ds-note">
            Matched by reading the layouts&rsquo; names and spaces. Change any that look wrong; changes save straight
            away and apply to every download.
          </p>
          <ul className="ds-ppt-list">
            {SLIDE_TYPES.map((type) => {
              const chosen = template.layouts.find((l) => l.file === template.mapping[type.layout]);
              const note = fitNote(type.layout, chosen);
              const id = `ds-ppt-${type.layout}`;
              return (
                <li key={type.layout} className="ds-ppt-row">
                  <Sketch layout={chosen} size={template.size} />
                  <div className="ds-ppt-what">
                    <label htmlFor={id}>
                      <b>{type.name}</b>
                      <span>{type.text}</span>
                    </label>
                    <select id={id} value={template.mapping[type.layout]} onChange={(e) => choose(type.layout, e.target.value)}>
                      {template.layouts.map((l) => (
                        <option key={l.file} value={l.file}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                    {note && <p className="ds-ppt-warn">{note}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="ds-ppt-key" aria-hidden="true">
            <span>
              <i style={{ background: COLOURS.title }} /> Title
            </span>
            <span>
              <i style={{ background: COLOURS.text }} /> Text
            </span>
            <span>
              <i style={{ background: COLOURS.picture }} /> Picture
            </span>
            <span>
              <i style={{ background: COLOURS.content, outline: '1px dashed #9aa19c' }} /> Text or picture
            </span>
          </p>
          {!template.notes && (
            <p className="ds-note">This template has no notes page, so speaker notes are left out of the download.</p>
          )}
        </>
      )}
    </section>
  );
}
