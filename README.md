# Voila

An agent that plans, writes and designs presentations in a brand's style and publishes
each one as a responsive web page.

First brand: **Fossefall**.

## What works today

- **Front page** (`/`). Set up a brand in one of four ways: add the assets yourself, upload
  brand guidelines, use a brand folder (a folder or zip of the client's files), or use the
  brand's website. Underneath, every brand with what is left to add and buttons to make a
  presentation or open its design system. Delete on a card moves the brand, its knowledge base,
  brand folder and presentations to `data/trash/`; Recently deleted puts them back.
- **Sign-in.** Set `ACCESSO_PASSWORD` in `.env.local` and every page and API needs that one
  team password; the cookie lasts 30 days and changing the password signs everyone out.
  Wrong guesses are limited to eight per ten minutes. With no password set the app is open.
- **Make a presentation** (`/new`). Describe a presentation in your own words, with parameters for slide
  count, palette, audience, goal and tone, or start from one of the brand's example
  briefs. Your presentations are listed underneath as tiles.
- **Presentation.** The deck fills the screen and updates as the agent works. Under it
  are the list of slides and a prompt bar: ask for a change to the whole deck or only
  the slide in view, or switch palette at once. One line above the prompt bar says what
  the agent is doing or last did.
- **Top bar.** The logo goes to the front page. The arrow beside the title switches presentation,
  starts a new one or opens the knowledge base; the title can be renamed in place. On
  the right: desktop or phone size, History, PowerPoint (downloads the deck on the brand's
  template), Share (copies the link), open in a new tab,
  and the profile menu (your name and the brand).
- **History.** The conversation with the agent slides in from the right: your requests,
  the steps the agent took (searches, sources read, slides written), its replies and
  its suggestions, each with an Apply button.
- **Knowledge base.** What the agent knows about the brand: search it the way the agent
  does, read and edit entries, mark them draft or verified, add new ones by typing or
  uploading a `.md` or `.txt` file, and see which presentations cite each entry.
  Sources the agent read link straight to their entry.
- **Presentation styles.** A tab of the knowledge base: for each brand, how its presentations of
  each kind are built (structure, length, tone, slide habits), kept as Markdown in
  `knowledge/<brand>/_styles`. A Style picker on the new-presentation form passes the chosen one to
  the agent; left open, the agent is given them all and picks the one that fits the brief. Styles
  are guidance: knowledge search does not return them and the agent never cites them.
  A style can also be drafted from up to five example presentations (PDF or .pptx, kept in
  `data/examples/<brand>` until the style is saved): an agent reads every slide, looks at PDF
  slides as pictures, and writes the structure, layouts (in terms of this app's thirteen), tone and
  imagery, without copying facts from the examples. A person reviews the draft before saving.
- **Deck designs.** Five looks (Clean, Editorial, Bold, Corporate, Nordic), each a complete design
  for all thirteen layouts: where the logo and page number sit, how type is set, how pictures are
  shaped, how the cover and closing are composed. A brand picks one under Design system, Deck
  design, with options for the cover background, picture corners and heading weight, and sees
  sample slides before saving. Fossefall uses Nordic (the original design); a brand that has not
  chosen gets Clean. The looks live at the end of `src/components/deck.css`; the choice is
  `design` in `brand.json` (`src/lib/brand/looks.ts`). The agent that studies example
  presentations also suggests the closest look.
- **Set up from brand guidelines** (Design system, Set up from brand guidelines; also the front page).
  A guidelines PDF (uploaded, from the brand folder, or a link) is read page by page without the agent
  (`src/lib/brand/guidelines/read.ts`): the text with the real embedded font names, every drawing that
  could be the logo in its own colours with where it sits (symbol and wordmark set together are joined
  into one lockup; a drawing repeated on many pages is marked as a header or footer), embedded pictures,
  colour swatches with the codes printed beside them, and colour codes in the text. The agent
  (`guidelines/agent.ts`) gets an index of pages and the text, looks at the logo, colour, typography and
  layout pages as pictures with each candidate outlined and labelled, previews its logo choice, checks
  fonts against Google Fonts, and makes one decision: the primary logo (and symbol), palettes from the
  written codes, headline/body/detail fonts with weights, type settings, deck design, tagline and brand
  rules. The decision is checked (ids on the right page, text contrast, fonts obtainable) and applied
  (`guidelines/apply.ts`): the logo in full colour and in one colour (details on top of a shape become
  cut-outs), fonts downloaded from Google's font repository on GitHub (a free stand-in when the named
  font is commercial), and the rest saved together. A copy of the brand is kept first, so **Undo** puts it
  back. Photos placed in the PDF are taken out at full quality (`guidelines/photos.ts`; icons, blank
  blocks and repeats left out); the agent sees them as contact sheets, keeps the brand's own photography
  (not logos, mock-ups or "don't" examples) and describes each; they go into Images marked with their
  page (`source` on the image), and Undo takes them out again. A website link still gives a proposal to
  check, as before.
- **Graphics: brand shapes and illustrated characters** (Design system, Graphics). The guidelines agent
  takes them from the PDF: drawings keep their colours and drawn outlines (stroked artwork is read too,
  leaving out straight guide lines and dashed lines), large shapes are kept apart from what is drawn over
  them, and pictures with a see-through background come out as PNG cut-outs. They are stored in
  `brand.json` `graphics` (files in `public/brands/<id>/graphics/`) with notes and their page. One shape
  is `brandShape`: slides draw it behind cover, section and closing slides (in its own colours on light
  slides, in the accent colour on dark ones), and the text keeps clear of it. Characters are offered to
  the presentation agent, which can set `illustration` on cover, section, statement, quote and closing
  slides; a character replaces the shape on its slide. Graphics can also be uploaded (SVG or PNG),
  described, switched between shape and character, chosen as the slides' shape, or removed. Not in the
  PowerPoint download yet.
- **Typography settings.** A brand can have a separate headline font (`fonts.display`) and type settings
  (`type` in brand.json: heading weight, capitals and letter spacing; label font, capitals and spacing),
  edited under Typography, How type is set. Slides use them through CSS variables (`--head`, `--hw`,
  `--ht`, `--h-case`, `--detail`, `--l-case`, `--label-track`).
- **Full-colour logos.** `logo.wordmarkColour` / `logo.markColour` hold a colour version beside the
  one-colour logo; slides show it on light backgrounds and the one-colour logo, in the text colour, on dark
  backgrounds and photos (`.logo-c` / `.logo-m` in `deck.css`).
- **PowerPoint download, on the brand's own template.** Under Design system, PowerPoint template,
  upload the client's .potx (or a .pptx built on it; kept in `brands/<brand>/powerpoint/`, never
  committed). Voila reads its layouts and matches each of the thirteen slide types to one, by
  layout names, Office layout types and the spaces each has for a title, text and pictures; a
  person can change any match, with a sketch of each layout and a warning where content will not
  fit. The PowerPoint button on a presentation builds a .pptx on that template: the template's own
  slides are removed, every slide fills the placeholders of its matched layout (so text takes the
  template's fonts, sizes and colours and the master brings the logo and backgrounds), pictures
  are cropped to their spaces, slide numbers, footers and speaker notes are kept. Anything left
  out is listed after the download. Nothing is positioned by hand, so the file edits normally in
  PowerPoint. On screen, presentations keep the deck design. Code: `src/lib/powerpoint/`.
- **One design system per brand** (`/design?brand=`). Three tabs in the top bar: Brand design
  (everything below), Presentation styles (`&tab=styles`) and Knowledge base (`&tab=knowledge`,
  `&entry=` opens an entry). Nothing is shared between brands. `/knowledge` links redirect here.
- **Design system.** The brand the agent designs with: logo, colour palettes, fonts, images,
  brand rules and example briefs. Colours and text are edited on the page and saved together;
  logo, font and image files are uploaded or removed one at a time. Uploaded logos are
  rebuilt from safe drawing parts only, and fonts and images are checked by their contents.
  "Fill in from brand guidelines" takes a PDF or a public link: the agent reads the text and
  proposes palettes, font names and brand rules, which a person applies, checks and saves.
  From a vector PDF the drawn shapes that could be the logo are found without the agent and
  shown as a gallery of one-colour SVGs: pick one to use as the wordmark or symbol, or download it.
  With no guidelines, paste the brand's website instead: the colours and typefaces its styling
  uses most are read out for the agent, and every SVG drawing on the page is offered in the same
  gallery, the header logo first. It needs the API key; images and font files are still uploaded by hand.
  "Convert a PNG or JPG logo" traces a flat logo picture into SVG twice, in its own colours and
  in one colour that follows the slide, for a person to choose between (`src/lib/brand/trace.ts`).
  "Brand folder" holds the client's own files (kept in `data/sources/<brand>`, never committed).
  "Find the brand assets" starts an agent that can only list the folder, read its documents and
  look at its logos and photos; it picks the wordmark, symbol, fonts and photos (with notes) and,
  if a document states them, proposes colours and rules. Every pick is used only when someone
  clicks it. Illustrator, Photoshop and similar files are skipped with a reason.
  "New brand" creates another brand with a placeholder logo, starter colours, fonts and rules,
  and the page lists what still needs the brand's own material.

The same layout works on phones, where the deck is shown at phone size.

Each deck also has its own page at `/d/<id>`: it pages through slides on a wide screen
and reflows each slide into a single column on a phone.

Not built yet: editing text directly on the slide, asset upload, asset search and image
generation, user accounts, and hosting.

## Run it

Needs Node 20 or newer.

```bash
npm install
cp .env.example .env.local     # then put your Anthropic API key in .env.local
npm run dev                    # http://localhost:3000
```

Without an API key you can still open the sample deck at
`/studio/sample-fossefall` (or on its own at `/d/sample-fossefall`); creating or editing
a deck will report in the conversation that the key is missing.

In a GitHub Codespace, add the key as a Codespaces secret named `ANTHROPIC_API_KEY`
instead of using `.env.local`.

### Staying up to date

`npm run dev:sync` runs the app and checks GitHub every 30 seconds for a newer version,
applying it automatically. Code changes appear on reload; if new packages are needed it
installs them and restarts. If a file edited locally clashes with an update, it leaves
your files alone and says so.

In a Codespace this starts by itself: opening the codespace installs packages, starts
the app in sync mode and opens it in the browser (see `.devcontainer/devcontainer.json`).
A codespace created before that file existed picks it up after
**Codespaces: Rebuild Container** from the command palette (Cmd/Ctrl+Shift+P).

```bash
npm test          # checks the brand pack, sample deck, knowledge search and agent tools
npm run typecheck
npm run build
```

### Hosting on Railway (or any server)

`npm run build` then `npm start` runs the app for real. `npm start` (`scripts/start.mjs`):

- refuses to start without `ACCESSO_PASSWORD`, so a hosted copy is never open to anyone;
- when a storage disk is attached (Railway sets `RAILWAY_VOLUME_MOUNT_PATH`; elsewhere set
  `VOILA_DATA_DIR`), keeps `brands/`, `knowledge/`, `data/` and `public/brands/` on that disk
  and points the app's folders at it. The first start copies in what ships with the app;
  later starts refresh only `brands/_starter` and `knowledge/README.md`. Without a disk,
  everything made on the server is lost when it restarts.

A built app only serves files that were in `public/` when it was built, so brand files added
later (logos, fonts, photos) are served by `src/app/brand-files/[...path]/route.ts` through a
fallback rewrite in `next.config.ts`.

On Railway: deploy the GitHub repository (Railpack runs `npm run build` and `npm start` with no
config file), add the variables `ANTHROPIC_API_KEY` and `ACCESSO_PASSWORD`, attach a volume
(any mount path, e.g. `/data`), and generate a domain under Settings → Networking. Railway's
trial is 30 days; after that the Hobby plan (about $5 a month) keeps the app always on, while the
Free plan puts it to sleep when idle.

**Moving work between copies** (home page, Move your work): `GET /api/backup` downloads every
brand except `_starter` as one zip (`src/lib/backup.ts`: the brand pack without undo copies or
drafts, its public files, knowledge base, brand folder, examples and presentations, plus
knowledge folders that belong to no brand). `POST /api/backup/restore` takes it back in 8 MB
pieces (a codespace refuses requests over about 16 MB), checks every path, moves a brand that
already exists to Recently deleted first, and unpacks one file at a time. No keys or passwords
are in a backup.

## How it fits together

```
brands/<brand>/        brand.json (fonts, palettes, images) and BRAND.md (rules the agent reads)
public/brands/<brand>/ the font, logo and image files themselves
knowledge/<client>/    Markdown the agent may cite; see knowledge/README.md
plugin/                the Claude plugin; its content-flow and deck-review skills are shared with the app
src/lib/agent/skills/  deck-design: how the app's agent writes slides in the deck format
data/decks/            one JSON file per deck, including its conversation
src/lib/deck/          the deck format (schema.ts) and file store
src/lib/agent/         the agent: its tools, prompts and the Claude Agent SDK run loop
src/components/        the deck renderer (DeckView.tsx, deck.css)
src/components/workspace/  the app screens (shell, history, knowledge base, design system)
src/app/               pages and API routes
```

**A deck is data, not HTML.** `src/lib/deck/schema.ts` defines thirteen slide layouts
with length limits. The agent can only produce slides that pass that schema, name images
from the brand's library and cite files that exist in the knowledge base; anything else
is rejected with a reason it can act on. The renderer owns all colour, type and spacing,
which is what keeps every deck on brand and lets the same deck reflow for phones.

**The agent has nine tools and nothing else.** It cannot read files, run commands or use
the web. It searches and reads the knowledge base, and reads and changes the one deck it
was started for (`src/lib/agent/deck-tools.ts`).

**Skills are plain files.** Three skills (content flow and review from `plugin/skills`, deck design from `src/lib/agent/skills`) are loaded into the
agent's instructions on every run, together with the brand's `BRAND.md`. The `plugin`
folder is also a valid Claude plugin, so the same skills can be installed in Claude.

## Using it inside Claude

For the internal team, the same method runs inside Claude with no app to host. The
`plugin/` folder is a Claude plugin with four skills: `new-deck`, `add-client`,
`content-flow` and `deck-review`. Each client has a Design System in Claude (the brand)
and a Google Drive folder at `Accesso knowledge / <Client name>` (the facts). See
`plugin/README.md`. To package it: `cd plugin && zip -r ../accesso.plugin .`

## Adding a brand

1. Create `brands/<id>/brand.json` and `brands/<id>/BRAND.md`, using Fossefall's as the
   model.
2. Put its fonts, logo SVGs and images under `public/brands/<id>/`.
3. Create `knowledge/<id>/` with at least one entry.

## Before anyone else uses this

- **Sign-in is one shared password.** Set `ACCESSO_PASSWORD`, or anyone who can reach the
  app can create and edit decks. There are no personal accounts and no record of who did
  what. Run it locally, or behind your own access control, until accounts are added.
- **Decks are files on one machine.** Move `src/lib/deck/store.ts` to a database before
  hosting.
- **Agent runs live in the web server's process.** A restart interrupts a run in
  progress. Hosting needs a long-running server (not a serverless function) or a
  separate worker.
- **Keep this repository private** while it holds client knowledge and brand files.

## Fossefall: points to confirm

Recorded in `brands/fossefall/BRAND.md` and `knowledge/fossefall/_index.md`:

- The guideline's primary-colour page prints hex codes that do not match the swatches
  drawn next to them. The pack uses the colours as drawn.
- The template's navy and sand-gold pairing is not named in the guideline. It is the
  default palette here, called `fjord`.
- The "S" pattern on the closing slide is an approximation of the guideline's artwork.
- All knowledge-base entries are marked `draft` until someone at Fossefall checks them.
