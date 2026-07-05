/*
 * Quillnote — client-side engine.
 *
 * Everything happens in this tab: layout, paper drawing, handwriting
 * rendering, and PNG/PDF export. There is no server that could receive
 * your text — the optional backend serves a keep-alive ping and nothing else.
 */

(() => {
  'use strict';

  const THEME_KEY = 'quillnote-theme';

  const $ = (id) => document.getElementById(id);

  // ── Theme toggle (same pattern as the other tools) ───────────────────────
  const SUN_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>';
  const MOON_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>';

  const themeToggle = $('themeToggle');

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    themeToggle.innerHTML = theme === 'dark' ? SUN_ICON : MOON_ICON;
    localStorage.setItem(THEME_KEY, theme);
  }

  applyTheme(localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark');
  themeToggle.addEventListener('click', () => {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  });

  // ── Footer "How this works" link (functional from day one) ──────────────
  const howSection = $('how-it-works');
  const footerLink = document.querySelector('.footer-link');
  if (footerLink && howSection) {
    footerLink.addEventListener('click', (e) => {
      e.preventDefault();
      howSection.open = true;
      howSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      window.history.replaceState(null, '', '#how-it-works');
    });
  }
  if (howSection && location.hash === '#how-it-works') {
    howSection.open = true;
  }

  // ── State ─────────────────────────────────────────────────────────────────
  const state = {
    text: '',
    font: 'Caveat',
    paper: 'ruled',
    ink: '#1e3a8a',
    fontSize: 34,     // logical px at page scale below
    lineSpacing: 1.6, // multiplier of fontSize
    jitter: 5,        // 0..10
    mistakes: 0,      // 0 none, 1 low, 2 medium — scribbled-out corrections
    colorRanges: [],  // [{start, end, color}] per-selection ink overrides
  };

  // A4 at 150dpi. Everything is drawn at this internal resolution and
  // scaled down by CSS for the preview.
  const PAGE_W = 1240;
  const PAGE_H = 1754;
  const MARGIN = { top: 170, right: 90, bottom: 110, left: 150 };
  const MAX_PAGES = 120;
  const LONG_TEXT_CHARS = 12000;

  const inText = $('inText');
  const pagesEl = $('pages');
  const pageCountEl = $('pageCount');
  const lengthWarning = $('lengthWarning');
  const exportError = $('exportError');
  const exportNote = $('exportNote');

  // The current layout is the single export source: pages are rendered to
  // canvases lazily for the preview and on demand for exports, so a long
  // document never holds every page canvas in memory at once.
  let currentLayout = { pages: [[]], lineHeight: 0, linesPerPage: 0 };
  const visiblePages = new Set();

  // ── Deterministic jitter ─────────────────────────────────────────────────
  // Seeded per character position so the page doesn't shimmer on re-render.
  function mulberry32(seed) {
    return () => {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ── Paper backgrounds (all drawn, no image assets) ───────────────────────
  function drawRuled(ctx, lineHeight) {
    ctx.fillStyle = '#fbfaf4';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.strokeStyle = 'rgba(96, 150, 200, 0.45)';
    ctx.lineWidth = 1.5;
    // Ruling matches the text line spacing so writing sits on the lines.
    for (let y = MARGIN.top; y <= PAGE_H - MARGIN.bottom + lineHeight / 2; y += lineHeight) {
      ctx.beginPath();
      ctx.moveTo(40, y + 8);
      ctx.lineTo(PAGE_W - 40, y + 8);
      ctx.stroke();
    }
    // Red margin line
    ctx.strokeStyle = 'rgba(200, 90, 90, 0.55)';
    ctx.beginPath();
    ctx.moveTo(MARGIN.left - 26, 0);
    ctx.lineTo(MARGIN.left - 26, PAGE_H);
    ctx.stroke();
    // Punch holes
    ctx.fillStyle = 'rgba(120, 120, 120, 0.14)';
    for (const hy of [PAGE_H * 0.2, PAGE_H * 0.5, PAGE_H * 0.8]) {
      ctx.beginPath();
      ctx.arc(58, hy, 15, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawParchment(ctx) {
    ctx.fillStyle = '#f3e9d2';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    // Subtle mottled grain — seeded so it's identical every render.
    const rand = mulberry32(1234567);
    for (let i = 0; i < 220; i++) {
      const x = rand() * PAGE_W;
      const y = rand() * PAGE_H;
      const r = 20 + rand() * 90;
      const warm = rand() > 0.5;
      ctx.fillStyle = warm ? 'rgba(196, 168, 118, 0.045)' : 'rgba(255, 250, 235, 0.06)';
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * (0.5 + rand() * 0.6), rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    // Slightly darkened edges for an aged look
    const grad = ctx.createRadialGradient(PAGE_W / 2, PAGE_H / 2, PAGE_H * 0.35, PAGE_W / 2, PAGE_H / 2, PAGE_H * 0.75);
    grad.addColorStop(0, 'rgba(120, 90, 40, 0)');
    grad.addColorStop(1, 'rgba(120, 90, 40, 0.10)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  }

  function drawGrid(ctx) {
    ctx.fillStyle = '#fcfcf7';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.strokeStyle = 'rgba(140, 160, 170, 0.28)';
    ctx.lineWidth = 1;
    const step = 44;
    for (let x = step; x < PAGE_W; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, PAGE_H);
      ctx.stroke();
    }
    for (let y = step; y < PAGE_H; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(PAGE_W, y);
      ctx.stroke();
    }
  }

  function drawBlank(ctx) {
    // Clean unlined page. Text still follows the same invisible baseline
    // grid (lineHeight) as every other paper — there's just nothing drawn.
    ctx.fillStyle = '#fdfcf7';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  }

  function drawPaper(ctx, lineHeight) {
    if (state.paper === 'ruled') drawRuled(ctx, lineHeight);
    else if (state.paper === 'blank') drawBlank(ctx);
    else if (state.paper === 'parchment') drawParchment(ctx);
    else drawGrid(ctx);
  }

  // ── Layout: tokenize into words, wrap into lines, slice into pages ──────
  // Every word becomes a token carrying per-character colors and an optional
  // "scribble" flag (a crossed-out mistake fragment). The same token pipeline
  // feeds the live preview, the capacity counter, exports, and document
  // conversion, so they can never disagree about pagination.
  // The canvas font size is 2x the control value: the page is rendered at
  // 150dpi, so "34" in the UI ≈ 17pt on paper.
  const fontScale = 2;

  function canvasFont() {
    return `${state.fontSize * fontScale}px "${state.font}"`;
  }

  const measureCtx = document.createElement('canvas').getContext('2d');

  // Glyph widths are cached per font+character so relaying out a long
  // document on every keystroke stays fast.
  const charWidthCache = new Map();
  function charW(ctx, ch) {
    const key = ctx.font + ch;
    let w = charWidthCache.get(key);
    if (w === undefined) {
      w = ctx.measureText(ch).width;
      charWidthCache.set(key, w);
    }
    return w;
  }

  function makeColorLookup(ranges) {
    if (!ranges || ranges.length === 0) return () => null;
    const sorted = [...ranges].sort((a, b) => a.start - b.start);
    return (idx) => {
      for (const r of sorted) {
        if (idx < r.start) return null;
        if (idx < r.end) return r.color;
      }
      return null;
    };
  }

  // Chance per word of an injected mistake, by density setting.
  const MISTAKE_RATE = [0, 0.035, 0.08];

  function makeMistakeFragment(word, rand) {
    let frag = word.slice(0, Math.max(2, Math.min(word.length - 1, 2 + Math.floor(rand() * 3))));
    if (frag.length >= 3 && rand() > 0.4) {
      // Swap two inner letters so it reads like a genuine slip of the pen.
      const i = 1 + Math.floor(rand() * (frag.length - 2));
      frag = frag.slice(0, i) + frag[i + 1] + frag[i] + frag.slice(i + 2);
    }
    return frag;
  }

  function buildParagraphTokens(text, colorRanges, mistakeLevel) {
    const colorAt = makeColorLookup(colorRanges);
    const paragraphs = [];
    let offset = 0;
    let wordOrdinal = 0;
    for (const para of text.split('\n')) {
      const tokens = [];
      const re = /\S+/g;
      let m;
      while ((m = re.exec(para)) !== null) {
        const chars = [];
        for (let k = 0; k < m[0].length; k++) {
          chars.push({ ch: m[0][k], color: colorAt(offset + m.index + k) });
        }
        if (mistakeLevel > 0 && m[0].length >= 4) {
          // Seeded per word ordinal: the same word always gets the same
          // decision, so the page doesn't reshuffle while typing.
          const rand = mulberry32(wordOrdinal * 6151 + 3);
          if (rand() < MISTAKE_RATE[mistakeLevel]) {
            const frag = makeMistakeFragment(m[0], rand);
            tokens.push({
              chars: [...frag].map((ch) => ({ ch, color: chars[0].color })),
              scribble: true,
              start: offset + m.index,
            });
          }
        }
        tokens.push({ chars, scribble: false, start: offset + m.index });
        wordOrdinal++;
      }
      paragraphs.push(tokens);
      offset += para.length + 1;
    }
    return paragraphs;
  }

  function tokenWidth(ctx, token) {
    let w = 0;
    for (const c of token.chars) w += charW(ctx, c.ch);
    return w;
  }

  function wrapTokens(ctx, paragraphs) {
    const maxWidth = PAGE_W - MARGIN.left - MARGIN.right;
    const spaceW = charW(ctx, ' ');
    const lines = [];
    for (const tokens of paragraphs) {
      if (tokens.length === 0) {
        lines.push([]);
        continue;
      }
      let line = [];
      let lineW = 0;
      let prevScribble = false;
      for (const token of tokens) {
        const w = tokenWidth(ctx, token);
        const gap = prevScribble ? spaceW * 1.6 : spaceW;
        prevScribble = token.scribble;
        const addW = line.length === 0 ? w : gap + w;
        if (lineW + addW <= maxWidth || line.length === 0) {
          line.push(token);
          lineW += addW;
        } else {
          lines.push(line);
          line = [token];
          lineW = w;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  // Single source of truth for pagination: used by the live preview, the
  // capacity counter, and document conversion.
  function layoutPages(text, colorRanges) {
    measureCtx.font = canvasFont();
    const lineHeight = Math.round(state.fontSize * fontScale * state.lineSpacing);
    const linesPerPage = Math.max(1, Math.floor((PAGE_H - MARGIN.top - MARGIN.bottom) / lineHeight));
    const paragraphs = text.trim() === '' ? [] : buildParagraphTokens(text, colorRanges, state.mistakes);
    const lines = wrapTokens(measureCtx, paragraphs);
    const pages = [];
    for (let i = 0; i < lines.length; i += linesPerPage) {
      pages.push(lines.slice(i, i + linesPerPage));
    }
    if (pages.length === 0) pages.push([]);
    return { pages, lineHeight, linesPerPage };
  }

  // ── Capacity: how many characters fit on a page (Feature 2) ─────────────
  // Works off the same layout the renderer uses: real measured widths of the
  // user's own text, the actual wrapped lines, and the true lines-per-page —
  // then estimates how many more characters would fit in the leftover space.
  function pageCapacity(layout, pageIndex) {
    measureCtx.font = canvasFont();
    const maxWidth = PAGE_W - MARGIN.left - MARGIN.right;
    const spaceW = charW(measureCtx, ' ');
    const sample = (state.text.trim() || 'The quick brown fox jumps over the lazy dog, twice.').slice(0, 600);
    let sampleW = 0;
    for (const ch of sample) sampleW += charW(measureCtx, ch);
    const avgW = sampleW / sample.length;
    const charsPerLine = Math.max(1, Math.floor(maxWidth / avgW));

    const lines = layout.pages[pageIndex] || [];
    let used = 0;
    let lastLineW = 0;
    lines.forEach((line) => {
      lastLineW = 0;
      line.forEach((t, j) => {
        if (!t.scribble) used += t.chars.length + (j > 0 ? 1 : 0);
        lastLineW += tokenWidth(measureCtx, t) + (j > 0 ? spaceW : 0);
      });
    });
    const remainingLines = Math.max(0, layout.linesPerPage - lines.length);
    const remainingOnLastLine = lines.length === 0
      ? 0
      : Math.max(0, Math.floor((maxWidth - lastLineW - spaceW) / avgW));
    const capacity = used + remainingOnLastLine + remainingLines * charsPerLine;
    return { used, capacity };
  }

  const capacityCounter = $('capacityCounter');

  function updateCapacityCounter(layout) {
    const pageIndex = layout.pages.length - 1;
    const { used, capacity } = pageCapacity(layout, pageIndex);
    const page = layout.pages.length > 1 ? ` on page ${pageIndex + 1}` : ' on this page';
    capacityCounter.textContent =
      `≈ ${used.toLocaleString()} / ${capacity.toLocaleString()} characters${page}`;
  }

  // ── Handwriting: per-character tilt + baseline wobble ────────────────────
  // A dense back-and-forth scratch over [x0, x1] — a pen crossing out a word.
  function drawScribble(ctx, x0, x1, baselineY, rand, color) {
    const fs = state.fontSize * fontScale;
    const midY = baselineY - fs * 0.26;
    const amp = fs * 0.2;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, fs * 0.05);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let px = x0 - fs * 0.05;
    let sign = 1;
    ctx.moveTo(px, midY + (rand() - 0.5) * amp);
    for (let pass = 0; pass < 3; pass++) {
      const dir = pass % 2 === 0 ? 1 : -1;
      const step = fs * (0.14 + rand() * 0.08);
      const endX = dir === 1 ? x1 + fs * 0.05 : x0 - fs * 0.05;
      while (dir === 1 ? px < endX : px > endX) {
        px += dir * step * (0.75 + rand() * 0.5);
        sign = -sign;
        const py = midY + sign * amp * (0.5 + rand() * 0.8) + (rand() - 0.5) * amp * 0.3;
        ctx.quadraticCurveTo(px - (dir * step) / 2, py + sign * amp * 0.6, px, py);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawLine(ctx, tokens, y, lineIndex) {
    const jitterRot = (state.jitter / 10) * 0.045;  // max ±~2.6°
    const jitterY = (state.jitter / 10) * state.fontSize * fontScale * 0.045;
    const spaceW = charW(ctx, ' ');
    let x = MARGIN.left;
    const rand = mulberry32(lineIndex * 7919 + 17);
    for (const token of tokens) {
      const startX = x;
      for (const { ch, color } of token.chars) {
        const w = charW(ctx, ch);
        const rot = (rand() - 0.5) * 2 * jitterRot;
        const dy = (rand() - 0.5) * 2 * jitterY;
        ctx.fillStyle = color || state.ink;
        ctx.save();
        ctx.translate(x + w / 2, y + dy);
        ctx.rotate(rot);
        ctx.fillText(ch, -w / 2, 0);
        ctx.restore();
        x += w;
      }
      if (token.scribble) {
        drawScribble(ctx, startX, x, y, rand, (token.chars[0] && token.chars[0].color) || state.ink);
      }
      // A slightly wider gap after a crossed-out fragment reads more natural.
      x += spaceW * (token.scribble ? 1.6 : 1) * (1 + (rand() - 0.5) * 0.2);
    }
  }

  function renderPage(lines, pageIndex, lineHeight) {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    canvas.className = 'page-canvas';
    const ctx = canvas.getContext('2d');
    drawPaper(ctx, lineHeight);
    ctx.font = canvasFont();
    ctx.textBaseline = 'alphabetic';
    lines.forEach((line, i) => {
      drawLine(ctx, line, MARGIN.top + i * lineHeight, pageIndex * 1000 + i);
    });
    return canvas;
  }

  // ── Lazy preview: placeholder slots, painted only near the viewport ──────
  // Long documents (up to MAX_PAGES) would be too heavy to keep as live
  // canvases all at once, so each page gets a fixed-ratio slot and the
  // observer paints/unpaints it as it scrolls in and out.
  function paintSlot(slot, idx) {
    if (slot.firstChild || !currentLayout.pages[idx]) return;
    slot.appendChild(renderPage(currentLayout.pages[idx], idx, currentLayout.lineHeight));
  }

  const pageObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const idx = Number(e.target.dataset.page);
      if (e.isIntersecting) {
        visiblePages.add(idx);
        paintSlot(e.target, idx);
      } else {
        visiblePages.delete(idx);
        e.target.replaceChildren();
      }
    }
  }, { rootMargin: '150% 0px' });

  // Clicking a preview page puts the caret at that page's text in the editor.
  function pageStartOffset(page) {
    for (const line of page) {
      for (const t of line) {
        if (t.start !== undefined) return t.start;
      }
    }
    return null;
  }

  pagesEl.addEventListener('click', (e) => {
    const slot = e.target.closest('.page-slot');
    if (!slot) return;
    const page = currentLayout.pages[Number(slot.dataset.page)];
    const off = page ? pageStartOffset(page) : null;
    if (off === null) return;
    inText.focus();
    inText.setSelectionRange(off, off);
  });

  function render() {
    currentLayout = layoutPages(state.text, state.colorRanges);

    let truncated = false;
    if (currentLayout.pages.length > MAX_PAGES) {
      currentLayout.pages = currentLayout.pages.slice(0, MAX_PAGES);
      truncated = true;
    }

    pageObserver.disconnect();
    const slots = currentLayout.pages.map((_, i) => {
      const slot = document.createElement('div');
      slot.className = 'page-slot';
      slot.dataset.page = i;
      slot.dataset.pagelabel = i + 1;
      slot.title = `Page ${i + 1} — click to jump to this page's text`;
      return slot;
    });
    pagesEl.replaceChildren(...slots);
    // Repaint what the user is looking at synchronously (no flicker while
    // typing); the observer lazily handles everything else.
    const paintNow = visiblePages.size ? visiblePages : new Set([0]);
    slots.forEach((slot, i) => {
      if (paintNow.has(i)) paintSlot(slot, i);
      pageObserver.observe(slot);
    });

    const n = currentLayout.pages.length;
    pageCountEl.textContent = truncated
      ? `${n} pages (capped at ${MAX_PAGES})`
      : `${n} page${n === 1 ? '' : 's'}`;

    updateCapacityCounter(currentLayout);
    refreshDocEstimate();
  }

  // Re-render only after the active handwriting font has actually loaded,
  // otherwise the canvas falls back to a default serif. Cached glyph widths
  // measured against the fallback font are dropped at that point.
  function renderWhenFontReady() {
    document.fonts.load(canvasFont())
      .then(() => {
        charWidthCache.clear();
        render();
      })
      .catch(render);
  }

  // ── Selection ink: per-range color overrides (Feature 4) ─────────────────
  // Ranges live on the plain textarea text as {start, end, color} and are
  // re-anchored on every edit by diffing old vs new text.
  function applyColorRange(start, end, color) {
    const next = [];
    for (const r of state.colorRanges) {
      if (r.end <= start || r.start >= end) {
        next.push(r);
        continue;
      }
      if (r.start < start) next.push({ start: r.start, end: start, color: r.color });
      if (r.end > end) next.push({ start: end, end: r.end, color: r.color });
    }
    if (color) next.push({ start, end, color });
    next.sort((a, b) => a.start - b.start);
    state.colorRanges = next;
  }

  function adjustColorRanges(oldText, newText) {
    if (state.colorRanges.length === 0) return;
    let p = 0;
    const maxP = Math.min(oldText.length, newText.length);
    while (p < maxP && oldText[p] === newText[p]) p++;
    let s = 0;
    while (s < maxP - p && oldText[oldText.length - 1 - s] === newText[newText.length - 1 - s]) s++;
    const delEnd = oldText.length - s;
    const delta = newText.length - oldText.length;
    const next = [];
    for (const r of state.colorRanges) {
      if (r.end <= p) {
        next.push(r);
      } else if (r.start >= delEnd) {
        next.push({ start: r.start + delta, end: r.end + delta, color: r.color });
      } else {
        // Straddles the edit — keep the untouched parts on each side.
        if (r.start < p) next.push({ start: r.start, end: Math.min(r.end, p), color: r.color });
        if (r.end > delEnd) next.push({ start: delEnd + delta, end: r.end + delta, color: r.color });
      }
    }
    state.colorRanges = next.filter((r) => r.end > r.start);
  }

  const selInkHint = $('selInkHint');
  const SEL_HINT_DEFAULT = 'Select text in your note above, then tap a color to ink just that part.';

  function applySelectionColor(color) {
    const start = inText.selectionStart;
    const end = inText.selectionEnd;
    if (start === end) {
      selInkHint.textContent = 'Nothing selected — highlight some text in the note first.';
      return;
    }
    selInkHint.textContent = SEL_HINT_DEFAULT;
    applyColorRange(start, end, color);
    render();
  }

  $('selInkPicker').addEventListener('mousedown', (e) => {
    // Keep the textarea's selection alive while clicking a swatch.
    if (e.target.closest('.ink-swatch, .sel-reset')) e.preventDefault();
  });

  $('selInkPicker').addEventListener('click', (e) => {
    const el = e.target.closest('[data-selink]');
    if (!el) return;
    applySelectionColor(el.dataset.selink === 'default' ? null : el.dataset.selink);
  });

  $('selInkCustom').addEventListener('input', (e) => applySelectionColor(e.target.value));

  // ── Controls ──────────────────────────────────────────────────────────────
  let debounceTimer = null;
  inText.addEventListener('input', () => {
    adjustColorRanges(state.text, inText.value);
    state.text = inText.value;
    lengthWarning.hidden = state.text.length <= LONG_TEXT_CHARS;
    exportError.hidden = true;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(render, 120);
  });

  $('fontPicker').addEventListener('click', (e) => {
    const chip = e.target.closest('.font-chip');
    if (!chip) return;
    document.querySelectorAll('.font-chip').forEach((c) => c.classList.remove('is-active'));
    chip.classList.add('is-active');
    state.font = chip.dataset.font;
    renderWhenFontReady();
  });

  $('paperPicker').addEventListener('click', (e) => {
    const seg = e.target.closest('.seg');
    if (!seg) return;
    document.querySelectorAll('#paperPicker .seg').forEach((s) => s.classList.remove('is-active'));
    seg.classList.add('is-active');
    state.paper = seg.dataset.paper;
    render();
  });

  $('inkPicker').addEventListener('click', (e) => {
    const swatch = e.target.closest('.ink-swatch');
    if (!swatch) return;
    document.querySelectorAll('.ink-swatch').forEach((s) => s.classList.remove('is-active'));
    swatch.classList.add('is-active');
    state.ink = swatch.dataset.ink;
    render();
  });

  $('inkCustom').addEventListener('input', (e) => {
    document.querySelectorAll('.ink-swatch').forEach((s) => s.classList.remove('is-active'));
    state.ink = e.target.value;
    render();
  });

  $('optSize').addEventListener('input', (e) => {
    state.fontSize = Number(e.target.value);
    $('sizeVal').textContent = e.target.value;
    render();
  });

  $('optSpacing').addEventListener('input', (e) => {
    state.lineSpacing = Number(e.target.value);
    $('spacingVal').textContent = e.target.value;
    render();
  });

  $('mistakePicker').addEventListener('click', (e) => {
    const seg = e.target.closest('.seg');
    if (!seg) return;
    document.querySelectorAll('#mistakePicker .seg').forEach((s) => s.classList.remove('is-active'));
    seg.classList.add('is-active');
    state.mistakes = Number(seg.dataset.mistakes);
    render();
  });

  const JITTER_LABELS = ['Typed', 'Tidy', 'Tidy', 'Neat', 'Neat', 'Natural', 'Natural', 'Hasty', 'Hasty', 'Frantic', 'Frantic'];
  $('optJitter').addEventListener('input', (e) => {
    state.jitter = Number(e.target.value);
    $('jitterVal').textContent = JITTER_LABELS[state.jitter];
    render();
  });

  // ── Export ────────────────────────────────────────────────────────────────
  function requireContent() {
    if (state.text.trim() === '') {
      exportError.textContent = 'Nothing to export yet — write something first.';
      exportError.hidden = false;
      inText.focus();
      return false;
    }
    exportError.hidden = true;
    return true;
  }

  // Yield the main thread between rendered pages. MessageChannel is a
  // macrotask that isn't throttled in background tabs, unlike setTimeout.
  function yieldToUI() {
    return new Promise((r) => {
      const mc = new MessageChannel();
      mc.port1.onmessage = r;
      mc.port2.postMessage(null);
    });
  }

  function downloadBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // A4 in mm; JPEG keeps multi-page files small (paper backgrounds are light).
  async function buildPdf(onProgress) {
    const pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', compress: true });
    const pages = currentLayout.pages;
    for (let i = 0; i < pages.length; i++) {
      if (i > 0) pdf.addPage();
      const canvas = renderPage(pages[i], i, currentLayout.lineHeight);
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, 210, 297);
      if (onProgress) onProgress(i + 1, pages.length);
      await yieldToUI();
    }
    return pdf;
  }

  const EXPORT_NOTE_DEFAULT = exportNote.textContent;

  $('exportPng').addEventListener('click', () => {
    if (!requireContent()) return;
    renderPage(currentLayout.pages[0], 0, currentLayout.lineHeight).toBlob((blob) => {
      downloadBlob(blob, 'quillnote.png');
    }, 'image/png');
    if (currentLayout.pages.length > 1) {
      exportNote.textContent = `PNG saved page 1 of ${currentLayout.pages.length} — use PDF for the whole note`;
    }
  });

  $('exportPdf').addEventListener('click', async () => {
    if (!requireContent()) return;
    const btn = $('exportPdf');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const pdf = await buildPdf((done, total) => {
        if (total > 3) exportNote.textContent = `Rendering page ${done} of ${total}…`;
      });
      pdf.save('quillnote.pdf');
    } finally {
      btn.disabled = false;
      exportNote.textContent = EXPORT_NOTE_DEFAULT;
    }
  });

  // ── Document conversion: PDF/DOCX → handwritten pages (Feature 3) ────────
  // Extraction, layout, rendering, and bundling all happen client-side. The
  // heavy libraries load lazily from the CDN the first time they're needed.
  const MAX_DOC_CHARS = 400000;

  const docFile = $('docFile');
  const docStatus = $('docStatus');
  const docEstimate = $('docEstimate');
  const docEstimateText = $('docEstimateText');
  const docZipBtn = $('docZip');
  const docPdfBtn = $('docPdf');
  const docProgress = $('docProgress');
  const docProgressBar = $('docProgressBar');

  const docState = { text: '', name: '' };

  const scriptCache = {};
  function loadScript(src) {
    if (!scriptCache[src]) {
      scriptCache[src] = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = resolve;
        s.onerror = () => reject(new Error('Could not load a required library — check your connection.'));
        document.head.appendChild(s);
      });
    }
    return scriptCache[src];
  }

  async function loadPdfJs() {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
    const lib = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
    lib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    return lib;
  }

  async function extractPdfText(file) {
    const pdfjs = await loadPdfJs();
    let doc;
    try {
      doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    } catch (e) {
      if (e && e.name === 'PasswordException') {
        throw new Error('This PDF is password-protected. Remove the password and try again.');
      }
      throw new Error('Could not read this PDF — the file appears to be corrupted or not a real PDF.');
    }
    const pageTexts = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      pageTexts.push(content.items.map((it) => it.str).join(' ').replace(/\s+/g, ' ').trim());
    }
    const text = pageTexts.filter(Boolean).join('\n\n');
    if (!text) {
      throw new Error('No selectable text in this PDF — it looks scanned (image-only), which is not supported.');
    }
    return { text, note: `${doc.numPages}-page PDF` };
  }

  async function extractDocxText(file) {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js');
    let value;
    try {
      ({ value } = await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() }));
    } catch (e) {
      throw new Error('Could not read this document — it may be corrupted or not a valid .docx file.');
    }
    const text = value.replace(/\n{3,}/g, '\n\n').trim();
    if (!text) throw new Error('That document appears to be empty.');
    return { text, note: 'DOCX document' };
  }

  // Page estimate straight from the Feature 2 capacity math: measured glyph
  // widths of the document's own text at the current settings.
  function estimateDocPages(text) {
    measureCtx.font = canvasFont();
    const maxWidth = PAGE_W - MARGIN.left - MARGIN.right;
    const sample = text.slice(0, 1000);
    let w = 0;
    for (const ch of sample) w += charW(measureCtx, ch);
    const avgW = w / sample.length;
    const charsPerLine = Math.max(1, Math.floor(maxWidth / avgW));
    const lineHeight = Math.round(state.fontSize * fontScale * state.lineSpacing);
    const linesPerPage = Math.max(1, Math.floor((PAGE_H - MARGIN.top - MARGIN.bottom) / lineHeight));
    let lines = 0;
    for (const para of text.split('\n')) {
      lines += para.trim() === '' ? 1 : Math.ceil(para.length / charsPerLine);
    }
    return Math.max(1, Math.ceil(lines / linesPerPage));
  }

  function refreshDocEstimate(sourceNote) {
    if (!docState.text) return;
    if (sourceNote) docState.note = sourceNote;
    const n = estimateDocPages(docState.text);
    docEstimateText.textContent =
      `${docState.name} (${docState.note}, ${docState.text.length.toLocaleString()} characters) → ` +
      `approximately ${n} handwritten page${n === 1 ? '' : 's'} with the current settings. ` +
      'Loading replaces the note currently in the editor.';
    docEstimate.hidden = false;
  }

  function setDocStatus(msg, isError) {
    docStatus.textContent = msg;
    docStatus.classList.toggle('is-error', !!isError);
    docStatus.hidden = !msg;
  }

  docFile.addEventListener('change', async () => {
    const file = docFile.files[0];
    docFile.value = '';
    if (!file) return;
    docState.text = '';
    docEstimate.hidden = true;
    const name = file.name.toLowerCase();
    if (name.endsWith('.doc') && !name.endsWith('.docx')) {
      setDocStatus('Legacy .doc files are not supported — save it as .docx in your word processor first.', true);
      return;
    }
    setDocStatus(`Reading ${file.name} on this device…`, false);
    try {
      const { text, note } = name.endsWith('.pdf')
        ? await extractPdfText(file)
        : await extractDocxText(file);
      docState.name = file.name;
      docState.text = text.length > MAX_DOC_CHARS ? text.slice(0, MAX_DOC_CHARS) : text;
      setDocStatus(text.length > MAX_DOC_CHARS
        ? `That document is huge — using the first ${MAX_DOC_CHARS.toLocaleString()} characters.`
        : '', text.length > MAX_DOC_CHARS);
      refreshDocEstimate(note);
    } catch (e) {
      setDocStatus(e.message, true);
    }
  });

  // Load the extracted text into the regular editor so the user can review
  // and edit every page — same textarea, capacity counter, selection inks,
  // and scribble settings as a manual note — before downloading the bundle.
  $('docLoad').addEventListener('click', () => {
    if (!docState.text) return;
    state.colorRanges = [];
    state.text = docState.text;
    inText.value = docState.text;
    lengthWarning.hidden = state.text.length <= LONG_TEXT_CHARS;
    render();
    docEstimate.hidden = true;
    $('docDownload').hidden = false;
    setDocStatus(`Loaded ${docState.name} — review and edit the note above, then download.`, false);
    inText.focus();
    inText.setSelectionRange(0, 0);
    inText.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  let docGenerating = false;

  // Bundles are built from the *current editor state* (currentLayout), so
  // any edits, recolored ranges, and scribble settings are exactly what
  // lands in the ZIP/PDF — identical to the live preview.
  async function generateDocBundle(kind) {
    if (docGenerating) return;
    if (state.text.trim() === '') {
      setDocStatus('The editor is empty — nothing to bundle.', true);
      return;
    }
    docGenerating = true;
    docZipBtn.disabled = docPdfBtn.disabled = true;
    docProgress.hidden = false;
    try {
      await document.fonts.load(canvasFont()).catch(() => {});
      const pages = currentLayout.pages;
      const progress = (done, total) => {
        docProgressBar.style.width = `${Math.round((done / total) * 100)}%`;
        setDocStatus(`Writing page ${done} of ${total}…`, false);
      };
      if (kind === 'zip') {
        const zip = new window.JSZip();
        for (let i = 0; i < pages.length; i++) {
          const canvas = renderPage(pages[i], i, currentLayout.lineHeight);
          const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
          zip.file(`quillnote-page-${String(i + 1).padStart(3, '0')}.png`, blob);
          progress(i + 1, pages.length);
          await yieldToUI();
        }
        setDocStatus('Packing ZIP…', false);
        downloadBlob(await zip.generateAsync({ type: 'blob' }), 'quillnote-pages.zip');
      } else {
        (await buildPdf(progress)).save('quillnote-document.pdf');
      }
      setDocStatus(
        `Done — ${pages.length} handwritten page${pages.length === 1 ? '' : 's'} ` +
        `${kind === 'zip' ? 'zipped as PNGs' : 'saved as a PDF'}.`,
        false
      );
    } catch (e) {
      setDocStatus(e.message || 'Something went wrong while generating pages.', true);
    } finally {
      docGenerating = false;
      docZipBtn.disabled = docPdfBtn.disabled = false;
      docProgress.hidden = true;
      docProgressBar.style.width = '0%';
    }
  }

  docZipBtn.addEventListener('click', async () => {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
    generateDocBundle('zip');
  });
  docPdfBtn.addEventListener('click', () => generateDocBundle('pdf'));

  // ── First paint ───────────────────────────────────────────────────────────
  state.text = inText.value;
  render();                 // immediate paint (may use fallback font briefly)
  renderWhenFontReady();    // crisp repaint once Caveat arrives
  document.fonts.ready.then(() => {
    charWidthCache.clear();
    render();
  });
})();
