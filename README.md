# Quillnote

Turn typed text into a realistic handwritten note — entirely in your browser.
Pick a handwriting style, a paper (ruled notebook, parchment, grid), an ink
color, and watch a live preview render as you type. Export the result as a
PNG or a multi-page PDF. **Nothing you write ever leaves your device**:
layout, paper drawing, handwriting rendering, and export all run client-side
in JavaScript. There is no upload step to skip — one never existed.

## Tech stack

- **Frontend:** Vanilla HTML/CSS/JS, no build step (deployable to GitHub Pages) —
  HTML5 Canvas for rendering, Google handwriting fonts (Caveat, Kalam,
  Patrick Hand, Shadows Into Light, Homemade Apple), `jsPDF` for client-side
  PDF assembly
- **Backend:** Spring Boot 3 on Java 17, packaged as a runnable JAR / Docker
  image (deployable to Render) — serves `GET /api/ping` for keep-alive
  **and nothing else**; it has no endpoint that accepts a request body, so
  your notes can't reach it even by mistake

## Project layout

```
docs/        Static client — editor, renderer, and export engine
quill-api/   Spring Boot service — GET /api/ping only (keep-alive)
```

## How the handwriting works

Robotic uniformity is what gives typed-to-handwritten converters away, so
Quillnote adds controlled imperfection:

| Touch | What it does |
|---|---|
| Per-character tilt | Each glyph is rotated a fraction of a degree, seeded per position so the page doesn't shimmer when re-rendered |
| Baseline wobble | Characters drift a pixel or two above and below the line, like a real hand does |
| Variable word gaps | Spaces stretch and shrink slightly instead of being metronome-even |
| Adjustable "messiness" | One slider from *Typed* (perfectly clean) to *Frantic* (late-for-class notes) |
| Ruling that follows you | On ruled paper the lines are drawn from your line-spacing setting, so the writing always sits on the lines |

Pages are A4 at 150 dpi. Text that overflows one page automatically flows
onto the next; PDF export includes every page, PNG export saves the first.

## Run locally

**Frontend** (any static server works; VS Code Live Server is easiest):

```bash
cd docs
# open index.html with Live Server, or:
python -m http.server 5500
```

Then visit `http://localhost:5500`.

**Backend** (optional — the frontend is fully standalone and makes zero API calls):

```bash
cd quill-api
./mvnw spring-boot:run
```

Verify it's up:

```bash
curl http://localhost:8080/api/ping     # {"status":"ok","service":"quill-api"}
```

## Verify the zero-trust claim yourself

DevTools → Network tab → type a note, switch fonts and papers, export a PNG
and a PDF. Zero outbound requests after the page's own static assets load.
There is no server that could receive your words.

## Live Demo

Coming soon — same deployment pattern as the other tools (GitHub Pages front,
Render keep-alive back).
