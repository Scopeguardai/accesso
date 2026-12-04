# Handover: where Voila (the presentation maker) stands

Written 28 November 2026 so that work can continue in a new chat. Read this first, then
`README.md` (what the app does and how it is built) and `AGENTS.md` (Next.js 16 has
breaking changes: read `node_modules/next/dist/docs/` before writing Next code).

## The owner and how they work

- The owner is not a developer. Explain in plain language, give exact clicks and commands,
  and say plainly what is tested and what is not.
- They run the app in the GitHub Codespace "bug-free barnacle" with `npm run dev:sync`,
  which pulls from `main` every 30 seconds. Address while running:
  https://bug-free-barnacle-965996g5r7p7c7g46-3000.app.github.dev/ (private to their GitHub login).
- Work lands by committing to `main` and pushing. Fetch first (`git fetch origin main`).
- Never ask for, type or commit the API key or the team password. They live in `.env.local`
  (`ANTHROPIC_API_KEY`, `ACCESSO_PASSWORD`) or as Codespaces secrets.
- Wording they asked for: "humans" (not "people") when contrasted with the agent; plain,
  direct language; consistent terms.
- They once said "undo that" to a home page redesign. Check before large visual changes
  to pages they already know.

## What exists (all on `main`)

| Area | State |
|---|---|
| Front page `/` | Three ways to set up a brand (by hand, guidelines, website) and the list of brands |
| Sign-in | One shared password via `ACCESSO_PASSWORD`; `src/proxy.ts`, `src/lib/auth.ts`, `/login` |
| Make a presentation `/new` | Brief, options, deck tiles; `?brand=` opens on that brand |
| Deck workspace `/studio/<id>`, deck page `/d/<id>` | Built earlier; one sample deck, `sample-fossefall` |
| Knowledge base `/knowledge` | Built earlier |
| Design system `/design?brand=` | View and edit everything; upload logo, fonts, images; add and remove palettes; new brand |
| Guidelines import | PDF upload or link; agent proposes tagline, palettes, font names, rules as a draft to apply and save |
| Website as identity guide | Reads one page's text and styling; agent proposes a draft |
| Logo finder | Vector PDF: drawn shapes grouped into a gallery of one-colour SVGs. Website: every SVG on the page. Pick one as wordmark or symbol, or download it |
| Brand folder | A brand's folder of client files (folder or zip upload, `data/sources/<brand>`); an agent with list/read/view tools picks logo, fonts, photos and proposes colours and rules (`src/lib/brand/sources.ts`, `folder-agent.ts`, `BrandFolder.tsx`) |
| Delete brand | From its card; moves to `data/trash/`, restorable from Recently deleted |
| Presentation styles | Knowledge base tab; `src/lib/knowledge/styles.ts`, `StylesView.tsx`; the brief carries `style`; guidance is added to the agent's system prompt in `run.ts` |
| PNG/JPG logo converter | Logo section of the design system; `src/lib/brand/trace.ts` (sharp + potrace); returns a colour SVG and a one-colour SVG, nothing saved until chosen |
| Style from example presentations | Styles tab; `src/lib/knowledge/examples.ts` (PDF pages rendered with unpdf + @napi-rs/canvas, .pptx read with fflate), `style-agent.ts`; uploads go in 8 MB pieces. Not yet run with a real key |
| Deck designs | Five looks chosen per brand (`src/lib/brand/looks.ts`, end of `deck.css`, Deck design section with live preview at `/design/preview`); the example-study agent suggests one. New looks are added as `[data-look]` rules; the slide markup is shared |
| One design system per brand | `/design` serves three tabs (brand design, presentation styles, knowledge base); `/knowledge` redirects there. The owner wants everything about a brand in this one place |

Key files added in this stretch: `src/lib/brand/{assets,design,create,import,import-source,pdf-graphics}.ts`,
`src/app/api/{brands,design,login}/`, `src/components/workspace/DesignView.tsx` + `design.css`,
`src/components/landing/`.

## Not verified

- **The agent has never been run with a real API key.** Deck generation, the guidelines
  reader and the website reader are untested end to end. This is the first thing to do
  once the owner has added a key: make a deck for Fossefall, and read the Fossefall
  guidelines PDF into a test brand, then tune the prompts from the results.
- Only run in dev mode. `npm run build` and any hosting are untested.
- Website reading was tried on three live links only. The logo finder was tuned on one PDF
  (the Fossefall guidelines).

## Known limits

- The app's own logo is a stand-in Voila wordmark set in Inter (`src/components/VoilaLogo.tsx`,
  `public/voila-wordmark.svg`, browser icon `src/app/icon.svg`). Swap in a designed logo when there is one.
- The product is called **Voila** (renamed from "Accesso" on 28 November; spelt without the
  accent as the owner typed it). Internal identifiers still say accesso on purpose: the repository
  name, the `ACCESSO_*` settings, the session cookie and the package name. Renaming those would
  break the owner's `.env.local` or sign people out. The Claude plugin keeps the name `accesso`
  and the Drive folder `Accesso knowledge`, because those belong to the company.
- A new brand has an empty knowledge base. Deleted brands sit in `data/trash/` (restorable from
  the front page) and are never emptied automatically.
- Shared deck links need the team password. Offered to open `/d/<id>` links; not decided.
- A logo with its own colours keeps them on every slide, dark ones included; offered but not built: colour on light backgrounds and one colour on dark, automatically. Logos found in PDFs come out in one colour. Typed (not outlined) wordmarks in a PDF are not found.
- Decks are JSON files on one machine; agent runs live in the web process.

## Guidelines set the brand up (3 December, evening)

The owner asked that a guidelines PDF give one confident logo (from the right place, as SVG), colours,
typography (fonts and spacing), layout and rules, applied straight to the design system with no choosing.
Built in `src/lib/brand/guidelines/` (read, render, fonts, decision, agent, apply, applied), routes
`/api/design/import` (PDFs now go here), `/api/design/import/undo`, `/api/design/type`, and the
`TypeSettings` and `AppliedCard` screens. Tested here with a fictional 12-page brand book
(`scripts/fixtures/test-guidelines.pdf`, Montserrat and Source Serif 4, both OFL): reading, page pictures,
logo previews, font lookup and download, applying a hand-written decision, the slides (colour logo on light,
reversed on dark, headline font, type settings), the result card and Undo. **The agent itself has not run
here (no API key)**, so its choices on real guidelines are untested. Known limits: a wordmark typed in live
text rather than drawn is not found as a drawing; a logo that is a placed picture is traced from the page
render; gradients in logos are lost; commercial fonts get a free stand-in until their files are uploaded;
the old one-colour logo gallery for PDFs is gone (websites keep it). Website links keep the old proposal flow.
Photos (added later the same evening): extracted whole with unpdf `extractImages`, filtered (under 400 px,
plain blocks, mostly transparent, repeats by fingerprint), offered to the agent as contact sheets, added to
Images with `source: "Brand guidelines, page N"` and a licence reminder on screen; Undo restores the image
folder.
Graphics (added the same night; the owner chose "shapes as decoration, agent places characters"): stroked
outlines and large shapes are now read (`pageShapes(..., withStrokes)`), shapes in different colours only
join where they touch, swatches must be square or round, see-through pictures are cut-outs (`CO1`). The
decision has `graphics`; `apply.ts` adds them with `addGraphic`. Slides: `.brand-shape` and
`img.illustration` in `deck.css` (`data-shape`, `data-illustration` keep text clear), `logo.lockup` hides
the separate symbol where the logo already includes it. Gradients in artwork are still lost, and characters
on dark covers can vanish (the agent is told to keep them to light slides). Tested with the fictional book's
wave, a drawn kettle and a PNG puffin; the agents have not run with a key here.

## PowerPoint export (3 December)

The owner asked for the "brand → shared slide types → presentations" framework, with each brand
bringing its own PowerPoint template. Built: `src/lib/powerpoint/` (`template.ts` reads and
matches layouts, `export.ts` builds the file, `slide-types.ts` is browser-safe), routes
`/api/design/powerpoint` and `/api/decks/[id]/powerpoint`, the PowerPoint template section in
`DesignView` (`PowerPointTemplate.tsx`) and the PowerPoint button in `Workspace.tsx`. Tested on
three templates (standard Office layouts at 4:3, a custom 16:9 .potx with picture placeholders,
the same with content placeholders) plus one with sections: every file passes the pptx skill's
validator and renders in LibreOffice; `npm test` builds the sample deck on
`scripts/fixtures/test-template.potx` (fictional). **Not opened in real PowerPoint yet, and not
tried with a real client template.** Known limits: pictures that a layout has no space for are
left out (listed after download); a plain Office template has no gallery layout, so a Pictures
slide shows one picture; text is not shrunk to fit, so very long text in a small space can
overflow; brands without a template cannot download PowerPoint (offered: a starter template
generated from the brand's colours, fonts and logo). The on-screen deck design and the template
are separate: changing one does not change the other.

## Hosting (Railway)

The owner chose Railway on 3 December. `npm start` is now `scripts/start.mjs`: it requires
`ACCESSO_PASSWORD`, keeps brands, knowledge, decks and brand files on the attached volume through
symlinks, and starts `next start` on `$PORT`. Brand files added after the build are served by
`/brand-files/...` via a fallback rewrite for `/brands/...`. Tested locally with a production
build and a fake volume: sign-in, new brand, image upload and serving, survival across a fresh
copy of the app on the same disk, delete and restore. **Not tested on Railway itself**, and the
agent has never run in a production build. Railway's Free plan gives 0.5 GB of memory and a
0.5 GB volume, likely too small once the agent runs; Hobby ($5/month) is the fallback. Railway's
`railway.json` config files stopped being read on 1 December 2026, so there is no config file:
Railpack's defaults are used. The Codespace remains the place to build and try changes.

## Dev server and stale data

After a change to how brands are loaded, the running dev server once served old brand data to
pages until it was restarted. `dev:sync` restarts the app only when `package.json` or the lock
file change, so bump the version in `package.json` when a change needs a restart.

## Upload size in the codespace

GitHub's connection to the codespace refuses any request over about 16 MB (measured: 16.7 MB
passes, 17 MB gets a 413 page). Brand-folder uploads go in batches of up to 12 MB, and larger
files in 8 MB pieces through `/api/design/sources/chunk`. A guidelines PDF over 12 MB goes to the
brand folder in pieces and is read from there (`folderFile`). Keep any new upload under that limit.

## Brand folder: next steps

- Google Drive and SharePoint/OneDrive as places the agent can search. Everything that reads the
  folder goes through `listFiles` and `readFile` in `src/lib/brand/sources.ts`; a cloud source
  needs the same two functions. Drive: a service account the client folder is shared with.
  SharePoint: an Entra app registered by the owner's IT with read access to chosen sites.
- The folder agent has not been run with a real key.

## Offered and not yet answered

1. Pull photos out of guideline PDFs into the image library, with a tick box each.
2. Fetch free Google fonts automatically when the guidelines name one.
3. Draw-a-box fallback for picking a logo from a PDF page.
4. Open deck share links to people without the password.
5. Rename the product throughout once a name is chosen.

## Testing routine used so far

- `npx tsc --noEmit -p .` and `npm test` (11 self-checks in `scripts/selftest.ts`).
- Browser checks with Playwright against `npx next dev -p 3100`, desktop and phone widths.
- Tests create brands under `brands/` and `public/brands/`: restore afterwards with
  `git checkout -- brands public/brands && git clean -fdq brands public/brands`.
- To test sign-in, start the dev server with a throwaway `ACCESSO_PASSWORD` value in its
  environment; never use the owner's.

## Related work outside this repository

- Claude Docs made for the owner: "accesso commercial AI: build plan", "accesso marketing:
  future needs", "accesso knowledge library: setup guide", "Presentation maker: Claude
  project setup".
- A Claude project package (seven Markdown files: instructions, product guide, brand setup
  guide, brief template, deck checklist, client register, technical reference).
- The Claude plugin in `plugin/` (new-deck, add-client, content-flow, deck-review).

## Moving to Railway (4 December)

The codespace kept stopping: it was created with a 30-minute idle timeout (the account default is
now 240 minutes, but that only applies to new codespaces) and using the app on its forwarded port
does not count as activity. The owner chose Railway. Brands made in the codespace exist only there,
so `src/lib/backup.ts` with `/api/backup` and `/api/backup/restore` (home page, Move your work)
carries them across. Tested with a production build started by `scripts/start.mjs` on an empty
storage disk with a password: restored five brands and two presentations, replaced brands went to
Recently deleted, unsafe paths and undo copies in the zip were skipped, a 26 MB backup arrived in
four pieces, and the restored brand files and decks displayed.

