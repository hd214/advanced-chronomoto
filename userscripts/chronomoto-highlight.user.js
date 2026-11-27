// ==UserScript==
// @name         Chronomoto – Row Highlighter
// @namespace    https://github.com/hd214/advanced-chronomoto
// @version      6.2
// @description  Highlights the row matching a rider number (No. column = col[2]).
// @author       hd214
// @match        https://live.chronomoto.com/*
// @exclude      https://live.chronomoto.com/archive*
// @grant        GM_setValue
// @grant        GM_getValue
// @run-at       document-idle
// @homepageURL  https://github.com/hd214/advanced-chronomoto
// @updateURL    https://raw.githubusercontent.com/hd214/advanced-chronomoto/main/userscripts/chronomoto-highlight.user.js
// @downloadURL  https://raw.githubusercontent.com/hd214/advanced-chronomoto/main/userscripts/chronomoto-highlight.user.js
// @license      GPL-3.0-or-later
// ==/UserScript==

// Runs as a Tampermonkey/Violentmonkey userscript and as a content script of the kiosk
// extension (userscripts/manifest.json). Inside the split view the rider number comes from
// the frame URL (#cm-hl=214) and no panel is shown.

(function () {
  'use strict';

  // CONFIG — edit this line after install
  const DEFAULT_NO = '';        // e.g. '214'

  const STORAGE_KEY  = 'cm_highlight_no';
  const POLL_MS      = 700;
  const HL_BG        = '#FFD600';
  const HL_FG        = '#000000';
  const HL_BORDER    = '3px solid #FF3300';
  const NO_COL_INDEX = 2;

  // Userscript storage when available, the page's localStorage otherwise (kiosk extension).
  function load(key, fallback) {
    try { if (typeof GM_getValue === 'function') return GM_getValue(key, fallback); } catch (_) {}
    try { const v = localStorage.getItem(key); return v === null ? fallback : v; } catch (_) { return fallback; }
  }
  function save(key, val) {
    try { if (typeof GM_setValue === 'function') return GM_setValue(key, val); } catch (_) {}
    try { localStorage.setItem(key, val); } catch (_) {}
  }

  const HASH_NO = new URLSearchParams(location.hash.slice(1)).get('cm-hl');
  const target = () => (HASH_NO !== null ? HASH_NO : load(STORAGE_KEY, DEFAULT_NO)).trim();

  let setStatus = () => {};

  function cellText(td) {
    return (td.innerText || td.textContent || '').trim();
  }

  function clearHighlights() {
    document.querySelectorAll('[data-cm-hl]').forEach(el => {
      el.removeAttribute('data-cm-hl');
      ['background', 'background-color', 'color', 'outline', 'box-shadow', 'font-weight']
        .forEach(p => el.style.removeProperty(p));
    });
  }

  function highlightRow(tr) {
    const mark = el => {
      el.setAttribute('data-cm-hl', '1');
      el.style.setProperty('background',       HL_BG,  'important');
      el.style.setProperty('background-color', HL_BG,  'important');
      el.style.setProperty('color',            HL_FG,  'important');
      el.style.setProperty('font-weight',      'bold', 'important');
    };
    mark(tr);
    tr.style.setProperty('outline',    HL_BORDER,                 'important');
    tr.style.setProperty('box-shadow', '0 0 0 2px #FF3300 inset', 'important');
    tr.querySelectorAll('td, td *').forEach(mark);
  }

  function getDataTable() {
    for (const t of document.querySelectorAll('table')) {
      const rows = t.querySelectorAll('tr');
      if (rows.length < 5) continue;
      for (let ri = 0; ri < Math.min(rows.length, 6); ri++) {
        const cells = rows[ri].querySelectorAll('td');
        if (cells.length >= 4 && /^\d+$/.test(cellText(cells[NO_COL_INDEX]))) return t;
      }
    }
    return null;
  }

  function applyHighlight() {
    clearHighlights();
    const no = target();
    const table = no && getDataTable();
    if (!table) { setStatus(false); return; }

    let found = null;
    table.querySelectorAll('tr').forEach(tr => {
      const cells = tr.querySelectorAll('td');
      if (cells.length >= 4 && cellText(cells[NO_COL_INDEX]) === no) {
        highlightRow(tr);
        found = found || tr;
      }
    });

    setStatus(!!found);
    // 'nearest' only scrolls when the row is off screen, so the leaders stay visible.
    if (found) found.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // Floating number panel (desktop userscript only).
  function createPanel() {
    const panel = document.createElement('div');
    panel.id = 'cm-hl-panel';
    Object.assign(panel.style, {
      position: 'fixed', top: '8px', right: '8px', zIndex: '2147483647',
      background: 'rgba(15,15,15,0.93)', color: '#fff',
      padding: '8px 14px', borderRadius: '8px',
      fontFamily: 'monospace', fontSize: '14px',
      boxShadow: '0 2px 14px rgba(0,0,0,0.6)',
      display: 'flex', alignItems: 'center', gap: '8px',
      userSelect: 'none', pointerEvents: 'auto',
    });

    const lbl = document.createElement('span');
    lbl.textContent = '🏁 No:';

    const input = document.createElement('input');
    Object.assign(input.style, {
      width: '62px', padding: '4px 8px', borderRadius: '4px',
      border: '2px solid #FFD600', background: '#111',
      color: '#FFD600', fontSize: '15px',
      fontFamily: 'monospace', fontWeight: 'bold', textAlign: 'center',
    });
    input.type = 'text';
    input.placeholder = 'e.g. 214';
    input.value = target();

    const dot = document.createElement('span');
    dot.textContent = '⬤';
    dot.style.color = '#555';
    dot.title = 'Status';

    panel.append(lbl, input, dot);
    document.body.appendChild(panel);

    setStatus = found => {
      dot.style.color = found ? '#00E676' : '#FF1744';
      dot.title = found ? '✓ Found' : '✗ Not found';
    };

    input.addEventListener('input', () => {
      save(STORAGE_KEY, input.value.trim());
      applyHighlight();
    });

    // Click a No. cell to pick that rider.
    document.addEventListener('click', e => {
      const td = e.target.closest('td');
      const tr = td && td.closest('tr');
      if (!tr) return;
      const cells = Array.from(tr.querySelectorAll('td'));
      if (cells.length < 4 || cells.indexOf(td) !== NO_COL_INDEX) return;
      const val = cellText(td);
      if (!/^\d+$/.test(val)) return;
      input.value = val;
      save(STORAGE_KEY, val);
      applyHighlight();
    }, true);
  }

  if (HASH_NO === null) createPanel();

  let busy = false;
  function scheduleApply() {
    if (busy) return;
    busy = true;
    requestAnimationFrame(() => {
      applyHighlight();
      busy = false;
    });
  }

  new MutationObserver(scheduleApply).observe(document.body, {
    childList: true, subtree: true, characterData: true,
  });
  setInterval(scheduleApply, POLL_MS);
  scheduleApply();
})();
