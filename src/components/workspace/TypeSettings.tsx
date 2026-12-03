'use client';

import { useEffect, useState } from 'react';
import type { DesignData } from '@/lib/brand/design';
import type { TypeSettings as Settings } from '@/lib/brand/type';

/** Tracking as designers write it (thousandths of an em), as text for an input. */
const toUnits = (em: number | undefined) => (em === undefined ? '' : String(Math.round(em * 1000)));
const fromUnits = (text: string) => (text.trim() === '' ? undefined : Number(text) / 1000);

type Form = {
  headingWeight: string;
  headingCase: '' | 'none' | 'upper';
  headingTracking: string;
  labelFont: '' | 'headline' | 'body' | 'detail';
  labelCase: '' | 'none' | 'upper';
  labelTracking: string;
};

const formOf = (t: Settings): Form => ({
  headingWeight: t.headingWeight ? String(t.headingWeight) : '',
  headingCase: t.headingCase ?? '',
  headingTracking: toUnits(t.headingTracking),
  labelFont: t.labelFont ?? '',
  labelCase: t.labelCase ?? '',
  labelTracking: toUnits(t.labelTracking),
});

function settingsOf(f: Form): Settings | string {
  const out: Settings = {};
  if (f.headingWeight) out.headingWeight = Number(f.headingWeight);
  if (f.headingCase) out.headingCase = f.headingCase;
  if (f.labelFont) out.labelFont = f.labelFont;
  if (f.labelCase) out.labelCase = f.labelCase;
  for (const key of ['headingTracking', 'labelTracking'] as const) {
    const v = fromUnits(f[key]);
    if (v === undefined) continue;
    if (!Number.isFinite(v)) return 'Write letter spacing as a whole number, like -10 or 120.';
    out[key] = v;
  }
  if ((out.headingTracking ?? 0) < -0.1 || (out.headingTracking ?? 0) > 0.3) return 'Keep heading spacing between -100 and 300.';
  if ((out.labelTracking ?? 0) < -0.05 || (out.labelTracking ?? 0) > 0.5) return 'Keep label spacing between -50 and 500.';
  return out;
}

export default function TypeSettings({ data, onSaved }: { data: DesignData; onSaved: (d: DesignData) => void }) {
  const [form, setForm] = useState<Form>(() => formOf(data.type));
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setForm(formOf(data.type)), [data.type]);
  const changed = JSON.stringify(form) !== JSON.stringify(formOf(data.type));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setMsg(null);
  };

  async function save(next: Settings) {
    setBusy(true);
    setMsg(null);
    const res = await fetch('/api/design/type', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ brand: data.id, type: next }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) {
      setMsg({ tone: 'error', text: body.error ?? 'The type settings were not saved. Try again.' });
      return;
    }
    onSaved(body as DesignData);
    setMsg({ tone: 'ok', text: 'Type settings saved.' });
  }

  const hasDisplay = data.fonts.some((f) => f.role === 'display');
  const hasSettings = Object.keys(data.type).length > 0;

  return (
    <form
      className="ds-typeset"
      onSubmit={(e) => {
        e.preventDefault();
        const next = settingsOf(form);
        if (typeof next === 'string') setMsg({ tone: 'error', text: next });
        else void save(next);
      }}
    >
      <h3>How type is set</h3>
      <p className="ds-note">Left on the deck design, the look chosen above decides. Letter spacing is in thousandths of an em, as designers write it: -10 is slightly tighter, 120 is spaced out.</p>
      <fieldset>
        <legend>Headings</legend>
        <label>
          <span>Weight</span>
          <select value={form.headingWeight} onChange={(e) => set('headingWeight', e.target.value)}>
            <option value="">Deck design decides</option>
            {[300, 400, 500, 600, 700, 800, 900].map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Capitals</span>
          <select value={form.headingCase} onChange={(e) => set('headingCase', e.target.value as Form['headingCase'])}>
            <option value="">Deck design decides</option>
            <option value="none">As written</option>
            <option value="upper">All capitals</option>
          </select>
        </label>
        <label>
          <span>Letter spacing</span>
          <input inputMode="numeric" placeholder="Deck design" value={form.headingTracking} onChange={(e) => set('headingTracking', e.target.value)} />
        </label>
      </fieldset>
      <fieldset>
        <legend>Labels and page numbers</legend>
        <label>
          <span>Font</span>
          <select value={form.labelFont} onChange={(e) => set('labelFont', e.target.value as Form['labelFont'])}>
            <option value="">Deck design decides</option>
            <option value="detail">Detail font</option>
            <option value="body">Body font</option>
            <option value="headline">{hasDisplay ? 'Headline font' : 'Body font (no separate headline font)'}</option>
          </select>
        </label>
        <label>
          <span>Capitals</span>
          <select value={form.labelCase} onChange={(e) => set('labelCase', e.target.value as Form['labelCase'])}>
            <option value="">Deck design decides</option>
            <option value="none">As written</option>
            <option value="upper">All capitals</option>
          </select>
        </label>
        <label>
          <span>Letter spacing</span>
          <input inputMode="numeric" placeholder="Deck design" value={form.labelTracking} onChange={(e) => set('labelTracking', e.target.value)} />
        </label>
      </fieldset>
      <div className="ds-actions">
        <button type="submit" className="btn-ink" disabled={busy || !changed}>
          {busy ? 'Saving…' : 'Save type settings'}
        </button>
        {hasSettings && (
          <button type="button" className="btn-quiet" disabled={busy} onClick={() => save({})}>
            Leave it all to the deck design
          </button>
        )}
      </div>
      {msg && (
        <p className="ds-msg" data-tone={msg.tone === 'error' ? 'error' : undefined} role={msg.tone === 'error' ? 'alert' : 'status'}>
          {msg.text}
        </p>
      )}
    </form>
  );
}
