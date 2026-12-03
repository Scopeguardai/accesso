/**
 * Checks everything that does not need the model: the brand pack, the sample
 * deck, knowledge search and the agent's tools. Run with `npm test`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDeckTools } from '../src/lib/agent/deck-tools';
import { systemPrompt } from '../src/lib/agent/prompt';
import { passwordMatches, passwordSet, safeNext, sessionToken, validSession } from '../src/lib/auth';
import { AssetError, fontFormat, imageInfo, sanitizeSvg } from '../src/lib/brand/assets';
import { createBrand, newBrandSchema } from '../src/lib/brand/create';
import { designData, saveLook } from '../src/lib/brand/design';
import { LOOK_INFO, LOOKS, resolveDesign } from '../src/lib/brand/looks';
import { deleteBrand, listTrash, restoreBrand, TRASH_DIR } from '../src/lib/brand/remove';
import { addFiles, clearFiles, documentText, fontNames, fontWeight, listFiles, previewImage, readFile, SOURCES_DIR } from '../src/lib/brand/sources';
import { cleanPath } from '../src/lib/brand/source-types';
import { traceLogo } from '../src/lib/brand/trace';
import { clearExamples, listExamples, readExample, saveExample, slideImage } from '../src/lib/knowledge/examples';
import { proposalSchema, readImport } from '../src/lib/brand/import';
import { pdfGraphics } from '../src/lib/brand/pdf-graphics';
import { checkPublicUrl, cssColours, htmlToText, pdfText, siteFromHtml, SourceError } from '../src/lib/brand/import-source';
import { imageFor, listBrands, loadBrand } from '../src/lib/brand/load';
import { briefSchema, LAYOUTS } from '../src/lib/deck/schema';
import { readDeck, writeDeck } from '../src/lib/deck/store';
import { listKnowledge, readKnowledge, searchKnowledge } from '../src/lib/knowledge/search';
import { parseEntry, serializeEntry } from '../src/lib/knowledge/format';
import { createStyle, deleteStyle, listStyles, styleGuidance, styleInputSchema, updateStyle } from '../src/lib/knowledge/styles';
import { createEntry, deleteEntry, EntryNotFound, entryInputSchema, entryUsage, updateEntry } from '../src/lib/knowledge/write';
import { DECKS_DIR, KNOWLEDGE_DIR, ROOT } from '../src/lib/paths';
import { buildPowerPoint } from '../src/lib/powerpoint/export';
import { analyse, matchLayouts, readTemplateInfo, removeTemplate, saveMapping, saveTemplate } from '../src/lib/powerpoint/template';
import { readPackage } from '../src/lib/powerpoint/ooxml';
import { checkDecision } from '../src/lib/brand/guidelines/agent';
import { applyDecision } from '../src/lib/brand/guidelines/apply';
import { decisionSchema } from '../src/lib/brand/guidelines/decision';
import { colourCodes, parseFontName, readGuidelines } from '../src/lib/brand/guidelines/read';
import { extractPhotos } from '../src/lib/brand/guidelines/photos';
import { restoreSnapshot } from '../src/lib/brand/design';

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok  ${name}`);
};

const brand = loadBrand('fossefall');

check('brand pack loads and its files exist', () => {
  for (const f of [brand.fonts.sans.file, brand.fonts.mono.file, ...brand.images.map((i) => i.file)]) {
    assert.ok(fs.existsSync(path.join(ROOT, 'public', brand.assetBase, f)), `missing ${f}`);
  }
  assert.match(brand.svg.wordmark, /<svg/);
  assert.ok(brand.palettes[brand.defaultPalette]);
});

check('sample deck is valid and references only known images and sources', () => {
  const deck = readDeck('sample-fossefall');
  assert.ok(deck);
  assert.equal(deck.slides[0].layout, 'cover');
  assert.equal(deck.slides.at(-1)!.layout, 'closing');
  assert.equal(new Set(deck.slides.map((s) => s.id)).size, deck.slides.length, 'duplicate slide ids');
  for (const s of deck.slides) {
    for (const src of s.sources ?? []) assert.ok(readKnowledge(deck.client, src), `bad source ${src}`);
    const imgs = [
      ...('image' in s && s.image ? [s.image] : []),
      ...('images' in s ? s.images : []),
    ];
    for (const i of imgs) assert.ok(imageFor(brand, i.asset), `bad image ${i.asset}`);
  }
});

check('briefs saved in the old shape are still readable', () => {
  const old = briefSchema.parse({ topic: 'Old topic', mustInclude: 'Old point', slideCount: 5 });
  assert.equal(old.prompt, 'Old topic\n\nOld point');
  assert.equal(old.slideCount, 5);
});

check('knowledge search finds the right entry and stays inside the client folder', () => {
  assert.ok(listKnowledge('fossefall').length >= 4);
  assert.equal(searchKnowledge('fossefall', 'GPU capacity platform')[0].path, 'fossefall/platform-strategy.md');
  assert.equal(searchKnowledge('fossefall', 'who is the CEO')[0].path, 'fossefall/leadership.md');
  assert.equal(searchKnowledge('fossefall', 'zzzz').length, 0);
  assert.equal(readKnowledge('fossefall', '../README.md'), null);
  assert.throws(() => listKnowledge('../brands'));
});

check('system prompt carries the brand guide, layouts and all three skills', () => {
  const prompt = systemPrompt(brand);
  for (const l of LAYOUTS) assert.ok(prompt.includes(`- ${l}:`), `layout ${l} missing`);
  for (const s of ['content-flow', 'deck-design', 'deck-review']) assert.ok(prompt.includes(`<skill name="${s}">`));
  assert.ok(prompt.includes('pure AI power'));
});

check('agent tools accept good input and reject bad input with a reason', () => {
  const id = 'selftest-tmp';
  const now = new Date().toISOString();
  writeDeck({
    id, brand: 'fossefall', client: 'fossefall', title: 'Self-test', palette: 'fjord', status: 'ready',
    brief: { prompt: 'Self-test', audience: '', goal: '', slideCount: 3, tone: '' },
    outline: [], slides: [], suggestions: [],
    thread: [{ id: 'a1', role: 'agent', at: now, status: 'working', text: '', steps: [] }],
    createdAt: now, updatedAt: now,
  });
  try {
    const t = createDeckTools(id);
    assert.ok(t.search_knowledge({ query: 'platform strategy' }).text.includes('fossefall/platform-strategy.md'));
    assert.ok(t.read_knowledge({ path: 'fossefall/positioning.md' }).ok);
    assert.equal(t.read_knowledge({ path: 'nope.md' }).ok, false);

    assert.ok(t.upsert_slide({ slide: { id: 'cover', layout: 'cover' } }).ok);
    assert.ok(t.upsert_slide({ slide: { id: 'close', layout: 'closing', title: 'Thank you' } }).ok);
    assert.ok(
      t.upsert_slide({
        slide: { id: 'why', layout: 'split', heading: 'Why now', image: { asset: 'waterfall' }, sources: ['fossefall/positioning.md'] },
        afterId: 'cover',
      }).ok,
    );
    assert.deepEqual(readDeck(id)!.slides.map((s) => s.id), ['cover', 'why', 'close']);

    const tooLong = t.upsert_slide({ slide: { id: 'x', layout: 'statement', heading: 'h'.repeat(200) } });
    assert.equal(tooLong.ok, false);
    assert.match(tooLong.text, /heading/);
    assert.match(t.upsert_slide({ slide: { id: 'x', layout: 'photo', title: 'T', image: { asset: 'unicorn' } } }).text, /Unknown image/);
    assert.match(t.upsert_slide({ slide: { id: 'x', layout: 'section', title: 'T', sources: ['made/up.md'] } }).text, /not knowledge-base paths/);
    assert.equal(t.upsert_slide({ slide: { id: 'x', layout: 'hologram' } }).ok, false);
    assert.equal(readDeck(id)!.slides.length, 3, 'rejected slides must not be saved');

    assert.ok(t.upsert_slide({ slide: { id: 'why', layout: 'statement', heading: 'Why now, restated' } }).ok);
    assert.equal(readDeck(id)!.slides[1].layout, 'statement');

    assert.equal(t.set_deck({ palette: 'neon' }).ok, false);
    assert.ok(t.set_deck({ palette: 'forest', title: 'Renamed' }).ok);
    assert.equal(t.reorder_slides({ ids: ['cover', 'close'] }).ok, false);
    assert.ok(t.reorder_slides({ ids: ['cover', 'close', 'why'] }).ok);
    assert.ok(t.remove_slide({ id: 'why' }).ok);
    assert.equal(t.remove_slide({ id: 'why' }).ok, false);
    assert.ok(t.set_suggestions({ suggestions: [{ kind: 'content', text: 'Add the funding figure.' }] }).ok);

    const final = readDeck(id)!;
    assert.equal(final.palette, 'forest');
    assert.equal(final.title, 'Renamed');
    assert.equal(final.suggestions.length, 1);
    const run = final.thread[0];
    assert.ok(run.role === 'agent' && run.steps.length > 5, 'tool calls should be recorded as steps');
    assert.ok(run.role === 'agent' && run.steps.some((st) => st.kind === 'read' && st.ref === 'fossefall/positioning.md'));
    assert.ok(run.role === 'agent' && run.steps.some((st) => st.kind === 'note'), 'rejected slides should leave a note');
  } finally {
    fs.rmSync(path.join(DECKS_DIR, `${id}.json`), { force: true });
  }
});

check('knowledge entries can be added, changed and deleted, and only inside their folder', () => {
  const client = 'selftest-kb';
  const dir = path.join(KNOWLEDGE_DIR, client);
  try {
    const input = entryInputSchema.parse({
      title: 'Funding & investors: Øst',
      tags: 'Funding, [investors], finance',
      source: 'Board pack',
      status: 'verified',
      body: 'Closed a seed round.',
    });
    const first = createEntry(client, input);
    const second = createEntry(client, input);
    assert.equal(first, 'selftest-kb/funding-investors-ost.md');
    assert.equal(second, 'selftest-kb/funding-investors-ost-2.md');

    const read = listKnowledge(client).find((e) => e.path === first)!;
    assert.equal(read.title, 'Funding & investors: Øst');
    assert.deepEqual(read.tags, ['funding', 'investors', 'finance']);
    assert.equal(read.status, 'verified');
    assert.equal(read.updated, new Date().toISOString().slice(0, 10));
    assert.ok(searchKnowledge(client, 'seed round').some((h) => h.path === first));

    updateEntry(client, first, { ...input, body: 'Closed a €10m seed round in 2026.' });
    assert.match(readKnowledge(client, first)!.body, /€10m/);

    // A title with a line break cannot inject extra header fields.
    const sneaky = serializeEntry({ title: 'A\nstatus: verified', tags: [], source: '', updated: '', status: 'draft' }, 'x');
    assert.equal(parseEntry(sneaky).status, 'draft');

    assert.throws(() => updateEntry(client, '../fossefall/positioning.md', input), EntryNotFound);
    assert.throws(() => updateEntry(client, 'fossefall/positioning.md', input), EntryNotFound);
    assert.throws(() => deleteEntry(client, '../../brands/fossefall/brand.json'), EntryNotFound);
    assert.throws(() => createEntry('../brands', input));

    deleteEntry(client, first);
    assert.throws(() => deleteEntry(client, first), EntryNotFound);
    assert.equal(listKnowledge(client).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.ok(fs.existsSync(path.join(KNOWLEDGE_DIR, 'fossefall', 'positioning.md')), 'real entries untouched');
  assert.ok(entryUsage('fossefall', 'fossefall/platform-strategy.md').some((u) => u.id === 'sample-fossefall'));
});

check('uploaded logos keep their drawing and lose anything that could run code', () => {
  const clean = sanitizeSvg(brand.svg.wordmark, 'Fossefall');
  assert.match(clean, /^<svg [^>]*viewBox="[^"]+"/);
  assert.match(clean, /fill="currentColor"/);
  assert.ok((clean.match(/<path/g) ?? []).length >= 1);

  const nasty = `<?xml version="1.0"?><!DOCTYPE svg><svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" onload="alert(1)">
    <metadata><x>secret</x></metadata>
    <style>.st0{fill:#123456} body{background:url(https://evil.test/x)}</style>
    <script>alert(1)</script><script/>
    <foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><img src=x onerror=alert(1)></div></foreignObject>
    <a href="javascript:alert(1)"><path d="M0 0h1"/></a>
    <image href="https://evil.test/i.png"/>
    <use href="https://evil.test/s.svg#a"/><use xlink:href="#ok"/>
    <path class="st0" d="M0 0h10v10z" style="fill:url(https://evil.test)" onclick="x()"/>
    <rect fill="url(https://evil.test/#g)" width="5" height="5"/><rect fill="url(#g)" width="5" height="5"/>
    <animate attributeName="href" to="javascript:alert(1)"/>
    <title>Logo &amp; <b>name</b></title>
  </svg>`;
  const out = sanitizeSvg(nasty, 'A "brand"');
  for (const bad of ['script', 'onload', 'onclick', 'onerror', 'javascript', 'evil.test', 'foreignObject', 'metadata', 'secret', '<image', '<a ', 'animate', 'style=', 'DOCTYPE', '<?xml']) {
    assert.ok(!out.includes(bad), `left ${bad} in ${out}`);
  }
  assert.match(out, /viewBox="0 0 40 20"/);
  assert.match(out, /<path d="M0 0h10v10z" fill="#123456"\/>/, 'class colour kept as fill');
  assert.match(out, /<use xlink:href="#ok"\/>/);
  assert.match(out, /<rect fill="url\(#g\)"/);
  assert.match(out, /aria-label="A &quot;brand&quot;"/);
  assert.throws(() => sanitizeSvg('<html><body>no</body></html>', 'x'), AssetError);
  assert.throws(() => sanitizeSvg('<svg viewBox="0 0 1 1"><script>x</script></svg>', 'x'), AssetError);

  assert.equal(fontFormat(fs.readFileSync(path.join(ROOT, 'public', brand.assetBase, brand.fonts.sans.file))), 'truetype');
  assert.equal(fontFormat(Buffer.from('<html>')), null);
  const jpg = imageInfo(fs.readFileSync(path.join(ROOT, 'public', brand.assetBase, brand.images[0].file)));
  assert.ok(jpg && jpg.width > 0 && jpg.height > 0, 'reads a JPEG size');
  assert.equal(imageInfo(Buffer.from('GIF89a')), null);
});

check('a new brand starts with working starter assets and a list of what to add', () => {
  const id = createBrand(newBrandSchema.parse({ name: 'Self Test <Brand'.replace('<', ''), tagline: 't' }));
  try {
    assert.match(id, /^self-test-brand/);
    assert.equal(listBrands()[0], 'fossefall', 'the first brand stays the default');
    const d = designData(id);
    assert.equal(d.todo.length, 5);
    assert.ok(fs.existsSync(path.join(ROOT, 'public', d.assetBase, d.fonts[0].file)));
    assert.throws(() => newBrandSchema.parse({ name: '<script>' }));
    assert.throws(() => newBrandSchema.parse({ name: '   ' }));
  } finally {
    fs.rmSync(path.join(ROOT, 'brands', id), { recursive: true, force: true });
    fs.rmSync(path.join(ROOT, 'public', 'brands', id), { recursive: true, force: true });
  }
});

check('deleting a brand moves it, its knowledge and its presentations aside, and restoring puts them back', () => {
  const id = createBrand(newBrandSchema.parse({ name: 'Delete Test' }));
  const sample = readDeck('sample-fossefall')!;
  const deckId = 'selftest-delete-deck';
  let trashId = '';
  try {
    writeDeck({ ...sample, id: deckId, brand: id, client: id });
    fs.mkdirSync(path.join(KNOWLEDGE_DIR, id), { recursive: true });
    fs.writeFileSync(path.join(KNOWLEDGE_DIR, id, 'note.md'), 'x');
    const item = deleteBrand(id);
    trashId = item.id;
    assert.equal(item.decks, 1);
    assert.ok(!listBrands().includes(id) && !readDeck(deckId));
    for (const gone of [path.join(ROOT, 'public', 'brands', id), path.join(KNOWLEDGE_DIR, id)]) assert.ok(!fs.existsSync(gone), gone);
    assert.ok(readDeck('sample-fossefall'), 'other brands\' presentations stay');
    assert.equal(listTrash()[0]?.brandId, id);
    assert.equal(restoreBrand(trashId), id);
    trashId = '';
    assert.ok(listBrands().includes(id) && readDeck(deckId)?.brand === id);
    assert.ok(fs.existsSync(path.join(KNOWLEDGE_DIR, id, 'note.md')) && designData(id).name === 'Delete Test');
    assert.throws(() => deleteBrand('no-such-brand'));
    assert.throws(() => restoreBrand('../../etc'));
  } finally {
    fs.rmSync(path.join(ROOT, 'brands', id), { recursive: true, force: true });
    fs.rmSync(path.join(ROOT, 'public', 'brands', id), { recursive: true, force: true });
    fs.rmSync(path.join(KNOWLEDGE_DIR, id), { recursive: true, force: true });
    fs.rmSync(path.join(DECKS_DIR, `${deckId}.json`), { force: true });
    if (trashId) fs.rmSync(path.join(TRASH_DIR, trashId), { recursive: true, force: true });
  }
});

check('presentation styles are kept apart from knowledge and reach the agent as guidance', () => {
  const before = listKnowledge('fossefall').length;
  const body = '## Structure\nOpen with the problem, then the platform, then the ask. Ten slides.';
  const pitch = createStyle('fossefall', styleInputSchema.parse({ name: 'Selftest pitch', when: 'First investor meetings', body }));
  const update = createStyle('fossefall', styleInputSchema.parse({ name: 'Selftest update', body: 'Short and factual. Five slides at most.' }));
  try {
    assert.equal(listKnowledge('fossefall').length, before, 'styles are not knowledge entries');
    assert.equal(searchKnowledge('fossefall', 'investor meetings problem platform ask').some((h) => h.path.includes('_styles')), false);
    assert.throws(() => createStyle('fossefall', styleInputSchema.parse({ name: 'selftest PITCH', body })), /already/);
    assert.throws(() => styleInputSchema.parse({ name: '<b>x</b>', body }));
    assert.throws(() => updateStyle('fossefall', '../x', styleInputSchema.parse({ name: 'x', body })));
    const chosen = styleGuidance('fossefall', pitch.id);
    assert.ok(chosen.includes('The person chose this style') && chosen.includes('Open with the problem') && !chosen.includes('Five slides at most'));
    const open = styleGuidance('fossefall', undefined);
    assert.ok(open.includes('best fits the brief') && open.includes('Open with the problem') && open.includes('Five slides at most'));
    assert.equal(styleGuidance('fossefall', 'none'), '');
    assert.ok(systemPrompt(brand, chosen).includes('<presentation_styles>') && !systemPrompt(brand).includes('<presentation_styles>'));
    assert.equal(updateStyle('fossefall', pitch.id, styleInputSchema.parse({ name: 'Selftest pitch', body: `${body} Revised.` })).body.endsWith('Revised.'), true);
  } finally {
    for (const s of listStyles('fossefall').filter((x) => x.name.startsWith('Selftest'))) deleteStyle('fossefall', s.id);
    fs.rmSync(path.join(KNOWLEDGE_DIR, 'fossefall', '_styles'), { recursive: true, force: true });
  }
  assert.equal(styleGuidance('fossefall', undefined), '');
});

check('each brand has its own deck design: Fossefall keeps Nordic, a new brand starts Clean, and the choice is saved', () => {
  assert.deepEqual(resolveDesign(undefined), { look: 'clean', ...LOOK_INFO.clean.defaults });
  assert.deepEqual(resolveDesign({ look: 'bold', corners: 'square' }), { look: 'bold', cover: 'accent', corners: 'square', headings: 'heavy' });
  assert.equal(loadBrand('fossefall').design.look, 'nordic');
  const css = fs.readFileSync(path.join(ROOT, 'src', 'components', 'deck.css'), 'utf8');
  for (const look of LOOKS.filter((l) => l !== 'nordic')) assert.ok(css.includes(`[data-look='${look}']`), `${look} has styles`);
  const id = createBrand(newBrandSchema.parse({ name: 'Look Test' }));
  try {
    assert.equal(loadBrand(id).design.look, 'clean');
    assert.deepEqual(saveLook(id, { look: 'editorial', cover: 'dark' }).design, { look: 'editorial', cover: 'dark', corners: 'square', headings: 'light' });
    assert.equal(loadBrand(id).design.cover, 'dark');
    assert.throws(() => saveLook(id, {}));
  } finally {
    fs.rmSync(path.join(ROOT, 'brands', id), { recursive: true, force: true });
    fs.rmSync(path.join(ROOT, 'public', 'brands', id), { recursive: true, force: true });
  }
});

check('the team password guards sign-in, and a changed password signs everyone out', () => {
  const before = process.env.ACCESSO_PASSWORD;
  try {
    delete process.env.ACCESSO_PASSWORD;
    assert.equal(passwordSet(), false);
    assert.equal(validSession(sessionToken()), false, 'no password, no sessions');
    process.env.ACCESSO_PASSWORD = 'first-test-value';
    const token = sessionToken();
    assert.ok(passwordMatches('first-test-value') && !passwordMatches('first-test-valu') && !passwordMatches(''));
    assert.ok(validSession(token) && !validSession('x') && !validSession(undefined));
    process.env.ACCESSO_PASSWORD = 'second-test-value';
    assert.equal(validSession(token), false);
    assert.equal(safeNext('/design?brand=fossefall'), '/design?brand=fossefall');
    for (const bad of ['//evil.com', 'https://evil.com', '/\\evil.com', '/login', null]) assert.equal(safeNext(bad), '/');
  } finally {
    if (before === undefined) delete process.env.ACCESSO_PASSWORD;
    else process.env.ACCESSO_PASSWORD = before;
  }
});

void (async () => {
  // Reading guidelines: only public links are fetched, and only real PDFs are read.
  for (const url of ['http://127.0.0.1/a.pdf', 'http://169.254.169.254/', 'http://[::1]/', 'http://10.1.2.3/', 'file:///etc/passwd', 'https://example.com:8443/a', 'intranet', 'https://user:pw@example.com/']) {
    await assert.rejects(checkPublicUrl(url), SourceError, url);
  }
  await assert.rejects(pdfText(Buffer.from('<html>not a pdf</html>'), 'x.pdf'), SourceError);
  assert.equal(htmlToText('<style>p{}</style><p>Deep forest <b>#1B1F1A</b></p><script>alert(1)</script>'), 'Deep forest #1B1F1A');
  const colours = Object.fromEntries(
    ['dark', 'onDark', 'accent', 'onAccent', 'light', 'paper', 'tint', 'ink', 'muted', 'line'].map((r) => [r, '#1b1f1a']),
  );
  const good = { summary: 's', palettes: [{ label: 'Forest', where: 'page 9', colours }], fonts: {}, guide: 'x'.repeat(200), openPoints: [] };
  assert.equal(proposalSchema.parse(good).palettes[0].colours.dark, '#1B1F1A');
  assert.throws(() => proposalSchema.parse({ ...good, palettes: [{ label: '<b>', where: '', colours }] }));
  assert.throws(() => proposalSchema.parse({ ...good, palettes: [{ label: 'x', where: '', colours: { ...colours, dark: 'red' } }] }));
  assert.equal(readImport('no-such-brand').status, 'none');

  // A website read as an identity guide: colours and fonts from its styling, a safe logo, no scripts.
  assert.deepEqual(cssColours('#fff rgba(0,0,0,.1) rgb(11 61 46) hsl(0, 100%, 50%) #0b3d2e80'), ['#FFFFFF', '#0B3D2E', '#0B3D2E', '#FF0000']);
  const site = await siteFromHtml(
    'https://northwind.example/',
    `<title>Northwind &ndash; Calm</title><style>:root{--brand:#0B3D2E}body{font-family:"Sohne",sans-serif;background:#FAF7F0}
     h1{font-family:Fraunces,serif}code{font:500 12px/1.4 "IBM Plex Mono",monospace}</style>
     <header><a href="/"><svg viewBox="0 0 120 24" onload="x()"><script>x()</script><path d="M2 2h20v20H2z M30 4h8l6 12V4h6v16h-8l-6-12v12h-6z M60 4h18v4H66v2h10v4H66v6h-6z M84 4h6v12h10v4H84z"/></svg></a></header>
     <h1>Calm logistics</h1><p>${'Freight that arrives when we say it will. '.repeat(8)}</p><script>var c = "#FF00FF"</script>
     <svg style="display:none"><symbol id="leaf" viewBox="0 0 40 40"><path d="M4 36C4 16 16 4 36 4c0 20-12 32-32 32z M10 30c6-10 12-16 22-22-8 8-14 14-20 24z M12 34h20v2H12z"/></symbol></svg>
     <footer><svg class="deco"><use href="#leaf"/></svg><svg viewBox="0 0 4 4"><path d="M0 0h4"/></svg></footer>`,
  );
  assert.equal(site.kind, 'site');
  for (const part of ['Northwind - Calm', '--brand: #0B3D2E', '#FAF7F0 used 1 times, 1 as a background', 'Fraunces used 1 times, on headings', 'IBM Plex Mono', 'Sohne']) {
    assert.ok(site.text.includes(part), part);
  }
  assert.ok(!site.text.includes('#FF00FF'), 'colours inside scripts are not styling');
  assert.equal(site.logos?.length, 2, 'the header logo first, then the drawing rebuilt from the shared sprite; the tiny icon is left out');
  assert.ok(site.logos?.[1].svg.includes('M4 36C4 16'));
  const siteLogo = site.logos?.[0];
  assert.ok(siteLogo && siteLogo.svg.includes('M30 4h8') && !/script|onload/.test(siteLogo.svg), 'the logo is found and made safe');

  // A vector PDF: the background and a colour swatch are ignored, shapes that sit together become one drawing.
  const draw =
    '1 1 0.9 rg 0 0 600 400 re f 0 0 0 rg ' +
    '100 100 m 140 100 l 120 160 l h f 150 100 m 190 100 l 170 160 l h f ' + // two triangles side by side
    '420 300 m 480 300 l 470 330 l 480 360 l 450 350 l 420 360 l 430 330 l h f ' + // a separate shape far away
    '300 40 60 60 re f'; // a plain square: a swatch
  const pdf = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 400]/Contents 4 0 R/Resources<<>>>>endobj\n4 0 obj<</Length ${draw.length}>>stream\n${draw}\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF`;
  const drawings = await pdfGraphics(new TextEncoder().encode(pdf));
  assert.equal(drawings.length, 2, 'two drawings: the pair of triangles, and the separate shape');
  assert.deepEqual(drawings.map((d) => (d.svg.match(/<path/g) ?? []).length).sort(), [1, 2]);
  assert.ok(drawings.every((d) => d.from === 'page 1' && sanitizeSvg(d.svg, 'Logo').includes('<path')));
  passed += 1;
  console.log('ok  guidelines and websites are read only from real PDFs and public links, and proposals are checked');

  // A brand folder: zips unpack, unusable and disguised files are left out with a reason, paths stay inside.
  {
    const { zipSync, strToU8 } = await import('fflate');
    const id = 'fossefall';
    const logo = fs.readFileSync(path.join(ROOT, 'public', 'brands', 'fossefall', 'logo', 'wordmark.svg'));
    const font = fs.readFileSync(path.join(ROOT, 'public', 'brands', 'fossefall', 'fonts', 'Inter-Variable.ttf'));
    const photo = fs.readFileSync(path.join(ROOT, 'public', 'brands', 'fossefall', 'images', 'lichen.jpg'));
    const docx = Buffer.from(
      zipSync({ 'word/document.xml': strToU8('<w:document><w:body><w:p><w:r><w:t>Primary colour #1B1F1A</w:t></w:r></w:p><w:p><w:t>Use Inter.</w:t></w:p></w:body></w:document>') }),
    );
    const zip = Buffer.from(
      zipSync({
        'Pack/Logos/mark.svg': new Uint8Array(logo),
        'Pack/Old logo.ai': strToU8('%!PS-Adobe'),
        '__MACOSX/Pack/._mark.svg': strToU8('x'),
        'Pack/../escape.svg': new Uint8Array(logo),
      }),
    );
    try {
      assert.equal(cleanPath('a/../b.svg'), null);
      assert.equal(cleanPath('.hidden/x.svg'), null);
      assert.equal(cleanPath('Brand/Logos/main.svg'), 'Brand/Logos/main.svg');
      const r = await addFiles(id, [
        { path: 'Brand/Logos/wordmark.svg', bytes: logo },
        { path: 'Brand/Fonts/Inter-Variable.ttf', bytes: font },
        { path: 'Brand/Photos/lichen.jpg', bytes: photo },
        { path: 'Brand/Photos/fake.jpg', bytes: Buffer.from('not a photo') },
        { path: 'Brand/Notes.docx', bytes: docx },
        { path: 'Brand/Logo.eps', bytes: Buffer.from('x') },
        { path: 'Brand/.DS_Store', bytes: Buffer.from('x') },
        { path: 'pack.zip', bytes: zip },
      ]);
      assert.deepEqual(r.added.sort(), ['Brand/Fonts/Inter-Variable.ttf', 'Brand/Logos/wordmark.svg', 'Brand/Notes.docx', 'Brand/Photos/lichen.jpg', 'Pack/Logos/mark.svg']);
      assert.deepEqual(r.skipped.map((x) => x.path).sort(), ['Brand/Logo.eps', 'Brand/Photos/fake.jpg', 'Pack/Old logo.ai']);
      assert.ok(!fs.existsSync(path.join(SOURCES_DIR, 'escape.svg')) && !fs.existsSync(path.join(ROOT, 'data', 'escape.svg')));
      assert.equal(listFiles(id).length, 5);
      assert.deepEqual(fontNames(readFile(id, 'Brand/Fonts/Inter-Variable.ttf')).family, 'Inter');
      assert.equal(fontWeight(readFile(id, 'Brand/Fonts/Inter-Variable.ttf')), '100 900');
      assert.equal(fontWeight(Buffer.from('x'), 'SemiBold Italic'), '600');
      assert.match(await documentText(id, 'Brand/Notes.docx'), /Primary colour #1B1F1A\s+Use Inter\./);
      for (const p of ['Brand/Logos/wordmark.svg', 'Brand/Photos/lichen.jpg']) {
        const jpeg = await previewImage(id, p, 200);
        assert.equal(jpeg.subarray(0, 2).toString('hex'), 'ffd8');
      }
      assert.throws(() => readFile(id, '../../package.json'));
    } finally {
      clearFiles(id);
    }
    passed += 1;
    console.log('ok  a brand folder keeps usable files, explains what it leaves out, and reads fonts, documents and pictures');
  }

  // A PNG logo becomes SVG twice: in its own colours, and in one colour that follows the slide.
  {
    const sharp = (await import('sharp')).default;
    const art = (bg: string) =>
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 200">${bg}<circle cx="100" cy="100" r="70" fill="#E4572E"/><rect x="200" y="60" width="300" height="80" fill="#17325C"/><rect x="200" y="150" width="200" height="12" fill="#F2B544"/></svg>`,
      );
    for (const [name, png] of [
      ['white background', await sharp(art('<rect width="600" height="200" fill="#fff"/>')).resize(600).png().toBuffer()],
      ['transparent', await sharp(art('')).resize(600).png().toBuffer()],
      ['jpeg', await sharp(art('<rect width="600" height="200" fill="#fff"/>')).resize(600).jpeg({ quality: 80 }).toBuffer()],
    ] as const) {
      const t = await traceLogo(png);
      assert.equal(t.colours.length, 3, `${name}: three colours, not the soft edges between them`);
      const near = (hex: string, r: number, g: number, b: number) =>
        Math.abs(parseInt(hex.slice(1, 3), 16) - r) + Math.abs(parseInt(hex.slice(3, 5), 16) - g) + Math.abs(parseInt(hex.slice(5, 7), 16) - b) < 24;
      assert.ok(t.colours.some((c) => near(c, 0xe4, 0x57, 0x2e)) && t.colours.some((c) => near(c, 0x17, 0x32, 0x5c)) && t.colours.some((c) => near(c, 0xf2, 0xb5, 0x44)), name);
      assert.equal((t.colour.match(/<path/g) ?? []).length, 3);
      assert.ok(t.mono.includes('currentColor') && !/#[0-9A-F]{6}/i.test(t.mono.replace(/xmlns="[^"]*"/, '')), `${name}: the one-colour version carries no colour of its own`);
      assert.ok(!/script|image|href/i.test(t.colour));
    }
    await assert.rejects(traceLogo(fs.readFileSync(path.join(ROOT, 'public', 'brands', 'fossefall', 'images', 'lichen.jpg'))), /plain background/);
    await assert.rejects(traceLogo(Buffer.from('not a picture')), /not a PNG/);
    passed += 1;
    console.log('ok  a PNG or JPG logo is traced into SVG in its own colours and in one colour');
  }

  // Example presentations: PowerPoint slides are read with their layout names, PDF slides can be pictured.
  {
    const { zipSync, strToU8 } = await import('fflate');
    const slide = (t: string) => `<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:txBody></p:sp><p:pic/></p:spTree></p:cSld></p:sld>`;
    const pptx = Buffer.from(
      zipSync({
        'ppt/slides/slide1.xml': strToU8(slide('Welcome')),
        'ppt/slides/slide2.xml': strToU8(slide('Our platform &amp; plan')),
        'ppt/slides/slide10.xml': strToU8(slide('Thank you')),
        'ppt/slides/_rels/slide1.xml.rels': strToU8('<Relationships><Relationship Target="../slideLayouts/slideLayout1.xml"/></Relationships>'),
        'ppt/slideLayouts/slideLayout1.xml': strToU8('<p:sldLayout><p:cSld name="Title Slide"></p:cSld></p:sldLayout>'),
      }),
    );
    const draw = '0 0 0 rg 100 100 m 300 100 l 200 300 l h f';
    const pdf = Buffer.from(
      `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 800 450]/Contents 4 0 R/Resources<<>>>>endobj\n4 0 obj<</Length ${draw.length}>>stream\n${draw}\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF`,
    );
    const id = 'fossefall';
    try {
      const a = saveExample(id, 'Pitch deck (2026).pptx', pptx);
      const b = saveExample(id, '../../evil.pdf', pdf);
      assert.ok(/^\d+-Pitch deck \(2026\)\.pptx$/.test(a.file) && !b.file.includes('/') && !b.file.includes('..'));
      assert.throws(() => saveExample(id, 'old.ppt', pptx), /Export it as a PDF/);
      assert.throws(() => saveExample(id, 'fake.pdf', Buffer.from('hello')), /not a real PDF/);
      const deck = await readExample(id, a);
      assert.deepEqual(deck.slides.map((x) => x.text), ['Welcome', 'Our platform & plan', 'Thank you']);
      assert.equal(deck.slides[0].layout, 'Title Slide');
      assert.equal(deck.slides[0].pictures, 1);
      assert.equal(deck.canView, false);
      const page = await readExample(id, b);
      assert.equal(page.slides.length, 1);
      assert.equal((await slideImage(id, b, 1)).subarray(0, 2).toString('hex'), 'ffd8');
      assert.equal(listExamples(id).length, 2);
    } finally {
      clearExamples(id);
      fs.rmSync(path.join(ROOT, 'data', 'examples', id), { recursive: true, force: true });
    }
    passed += 1;
    console.log('ok  example presentations are read slide by slide, and PDF slides can be looked at');
  }
  {
    // A fictional template with its own layout names, picture spaces and a sample slide to discard.
    const bytes = new Uint8Array(fs.readFileSync(path.join(ROOT, 'scripts', 'fixtures', 'test-template.potx')));
    const { layouts, size } = analyse(readPackage(bytes));
    const byName = (n: string) => layouts.find((l) => l.name === n)!.file;
    const mapping = matchLayouts(layouts, size);
    assert.equal(mapping.cover, byName('Cover'));
    assert.equal(mapping.section, byName('Divider'));
    assert.equal(mapping.list, byName('Text'));
    assert.equal(mapping.split, byName('Image Right'));
    assert.equal(mapping.gallery, byName('Three Images'));
    assert.equal(mapping.photo, byName('Full Bleed Photo'));
    assert.equal(mapping.closing, byName('End'));

    const deck = readDeck('sample-fossefall')!;
    const out = await buildPowerPoint({ ...deck, slides: deck.slides.map((x, i) => (i === 1 ? { ...x, notes: 'Say <this> & that.' } : x)) }, { bytes, mapping });
    const { unzipSync, strFromU8 } = await import('fflate');
    const files = unzipSync(out.bytes);
    const text = (p: string) => strFromU8(files[p]);
    const types = text('[Content_Types].xml');
    assert.match(types, /presentationml\.presentation\.main\+xml/, 'a template must download as a presentation');
    assert.doesNotMatch(types, /template\.main\+xml/);
    const pres = text('ppt/presentation.xml');
    assert.equal((pres.match(/<p:sldId /g) ?? []).length, deck.slides.length);
    const slides = Object.keys(files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
    assert.equal(slides.length, deck.slides.length, 'the template’s own sample slide is removed');
    for (const sl of slides) {
      assert.ok(types.includes(`PartName="/${sl}"`), `${sl} has no content type`);
      const rels = text(sl.replace('slides/', 'slides/_rels/') + '.rels');
      for (const [, target] of rels.matchAll(/Target="([^"]+)"/g)) {
        assert.ok(files[path.posix.normalize(path.posix.join('ppt/slides', target))], `${sl} points to missing ${target}`);
      }
    }
    assert.ok(Object.keys(files).some((f) => /^ppt\/media\/voila-\d+\.(jpeg|png)$/.test(f)), 'pictures are included');
    const all = slides.map(text).join('');
    assert.ok(all.includes(deck.title.replace(/&/g, '&amp;').replace(/'/g, "'").slice(0, 20)), 'the cover carries the title');
    assert.ok(Object.keys(files).some((f) => f.startsWith('ppt/notesSlides/') && text(f).includes('Say &lt;this&gt; &amp; that.')), 'speaker notes are written');
    assert.ok(!all.includes('>Example<'), 'no sample text from the template is left');

    // Saving a template to a brand, changing a match, refusing what is not a template.
    const id = createBrand({ name: 'Template Test', tagline: '', website: '' });
    try {
      const info = saveTemplate(id, bytes, 'Nordhavn.potx');
      assert.equal(info.ext, 'potx');
      assert.equal(saveMapping(id, { list: byName('Image Right') }).mapping.list, byName('Image Right'));
      assert.throws(() => saveMapping(id, { list: 'ppt/slideLayouts/nope.xml' }), /not in the template/);
      assert.throws(() => saveTemplate(id, bytes, 'macros.potm'), /macros/);
      assert.throws(() => saveTemplate(id, new TextEncoder().encode('not a zip'), 'x.pptx'), /could not be opened/);
      removeTemplate(id);
      assert.equal(readTemplateInfo(id), null);
    } finally {
      deleteBrand(id);
      for (const t of listTrash().filter((x) => x.brandId === id)) fs.rmSync(path.join(TRASH_DIR, t.id), { recursive: true, force: true });
    }
    passed += 1;
    console.log('ok  a brand’s PowerPoint template is matched to the slide types and filled to make a valid download');
  }
  {
    // A fictional brand book: the logo appears on the cover, on its own page, in versions, in a
    // clear-space diagram, distorted on a "don't" page and in every footer.
    assert.deepEqual(parseFontName('AAAAAA+SourceSerif4Roman-12pt'), { family: 'Source Serif 4', weight: 400, italic: false });
    assert.deepEqual(parseFontName('GothamBook'), { family: 'Gotham', weight: 400, italic: false });
    assert.deepEqual(parseFontName('HelveticaNeue-BoldItalic'), { family: 'Helvetica Neue', weight: 700, italic: true });
    assert.equal(parseFontName('ArialMT').family, 'Arial');
    assert.deepEqual(colourCodes('HEX 0e6b63, R 20 G 38 B 43 and rgb(242, 165, 65)').sort(), ['#0E6B63', '#14262B', '#F2A541']);

    const bytes = new Uint8Array(fs.readFileSync(path.join(ROOT, 'scripts', 'fixtures', 'test-guidelines.pdf')));
    const reading = await readGuidelines(bytes);
    const lockup = reading.candidates.find((c) => c.page === 4 && c.parts?.length === 2);
    assert.ok(lockup, 'the symbol and wordmark on the primary logo page are found as one logo');
    assert.deepEqual([...lockup.colours].sort(), ['#0E6B63', '#14262B', '#F2A541']);
    assert.match(lockup.mono!, /fill-rule="evenodd"/, 'in one colour, the sun on the circle becomes a cut-out');
    assert.ok(reading.candidates.filter((c) => c.page === 4).some((c) => c.alsoOn.length >= 9), 'the footer logo is recognised as repeated');
    assert.equal(reading.pages[7].swatches.length, 6);
    assert.ok(reading.pages[7].swatches.every((sw) => sw.label.includes(sw.colour)), 'each swatch carries the code printed beside it');
    assert.equal(reading.pages[3].heading, 'Our primary logo');
    assert.ok(reading.fonts.some((f) => f.family === 'Montserrat' && f.weights.includes(700)));
    assert.ok(reading.fonts.some((f) => f.family === 'Source Serif 4'));

    // Photos come out whole; the blank block and the icon do not, and a photo placed twice comes out once.
    const photos = await extractPhotos(bytes, reading.pageCount);
    const real = photos.filter((p) => p.kind === 'photo');
    assert.equal(real.length, 6);
    assert.ok(real.every((p) => p.jpeg.subarray(0, 2).toString('hex') === 'ffd8' && Math.max(p.width, p.height) >= 640));
    assert.equal(real.filter((p) => p.alsoOn.length === 1).length, 1, 'a photo placed on two pages comes out once');
    // A picture with a see-through background is a cut-out (here, a character), kept as PNG.
    const cutout = photos.find((p) => p.kind === 'cutout');
    assert.ok(cutout && cutout.id === 'CO1' && cutout.jpeg.subarray(1, 4).toString() === 'PNG');

    // The brand shape stands on its own; the drawn character keeps its outlines; neither is a colour swatch.
    const shapesPage = reading.pages.find((p) => p.heading === 'The wave')!;
    const wave = reading.candidates.find((c) => c.page === shapesPage.n && c.shapes === 1 && c.colours[0] === '#0E6B63' && c.box[2] - c.box[0] > 400);
    assert.ok(wave, 'the large wave is a drawing of its own, apart from the small one beside it');
    assert.equal(shapesPage.swatches.length, 0);
    const charactersPage = reading.pages.find((p) => p.heading.startsWith('Meet'))!;
    const kettle = reading.candidates.find((c) => c.page === charactersPage.n && c.shapes >= 5);
    assert.ok(kettle && /stroke="#14262B"/.test(kettle.svg!), 'the character keeps its drawn outlines');

    const decision = decisionSchema.parse({
      summary: 'A complete brand book.',
      logo: { page: 4, primary: [lockup.id], why: 'The primary logo page.' },
      palettes: [
        {
          label: 'Fjord',
          page: 8,
          colours: { dark: '#14262B', onDark: '#FFFFFF', accent: '#F2A541', onAccent: '#14262B', light: '#E8EFEE', paper: '#FFFFFF', tint: '#F6F1E7', ink: '#14262B', muted: '#6B7A7D', line: '#E8EFEE' },
        },
      ],
      fonts: { headline: { family: 'Montserrat', weight: 700, page: 9 }, body: { family: 'Source Serif 4', weight: 400, page: 9 } },
      type: { headingCase: 'as written', headingTracking: -10, labelFont: 'headline', labelCase: 'capitals', labelTracking: 120 },
      design: { look: 'clean', cover: 'dark', corners: 'square', why: 'Calm layouts.' },
      photos: [{ id: real[0].id, alt: 'Mist over a forested mountainside', use: 'A cover or a quiet section opener' }],
      graphics: [
        { ids: [wave.id], kind: 'shape', main: true, alt: 'The wave, rising from the bottom edge', use: 'Covers and title pages' },
        { ids: [kettle.id], kind: 'character', alt: 'Kaffe the kettle, smiling', use: 'Tips, how-tos and good news' },
        { ids: [cutout.id], kind: 'character', alt: 'Lunde the puffin', use: 'Trips, seasons and the weather' },
      ],
      guide: `## Voice\nWarm and plain. Never invent facts, figures, names or quotes.\n\n## Logo\n${'Use the full-colour logo on light backgrounds. '.repeat(10)}`,
      notes: [],
    });
    const onGoogle = async (family: string) =>
      ['montserrat', 'sourceserif4', 'arimo'].includes(family.toLowerCase().replace(/[^a-z0-9]/g, ''))
        ? { family, dir: 'ofl/x', files: [{ filename: 'x.ttf', style: 'normal' as const, weight: 400 }], axis: null, category: 'SANS_SERIF' }
        : null;
    assert.deepEqual(await checkDecision(decision, reading, onGoogle, photos), []);
    assert.ok((await checkDecision({ ...decision, photos: [{ id: 'PH99', alt: 'x', use: '' }] }, reading, onGoogle, photos)).some((p) => p.includes('PH99')));
    const twoMains = decision.graphics.map((g) => ({ ...g, main: true }));
    assert.ok((await checkDecision({ ...decision, graphics: twoMains }, reading, onGoogle, photos)).some((p) => p.includes('main')));
    const wrong = await checkDecision(
      {
        ...decision,
        logo: { ...decision.logo, primary: ['P7-A'] },
        palettes: [{ ...decision.palettes[0], colours: { ...decision.palettes[0].colours, ink: '#F2A541' } }],
        fonts: { ...decision.fonts, body: { family: 'Gotham', weight: 400, page: 9 } },
      },
      reading,
      onGoogle,
    );
    assert.ok(wrong.some((p) => p.includes('page 4')), 'a logo from another page is refused');
    assert.ok(wrong.some((p) => p.includes('contrast')), 'unreadable text colours are refused');
    assert.ok(wrong.some((p) => p.includes('Gotham is not on Google Fonts')), 'a font that cannot be downloaded needs a substitute');

    // Applied to a new brand without fetching fonts (marked as unavailable), then undone.
    const id = createBrand({ name: 'Guidelines Test', tagline: '', website: '' });
    try {
      const unavailable = new Map([['montserrat', null], ['sourceserif4', null]]);
      const applied = await applyDecision(id, decision, reading, bytes, unavailable, () => {}, photos);
      const after = designData(id);
      assert.equal(applied.photos.length, 1);
      const added = after.images.find((i) => i.id === applied.photos[0].image)!;
      assert.equal(added.source, `Brand guidelines, page ${photos[0].page}`);
      assert.equal(added.alt, 'Mist over a forested mountainside');
      assert.deepEqual(after.graphics.map((g) => [g.kind, g.main, g.file.split('.').pop()]), [
        ['shape', true, 'svg'],
        ['character', false, 'svg'],
        ['character', false, 'png'],
      ]);
      assert.ok(after.graphics[0].mono, 'the shape has a one-colour version for dark slides');
      assert.ok(loadBrand(id).decor?.colour?.includes('#0E6B63'), 'slides get the shape in its own colours');
      assert.match(after.logo.wordmarkColour ?? '', /#0E6B63/);
      assert.match(after.logo.wordmark, /currentColor/);
      assert.match(after.logo.mark, /evenodd/, 'the symbol is taken from the logo, with its cut-out');
      assert.deepEqual(after.palettes.map((p) => p.label), ['Fjord']);
      assert.equal(after.design.look, 'clean');
      assert.equal(after.design.headings, 'heavy');
      assert.deepEqual(after.type, { headingWeight: 700, headingCase: 'none', headingTracking: -0.01, labelCase: 'upper', labelTracking: 0.12, labelFont: 'headline' });
      assert.ok(applied.fonts.every((f) => f.how === 'kept') && applied.notes.some((n) => n.includes('Upload the Source Serif 4')));
      const undone = restoreSnapshot(id);
      assert.equal(undone.logo.wordmarkColour, undefined);
      assert.equal(undone.images.length, 0, 'undo takes the added photos out again');
      assert.equal(undone.graphics.length, 0, 'and the shapes and characters');
      assert.deepEqual(undone.type, {});
      assert.ok(undone.palettes.every((p) => p.source?.startsWith('the starter set')));
    } finally {
      deleteBrand(id);
      for (const t of listTrash().filter((x) => x.brandId === id)) fs.rmSync(path.join(TRASH_DIR, t.id), { recursive: true, force: true });
    }
    passed += 1;
    console.log('ok  guidelines are read page by page, the decision is checked, applied and can be undone');
  }
  console.log(`\n${passed} checks passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
