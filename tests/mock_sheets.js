// A small stand-in for SpreadsheetApp: a grid of values and formulas with the methods the tracker uses.
function makeSheets() {
  const files = {}; const state = { failOpen: 0, opens: 0, failSet: 0 };
  let n = 1;
  function sheet(ss, name) {
    let rows = 1000; const cells = {}; let hidden = false; const meta = { formats: {}, rules: [], charts: 0, filter: false, hiddenCols: [] };
    const k = (r, c) => r + ',' + c;
    const sh = {
      getName: () => name, setName: (x) => { name = x; return sh; }, getMaxRows: () => rows,
      insertRowsAfter: (at, m) => { rows += m; }, insertRowsBefore: (at, m) => { if (at > rows) throw new Error('bad row'); for (const key of Object.keys(cells)) if (+key.split(',')[0] >= at) throw new Error('mock: data below inserted rows'); rows += m; },
      getLastRow: () => Object.keys(cells).reduce((m, key) => Math.max(m, +key.split(',')[0]), 0),
      setFrozenRows() {}, setFrozenColumns() {}, setColumnWidth() {}, hideColumns: (a, b) => meta.hiddenCols.push([a, b]), hideSheet: () => { hidden = true; }, isSheetHidden: () => hidden,
      setConditionalFormatRules: (r) => { meta.rules = r; }, setHiddenGridlines() {}, meta, cells,
      newChart: () => { const b = new Proxy({}, { get: (t, p) => p === 'build' ? () => ({}) : () => b }); return b; }, insertChart: () => { meta.charts++; },
      getRange: (a, c, h = 1, w = 1) => {
        if (typeof a === 'string') { const m = a.match(/^([A-Z])(\d+)$/); if (!m) throw new Error('mock range ' + a); c = m[1].charCodeAt(0) - 64; a = +m[2]; }
        if (a < 1 || c < 1 || h < 1 || w < 1) throw new Error('The number of rows in the range must be at least 1.');
        if (a + h - 1 > rows) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
        const put = (r, col, v) => {
          if (typeof v === 'string' && /^=/.test(v)) cells[k(r, col)] = { f: v, v: /HYPERLINK/.test(v) ? 'Open' : 0 };
          else if (v === '' || v == null) delete cells[k(r, col)];
          else { if (typeof v === 'number' && isNaN(v)) throw new Error('NaN'); if (v instanceof Date || Object.prototype.toString.call(v) === '[object Date]') { if (isNaN(+v)) throw new Error('bad date'); }
            cells[k(r, col)] = { v: typeof v === 'string' ? v.replace(/^'/, '') : v }; }
        };
        const R = {
          getValues: () => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => (cells[k(a + i, c + j)] || { v: '' }).v)),
          getFormulas: () => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => (cells[k(a + i, c + j)] || {}).f || '')),
          setValues: (m) => { if (state.failSet > 0) { state.failSet--; throw new Error('Service Spreadsheets timed out'); }
            if (m.length !== h || m.some(x => x.length !== w)) throw new Error(`size mismatch: ${m.length}x${m[0] && m[0].length} vs ${h}x${w}`);
            m.forEach((row, i) => { for (let j = 0; j < w; j++) { if (row[j] === undefined) throw new Error('undefined cell ' + i + ',' + j); put(a + i, c + j, row[j]); } }); return R; },
          setValue: (v) => { put(a, c, v); return R; },
          clearContent: () => { for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) delete cells[k(a + i, c + j)]; return R; },
          setNumberFormats: (m) => { if (m.length !== h || m[0].length !== w) throw new Error('size'); return R; },
          createFilter: () => { meta.filter = true; },
        };
        for (const f of ['setFontWeight', 'setBackground', 'setFontColor', 'setVerticalAlignment', 'setHorizontalAlignment', 'setNumberFormat', 'setWrap', 'setDataValidation', 'setFontSize']) R[f] = () => R;
        return R;
      },
    };
    return sh;
  }
  const chain = (props) => { const b = new Proxy(props || {}, { get: (t, p) => p === 'build' ? () => ({ ...t }) : (...a) => { t[p] = a; return b; } }); return b; };
  return { files, state, app: {
    create: (nm) => { const id = 'SS' + n++; const list = []; const ss = {
      getId: () => id, getUrl: () => 'https://docs.google.com/spreadsheets/d/' + id, getName: () => nm, setSpreadsheetLocale() {}, setSpreadsheetTimeZone() {},
      getSheets: () => list, getSheetByName: (x) => list.find(s => s.getName() === x) || null,
      insertSheet: (x, i) => { if (list.some(s => s.getName() === x)) throw new Error('exists'); const s = sheet(ss, x); if (i === undefined) list.push(s); else list.splice(i, 0, s); return s; } };
      list.push(sheet(ss, 'Sheet1')); files[id] = ss; return ss; },
    openById: (id) => { state.opens++; if (state.failOpen > 0) { state.failOpen--; throw new Error('Service Spreadsheets failed while accessing document'); } if (!files[id]) throw new Error('Unexpected error while getting the method or property openById'); return files[id]; },
    newDataValidation: () => chain(), newConditionalFormatRule: () => chain(),
  } };
}
module.exports = { makeSheets };
