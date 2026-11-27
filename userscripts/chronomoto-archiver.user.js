// ==UserScript==
// @name         Chronomoto Archiver
// @namespace    https://github.com/hd214/advanced-chronomoto
// @version      2.8
// @description  Auto-saves race results when finished; dashboard view + CSV export.
// @author       hd214
// @match        https://live.chronomoto.com/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @run-at       document-idle
// @homepageURL  https://github.com/hd214/advanced-chronomoto
// @updateURL    https://raw.githubusercontent.com/hd214/advanced-chronomoto/main/userscripts/chronomoto-archiver.user.js
// @downloadURL  https://raw.githubusercontent.com/hd214/advanced-chronomoto/main/userscripts/chronomoto-archiver.user.js
// @license      GPL-3.0-or-later
// ==/UserScript==

// Runs as a Tampermonkey/Violentmonkey userscript and as a content script of the kiosk
// extension (userscripts/manifest.json); without the GM_* API it uses localStorage.
// Inside the split view it also reports flag / time-to-go / "no active event" to the
// parent page, and takes the category filter from the frame URL (#cm-filter=YT125%202T).

(function () {
  'use strict';

  // CONFIG — edit this line after install
  const FILTER_TEXT_DEFAULT = '';   // e.g. 'YT125 2T' — leave empty to save all races

  const STORAGE_KEY = 'chronomoto_archives';
  const FILTER_KEY  = 'chronomoto_filter_enabled';
  const POLL_MS     = 2000;         // the live page itself refreshes every 2 s
  const MAX_RACES   = 100;          // oldest races are dropped (browser storage is ~5 MB)
  const ARCHIVE_URL = 'https://live.chronomoto.com/archive';
  const FRAMED      = window.top !== window;

  const HASH_FILTER = new URLSearchParams(location.hash.slice(1)).get('cm-filter');
  const FILTER_TEXT = HASH_FILTER !== null ? HASH_FILTER : FILTER_TEXT_DEFAULT;

  // Userscript storage when available, the page's localStorage otherwise (kiosk extension).
  function gmGet(key, fallback) {
    try { if (typeof GM_getValue === 'function') return GM_getValue(key, fallback); } catch (_) {}
    try { const v = localStorage.getItem(key); return v === null ? fallback : v; } catch (_) { return fallback; }
  }
  function gmSet(key, val) {
    try { if (typeof GM_setValue === 'function') return GM_setValue(key, val); } catch (_) {}
    try { localStorage.setItem(key, val); } catch (_) {}
  }

  let filterEnabled = HASH_FILTER !== null || gmGet(FILTER_KEY, 'false') === 'true';

  function loadArchives() {
    try { return JSON.parse(gmGet(STORAGE_KEY, '[]')) || []; }
    catch (_) { return []; }
  }
  function saveArchives(arr) {
    gmSet(STORAGE_KEY, JSON.stringify(arr));
  }

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ── Scraping the live page ────────────────────────────────────────────────

  // Truncate a session title to at most 2 dash-separated segments,
  // e.g. "Classic 4+ Kupa - Mért edzés 2 - Qualifying 2 (Qualifying)"
  //   → "Classic 4+ Kupa - Mért edzés 2"
  function truncateAtSecondDash(str) {
    const parts = str.split(' - ');
    return parts.length <= 2 ? str : parts.slice(0, 2).join(' - ');
  }

  // Session-type keywords that identify a real session name (not category tabs)
  const SESSION_RE = /free\s*practice|qualifying|futam|race|edzés|training|warm.?up/i;
  // Category filter tab text to ignore — short tokens like "ALL", "Classic 4", "Classic 4+"
  const CAT_TAB_RE = /^(all|classic|formula|open|junior|senior|hobby|cup|kupa)[\s\d+]*$/i;
  const NOISE_RE   = /flag\s+status|kattints|pdf|copyright/i;

  function scrapeCategory(bodyText) {
    // 1. A dedicated session-info element
    for (const sel of [
      '.session-name', '.session-title', '.race-name', '.race-title',
      '.event-name', '.event-title', '[class*="session"]', '[class*="race-info"]',
      '[id*="session"]', '[id*="race-name"]',
    ]) {
      const el = document.querySelector(sel);
      const t = el ? el.innerText.trim() : '';
      if (t.length > 3 && t.length < 300 && !CAT_TAB_RE.test(t)) return truncateAtSecondDash(t);
    }

    const lines = bodyText.split(/[\n\r]+/).map(l => l.trim()).filter(Boolean);

    // 2a. "Event - Session" lines with a session keyword
    for (const line of lines) {
      if (line.includes(' - ') && SESSION_RE.test(line) && line.length < 300 && !NOISE_RE.test(line)) {
        return truncateAtSecondDash(line);
      }
    }
    // 2b. Any line with a session keyword
    for (const line of lines) {
      if (SESSION_RE.test(line) && line.length > 4 && line.length < 200
          && !CAT_TAB_RE.test(line) && !NOISE_RE.test(line)) {
        return line;
      }
    }

    // 3. "Filter for Category" (only if not ALL / a tab list)
    const m1 = bodyText.match(/Filter for Category[:\s]+([^\n\r]+)/i);
    if (m1) {
      const val = m1[1].trim();
      if (val && val.toUpperCase() !== 'ALL' && !CAT_TAB_RE.test(val)) return truncateAtSecondDash(val);
    }

    // 4. Channel path + timestamp so each session is still unique
    const seg = location.pathname.replace(/\/+$/, '').split('/').pop() || 'session';
    return seg + '_' + new Date().toISOString().slice(0, 16).replace('T', '_');
  }

  function scrapeFlag(bodyText) {
    const m = bodyText.match(/Flag\s+status\s*:\s*([^\n\r\t]+)/i);
    return m ? m[1].trim() : '';
  }

  // "Time to go: 12:34", "Time to go: 0:12:34", "Ttg: 45" → seconds (null if not shown)
  function scrapeTimeToGo(bodyText) {
    const m = bodyText.match(/(?:time\s*to\s*go|ttg)\s*:?\s*(\d+(?:\s*:\s*\d{1,2}){0,2})/i);
    return m ? m[1].split(':').reduce((acc, p) => acc * 60 + parseInt(p, 10), 0) : null;
  }

  function scrapeTable() {
    for (const table of document.querySelectorAll('table')) {
      const rows = [...table.querySelectorAll('tr')];
      if (rows.length < 3) continue;

      const headerRowIdx = rows.findIndex(r =>
        [...r.querySelectorAll('td,th')].some(td => /^pos\.?$/i.test(td.innerText.trim())));
      if (headerRowIdx < 0) continue;

      const rawHeaders = [...rows[headerRowIdx].querySelectorAll('td,th')].map(td => td.innerText.trim());
      const firstHeaderEmpty = rawHeaders[0] === '';
      const usefulIdx = rawHeaders.map((h, i) => (h !== '' ? i : -1)).filter(i => i >= 0);
      const headers = usefulIdx.map(i => rawHeaders[i]);
      if (headers.length === 0) continue;

      const natHeaderIdx = headers.findIndex(h => /^nat\.?$/i.test(h));

      const dataRows = [];
      for (let i = headerRowIdx + 1; i < rows.length; i++) {
        const tds = [...rows[i].querySelectorAll('td')];
        if (tds.length === 0) continue;
        const cells = tds.map(td => td.innerText.trim());
        if (/flag\s+status/i.test(cells[0])) break;
        if (cells.every(c => c === '')) continue;

        let row;
        if (firstHeaderEmpty) {
          row = usefulIdx.map(idx => cells[idx] ?? '');
        } else {
          const shiftedTDs = tds.slice(1);
          const shifted    = cells.slice(1);
          row = usefulIdx.map((idx, pos) => {
            if (pos === natHeaderIdx) {
              const img = shiftedTDs[idx]?.querySelector('img');
              return img ? (img.alt || img.title || shifted[idx] || '') : (shifted[idx] ?? '');
            }
            return shifted[idx] ?? '';
          });
        }

        if (row.every(c => c === '')) continue;
        dataRows.push(row);
      }

      if (dataRows.length > 0) return [{ headers, rows: dataRows, natHeaderIdx }];
    }
    return [];
  }

  // ── Saving ────────────────────────────────────────────────────────────────

  let ownEntryId = null;   // entry this page saved during the current "Finished" phase

  function checkAndSave(bodyText) {
    if (!/finished/i.test(scrapeFlag(bodyText))) { ownEntryId = null; return; }

    const category = scrapeCategory(bodyText);
    if (filterEnabled && FILTER_TEXT && !category.includes(FILTER_TEXT)) return;

    const tables = scrapeTable();
    if (tables.length === 0) return;

    const sig = JSON.stringify(tables);
    const archives = loadArchives();
    // Already stored (e.g. the frame was reloaded, or another tab saved it)
    if (archives.some(a => a.category === category && JSON.stringify(a.tables) === sig)) return;

    // Results still settling after the flag: update our entry instead of adding another
    const own = ownEntryId && archives.find(a => a.id === ownEntryId);
    if (own) {
      own.tables = tables;
      own.savedAt = new Date().toLocaleString('en-US');
      saveArchives(archives);
      return;
    }

    const entry = {
      id:         Date.now(),
      category:   category,
      flagStatus: scrapeFlag(bodyText),
      savedAt:    new Date().toLocaleString('en-US'),
      tables:     tables,
    };
    archives.unshift(entry);
    saveArchives(archives.slice(0, MAX_RACES));
    ownEntryId = entry.id;

    showToast('✅ Saved: ' + category);
    console.log('[Chronomoto Archiver] Saved:', entry);
  }

  // Status for the split view (TTG bar, channel auto-switch)
  function reportStatus(bodyText) {
    try {
      window.parent.postMessage({
        type:    'chronomoto:status',
        flag:    scrapeFlag(bodyText),
        ttg:     scrapeTimeToGo(bodyText),
        noEvent: /no active event/i.test(bodyText),
      }, '*');
    } catch (_) {}
  }

  function poll() {
    const bodyText = document.body.innerText;
    checkAndSave(bodyText);
    if (FRAMED) reportStatus(bodyText);
  }

  // ── Buttons on the live page (standalone tab only) ────────────────────────

  function showToast(msg) {
    const t = document.createElement('div');
    t.textContent = msg;
    Object.assign(t.style, {
      position: 'fixed', bottom: '60px', right: '16px', zIndex: 99999,
      background: '#0a3d1f', color: '#00ff88', border: '1px solid #00ff88',
      borderRadius: '6px', padding: '10px 18px', fontFamily: 'monospace',
      fontSize: '13px', fontWeight: 'bold', boxShadow: '0 4px 20px #00000088',
      opacity: '1', transition: 'opacity 0.4s',
    });
    document.body.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 400); }, 3500);
  }

  const BTN_ID = 'chronomoto-archive-btn';
  const FILTER_BTN_ID = 'chronomoto-filter-btn';

  function updateFilterBtn() {
    const fb = document.getElementById(FILTER_BTN_ID);
    if (!fb) return;
    const on = filterEnabled;
    fb.textContent = on ? '🎯 ' + (FILTER_TEXT || 'Filter ON') : '⭕ Filter off';
    fb.style.color       = on ? '#ffaa00' : '#446688';
    fb.style.borderColor = on ? '#884400' : '#223344';
    fb.style.background  = on ? '#1a0800' : '#0a0a0f';
    fb.title = !on ? 'Filter OFF – all races saved. Click to enable.'
      : FILTER_TEXT ? 'Filter ON – only "' + FILTER_TEXT + '" is saved. Click to disable.'
      : 'Filter ON but FILTER_TEXT is empty – all races saved. Edit script CONFIG or click to disable.';
  }

  function ensureButtons() {
    if (document.getElementById(BTN_ID)) return;

    const fb = document.createElement('button');
    fb.id = FILTER_BTN_ID;
    Object.assign(fb.style, {
      position: 'fixed', bottom: '62px', right: '16px', zIndex: 2147483647,
      borderRadius: '5px', padding: '6px 14px', fontFamily: 'monospace',
      fontSize: '11px', fontWeight: 'bold', letterSpacing: '1px',
      cursor: 'pointer', border: '2px solid',
      boxShadow: '0 2px 12px #00000066', display: 'block', width: 'auto',
    });
    fb.addEventListener('click', () => {
      filterEnabled = !filterEnabled;
      gmSet(FILTER_KEY, String(filterEnabled));
      updateFilterBtn();
      showToast(filterEnabled
        ? (FILTER_TEXT ? '🎯 Filter ON: ' + FILTER_TEXT : '🎯 Filter ON (set FILTER_TEXT in script CONFIG)')
        : '⭕ Filter OFF – saving all races');
    });
    document.body.appendChild(fb);
    updateFilterBtn();

    const btn = document.createElement('a');
    btn.id          = BTN_ID;
    btn.href        = ARCHIVE_URL;
    btn.target      = '_blank';
    btn.textContent = '📋 Archive';
    Object.assign(btn.style, {
      position: 'fixed', bottom: '16px', right: '16px', zIndex: 2147483647,
      background: '#0a0a0f', color: '#ff4400', border: '2px solid #ff4400',
      borderRadius: '5px', padding: '8px 18px', fontFamily: 'monospace',
      fontSize: '13px', fontWeight: 'bold', textDecoration: 'none',
      cursor: 'pointer', boxShadow: '0 2px 16px #ff440044', letterSpacing: '1px',
      display: 'block',
    });
    btn.onmouseenter = () => { btn.style.background = '#1a0a00'; };
    btn.onmouseleave = () => { btn.style.background = '#0a0a0f'; };
    document.body.appendChild(btn);
  }

  // ── Archive dashboard (/archive) ──────────────────────────────────────────

  function renderDashboard() {
    document.title = 'Chronomoto Archive';

    document.head.innerHTML = `
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Chronomoto Archive</title>
      <style>
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
        body {
          background: #0b0d14; color: #c0c8d8;
          font-family: Arial, Helvetica, sans-serif; font-size: 14px;
          min-height: 100vh; display: flex; flex-direction: column;
        }
        .layout { display: flex; flex: 1; height: 100vh; overflow: hidden; }
        .main { flex: 1; overflow: auto; border-right: 1px solid #1a1e2e; }

        table { width: 100%; border-collapse: collapse; font-size: 14px; }
        thead tr { background: #10131e; border-bottom: 1px solid #0044aa; position: sticky; top: 0; z-index: 2; }
        thead th { padding: 7px 10px; text-align: left; color: #0088dd; font-weight: bold; white-space: nowrap; font-size: 13px; }
        tbody tr { border-bottom: 1px solid #12151f; transition: background 0.1s; }
        tbody tr:hover { background: #ffffff07; }
        tbody td { padding: 6px 10px; color: #a0aac0; white-space: nowrap; }

        td.col-pos { color: #0088dd !important; font-weight: bold; font-size: 15px; width: 44px; }
        td.col-dns { color: #334466 !important; }
        td.col-no  { color: #e0e8ff !important; font-weight: bold; width: 52px; }
        td.col-driver { color: #e0e8ff !important; }
        td.col-nat { font-size: 15px; letter-spacing: 1px; }

        tr.rank-1 td { background: #001428; }
        tr.rank-1 td.col-pos { color: #00ccff !important; }
        tr.rank-2 td { background: #000e1c; }
        tr.rank-3 td { background: #000a14; }

        .panel {
          width: 200px; flex-shrink: 0; background: #0e1018;
          display: flex; flex-direction: column; overflow-y: auto; border-left: 2px solid #0044aa;
        }
        .panel-section { padding: 8px 10px; border-bottom: 1px solid #1a1e2e; }
        .panel-label { font-size: 9px; letter-spacing: 2px; color: #2a3a60; text-transform: uppercase; margin-bottom: 6px; }

        .race-btn {
          display: block; width: 100%; text-align: left; background: transparent;
          border: none; border-left: 2px solid transparent; color: #4a5a80;
          font-size: 11px; font-family: Arial, sans-serif; padding: 5px 8px;
          cursor: pointer; line-height: 1.3; transition: all 0.12s; margin-bottom: 2px; border-radius: 2px;
        }
        .race-btn:hover { color: #88aadd; background: #ffffff06; }
        .race-btn.active { border-left-color: #0077cc; color: #88ccff; background: #0044aa18; }
        .race-btn .rb-title { display: block; }
        .race-btn .rb-time  { display: block; font-size: 9px; color: #2a3a60; margin-top: 1px; }
        .race-btn.active .rb-time { color: #2a4a80; }

        .act-btn {
          display: block; width: 100%; text-align: left; font-family: Arial, sans-serif;
          font-size: 11px; padding: 5px 8px; border-radius: 2px; cursor: pointer;
          border: 1px solid; margin-bottom: 4px; transition: background 0.12s;
        }
        .act-btn.csv  { color: #0088dd; border-color: #003366; background: transparent; }
        .act-btn.csv:hover  { background: #0044aa22; }
        .act-btn.del  { color: #334; border-color: #1a1e2e; background: transparent; }
        .act-btn.del:hover  { color: #ff5555; border-color: #551111; }
        .act-btn.clear { color: #441111; border-color: #1a1e2e; background: transparent; }
        .act-btn.clear:hover { color: #ff4444; border-color: #441111; }

        .empty {
          flex: 1; display: flex; align-items: center; justify-content: center;
          color: #1e2440; font-size: 13px; text-align: center; padding: 20px; line-height: 1.6;
        }
      </style>
    `;

    document.body.innerHTML = `
      <div class="layout">
        <div class="main" id="main"></div>
        <div class="panel" id="panel"></div>
      </div>
    `;

    function countryFlag(code) {
      if (!code || code.length !== 2) return code || '';
      return String.fromCodePoint(...[...code.toUpperCase()].map(ch => 0x1F1E6 + ch.charCodeAt(0) - 65));
    }

    // Columns hidden in the archive view; data is still saved and exported via CSV
    const HIDDEN_COLS = /^(nat\.?|vehicle|class|pic\.?)$/i;

    function buildTableHTML(t) {
      if (!t || !t.rows || t.rows.length === 0) return '';
      const h = t.headers || [];

      const visible = h.map(hdr => !HIDDEN_COLS.test(hdr.trim()));
      const visibleH = h.filter((_, i) => visible[i]);

      const posIdx    = visibleH.findIndex(x => /^pos/i.test(x));
      const noIdx     = visibleH.findIndex(x => /^no\.?$/i.test(x));
      const driverIdx = visibleH.findIndex(x => /driver/i.test(x));

      // Map original natHeaderIdx to its position among visible columns
      const origNatIdx = t.natHeaderIdx >= 0 ? t.natHeaderIdx : h.findIndex(x => /^nat\.?$/i.test(x));
      const natIdx = origNatIdx >= 0 && visible[origNatIdx]
        ? visible.slice(0, origNatIdx).filter(Boolean).length : -1;

      const headHTML = visibleH.map(hdr => `<th>${esc(hdr)}</th>`).join('');
      const bodyHTML = t.rows.map((row, ri) => {
        const visibleRow = row.filter((_, i) => visible[i]);
        const posVal = posIdx >= 0 ? (visibleRow[posIdx] || '') : '';
        const isDNS  = /dns|dnf|dsq/i.test(posVal);
        const rankCls = isDNS ? '' : (['rank-1', 'rank-2', 'rank-3'][ri] || '');
        const cells = visibleRow.map((cell, ci) => {
          let cls = '';
          let display = esc(cell);
          if      (ci === posIdx)    cls = isDNS ? 'col-pos col-dns' : 'col-pos';
          else if (ci === noIdx)     cls = 'col-no';
          else if (ci === driverIdx) cls = 'col-driver';
          else if (ci === natIdx && cell.length === 2) {
            display = countryFlag(cell) + ' ' + esc(cell);
            cls = 'col-nat';
          }
          return `<td class="${cls}">${display}</td>`;
        }).join('');
        return `<tr class="${rankCls}">${cells}</tr>`;
      }).join('');

      return `<table><thead><tr>${headHTML}</tr></thead><tbody>${bodyHTML}</tbody></table>`;
    }

    let currentIdx = 0;
    let knownCount = loadArchives().length;

    function render() {
      const data = loadArchives();
      const main  = document.getElementById('main');
      const panel = document.getElementById('panel');

      let panelHTML = '<div class="panel-section"><div class="panel-label">Races</div>';
      if (data.length === 0) {
        panelHTML += '<div style="font-size:11px;color:#1e2440;line-height:1.5">No saved races yet.</div>';
      } else {
        data.forEach((entry, idx) => {
          const active = idx === currentIdx ? ' active' : '';
          panelHTML += `<button class="race-btn${active}" data-idx="${idx}">
            <span class="rb-title">${esc(entry.category)}</span>
            <span class="rb-time">${esc(entry.savedAt)}</span>
          </button>`;
        });
      }
      panelHTML += '</div>';

      if (data.length > 0) {
        panelHTML += `<div class="panel-section">
          <div class="panel-label">Actions</div>
          <button class="act-btn csv" id="btn-csv">⬇ Download CSV</button>
          <button class="act-btn del" id="btn-del">✕ Delete</button>
        </div>`;
      }

      panelHTML += `<div class="panel-section" style="margin-top:auto">
        <button class="act-btn clear" id="btn-clear">🗑 Delete all</button>
      </div>`;

      panel.innerHTML = panelHTML;

      if (data.length === 0) {
        main.innerHTML = '<div class="empty">The script saves automatically<br>when "Flag status: Finished"<br>appears on the live timing page.</div>';
      } else {
        if (currentIdx >= data.length) currentIdx = 0;
        main.innerHTML = (data[currentIdx].tables || []).map(buildTableHTML).join('') ||
          '<div class="empty">No table data.</div>';
      }

      panel.querySelectorAll('[data-idx]').forEach(btn => {
        btn.addEventListener('click', () => {
          currentIdx = +btn.dataset.idx;
          render();
        });
      });

      document.getElementById('btn-csv')?.addEventListener('click', () => {
        const entry = loadArchives()[currentIdx];
        if (!entry) return;
        const lines = [];
        entry.tables.forEach(t => {
          if (t.headers?.length) lines.push(t.headers.join(';'));
          t.rows.forEach(r => lines.push(r.join(';')));
          lines.push('');
        });
        const a = document.createElement('a');
        a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(lines.join('\r\n'));
        a.download = 'chronomoto_' + entry.category.replace(/\s+/g, '_') + '_' + entry.id + '.csv';
        a.click();
      });

      document.getElementById('btn-del')?.addEventListener('click', () => {
        if (!confirm('Delete this race?')) return;
        const arr = loadArchives();
        arr.splice(currentIdx, 1);
        saveArchives(arr);
        currentIdx = Math.max(0, currentIdx - 1);
        render();
      });

      document.getElementById('btn-clear')?.addEventListener('click', () => {
        if (!confirm('Delete all saved results?')) return;
        saveArchives([]);
        currentIdx = 0;
        render();
      });
    }

    // Re-render when the live page (another frame or tab) saves a race; jump to the new one.
    function onArchivesChanged() {
      const count = loadArchives().length;
      if (count > knownCount) currentIdx = 0;
      knownCount = count;
      render();
    }
    window.addEventListener('storage', e => { if (e.key === STORAGE_KEY) onArchivesChanged(); });
    if (typeof GM_addValueChangeListener === 'function') {
      GM_addValueChangeListener(STORAGE_KEY, (key, oldVal, newVal, remote) => { if (remote) onArchivesChanged(); });
    }

    render();
  }

  // ── Start ─────────────────────────────────────────────────────────────────

  if (/^\/archive\/?$/i.test(location.pathname)) {
    renderDashboard();
  } else {
    if (!FRAMED) {
      ensureButtons();
      new MutationObserver(ensureButtons).observe(document.body, { childList: true });
    }
    poll();
    setInterval(poll, POLL_MS);
  }

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('📋 Open archive', () => window.open(ARCHIVE_URL, '_blank'));
  }
})();
