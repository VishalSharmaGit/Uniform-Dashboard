/**
 * Sync.gs - standalone Apps Script project (NOT bound to a sheet).
 * Every minute: (1) pastes pending dispatch results into FMS, (2) pushes sheet data to Supabase.
 *
 * Script Properties (Project Settings > Script properties):
 *   SUPABASE_URL          https://xxxx.supabase.co
 *   SUPABASE_SERVICE_KEY  service_role key   (secret - never commit it)
 * The account that owns this script must be able to edit the spreadsheets below.
 * Run setup() once, authorize, done.
 */
var SOURCES = [
  { key: 'report',  ssId: '1X-n25IqSHOqxDA7PguMq2g79sRnR0BP2JMPDzMAKsuw', sheet: 'Backend Data Dashboard For Client', mode: 'table' },
  { key: 'packing', ssId: '1X-n25IqSHOqxDA7PguMq2g79sRnR0BP2JMPDzMAKsuw', sheet: 'Dashboard For Client',              mode: 'table' },
  { key: 'flow',    ssId: '1x61_s5ps3UuSlbush52WQNpDdEumE4KeEZEZxvGnFAE', sheet: 'Uniform Flow',                      mode: 'table' },
  { key: 'pending', ssId: '1X-n25IqSHOqxDA7PguMq2g79sRnR0BP2JMPDzMAKsuw', sheet: 'Order to be Issued/ Pending',      mode: 'table', links: true },
  { key: 'allorders', ssId: '1X-n25IqSHOqxDA7PguMq2g79sRnR0BP2JMPDzMAKsuw', sheet: 'Form responses 1',                mode: 'table' },
  { key: 'fmsdb',    ssId: '1X-n25IqSHOqxDA7PguMq2g79sRnR0BP2JMPDzMAKsuw', sheet: 'DB_Format',                      mode: 'table' },
  { key: 'fms',     ssId: '1X-n25IqSHOqxDA7PguMq2g79sRnR0BP2JMPDzMAKsuw', sheet: 'FMS',                               mode: 'fms'   }
];
var FMS = { firstRow: 7, codeCol: 2, originalCol: 9, timestampCol: 67, remainingCol: 92 };
var CHUNK_ROWS = 1500;
var IMAGE_HEADER = /image|photo|picture/i;

function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('syncAll').timeBased().everyMinutes(1).create();
  var seen = {};                                   // a form submit in any of these spreadsheets syncs within seconds
  SOURCES.forEach(function (s) {
    if (seen[s.ssId]) return; seen[s.ssId] = 1;
    ScriptApp.newTrigger('onFormSubmitSync').forSpreadsheet(s.ssId).onFormSubmit().create();
  });
  syncAll();
}

/** Fires when a Google Form linked to one of the spreadsheets is submitted. Formulas need a few seconds to
 *  recalculate (next step appears), so sync twice: after ~4 s and again after ~15 s. Unchanged data is skipped. */
function onFormSubmitSync() {
  Utilities.sleep(4000); syncAll();
  Utilities.sleep(11000); syncAll();
}

function syncAll() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;                  // previous run still going
  try {
    var done = [];
    try { done = writebackFms_(); } catch (e) { console.error('writeback: ' + e); }
    SOURCES.forEach(function (s) {
      try { syncSource_(s); } catch (e) { console.error(s.key + ': ' + (e.stack || e)); }
    });
    markWritebackDone_(done);                       // only after FMS snapshot is fresh
  } finally { lock.releaseLock(); }
}

/* ---------------- Supabase REST ---------------- */
function sb_(path, method, body, prefer) {
  var p = PropertiesService.getScriptProperties();
  var url = p.getProperty('SUPABASE_URL'), key = p.getProperty('SUPABASE_SERVICE_KEY');
  if (!url || !key) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_KEY in Script Properties.');
  var h = { apikey: key, Authorization: 'Bearer ' + key };
  if (prefer) h.Prefer = prefer;
  var res = UrlFetchApp.fetch(url.replace(/\/$/, '') + '/rest/v1/' + path, {
    method: method || 'get', headers: h, contentType: 'application/json',
    payload: body === undefined ? undefined : JSON.stringify(body), muteHttpExceptions: true
  });
  var code = res.getResponseCode(), text = res.getContentText();
  if (code >= 300) throw new Error('Supabase ' + code + ': ' + text.slice(0, 300));
  return text ? JSON.parse(text) : null;
}

/* ---------------- sheet reading ---------------- */
function cell_(v, tz, withTime) {
  if (v === null || v === undefined || v === '') return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    if (isNaN(v.getTime()) || v.getFullYear() < 1900) return '';       // 31/12/1899 = blank formula result
    return Utilities.formatDate(v, tz, withTime ? 'yyyy-MM-dd HH:mm:ss' : 'yyyy-MM-dd');
  }
  if (typeof v === 'number') return v;
  return String(v).replace(/\u00a0/g, ' ').trim();
}

function findHeaderRow_(top, key) {
  if (key === 'packing') {
    for (var i = 0; i < top.length; i++) {
      var s = top[i].join('|');
      if (/client\s*name/i.test(s) && /current\s*status/i.test(s)) return i + 1;
    }
  }
  var counts = top.map(function (r) { return r.filter(function (x) { return String(x).trim() !== ''; }).length; });
  var max = Math.max.apply(null, counts);
  if (!max) return 0;
  return counts.findIndex(function (c) { return c >= Math.ceil(max * 0.7); }) + 1;
}

function readTable_(src) {
  var ss = SpreadsheetApp.openById(src.ssId), sh = ss.getSheetByName(src.sheet);
  if (!sh) throw new Error('Sheet not found: ' + src.sheet);
  var tz = ss.getSpreadsheetTimeZone(), lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  if (lastRow < 1 || lastCol < 1) return { headers: [], headerRow: 0, rows: [] };
  var top = sh.getRange(1, 1, Math.min(30, lastRow), lastCol).getDisplayValues();
  var hr = findHeaderRow_(top, src.key);
  if (!hr) return { headers: [], headerRow: 0, rows: [] };
  var headers = top[hr - 1].map(function (h) { return String(h).trim(); });
  var n = lastRow - hr;
  var values = n > 0 ? sh.getRange(hr + 1, 1, n, lastCol).getValues() : [];
  var tsCols = {};
  headers.forEach(function (h, c) { if (/^timestamp$/i.test(h)) tsCols[c] = 1; });
  if (src.links && n) headers.forEach(function (h, c) {                 // hyperlink cells -> real URL
    if (!h || !/link/i.test(h)) return;
    var rg = sh.getRange(hr + 1, c + 1, n, 1), rt = rg.getRichTextValues(), fm = rg.getFormulas();
    for (var r = 0; r < n; r++) {
      var url = '', t = rt[r][0];
      if (t) { url = t.getLinkUrl() || ''; var runs = t.getRuns(); for (var k = 0; k < runs.length && !url; k++) url = runs[k].getLinkUrl() || ''; }
      if (!url) { var m = /^=\s*HYPERLINK\(\s*"([^"]+)"/i.exec(fm[r][0] || ''); if (m) url = m[1]; }
      if (url) values[r][c] = url;
    }
  });
  headers.forEach(function (h, c) {                                     // =IMAGE("url") -> url
    if (!h || !IMAGE_HEADER.test(h) || !n) return;
    var f = sh.getRange(hr + 1, c + 1, n, 1).getFormulas();
    for (var r = 0; r < n; r++) {
      var m = f[r][0] && /^=\s*IMAGE\(\s*"([^"]+)"/i.exec(f[r][0]);
      if (m) values[r][c] = m[1];
    }
  });
  var rows = [];
  values.forEach(function (row) {
    var out = row.map(function (v, c) { return cell_(v, tz, tsCols[c]); });
    if (out.some(function (v) { return v !== ''; })) rows.push(out);
  });
  return { headers: headers, headerRow: hr, rows: rows };
}

function readFms_(src) {
  var sh = SpreadsheetApp.openById(src.ssId).getSheetByName(src.sheet);
  if (!sh) throw new Error('FMS sheet not found');
  var last = sh.getLastRow();
  if (last < FMS.firstRow) return { headers: ['sheetRow', 'code', 'original', 'remaining', 'timestamp'], headerRow: 0, rows: [] };
  var n = last - FMS.firstRow + 1;
  var col = function (c, disp) { var r = sh.getRange(FMS.firstRow, c, n, 1); return disp ? r.getDisplayValues() : r.getValues(); };
  var codes = col(FMS.codeCol, true), orig = col(FMS.originalCol), rem = col(FMS.remainingCol), ts = col(FMS.timestampCol, true);
  var rows = [];
  for (var i = 0; i < n; i++) {
    var code = String(codes[i][0]).replace(/\u00a0/g, ' ').trim();
    if (!code) continue;
    rows.push([FMS.firstRow + i, code, orig[i][0] === '' ? '' : orig[i][0], rem[i][0] === '' ? '' : rem[i][0], String(ts[i][0]).trim() ? '1' : '']);
  }
  return { headers: ['sheetRow', 'code', 'original', 'remaining', 'timestamp'], headerRow: 0, rows: rows };
}

/* ---------------- push (only changed chunks) ---------------- */
function hash_(s) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, s, Utilities.Charset.UTF_8));
}

function syncSource_(src) {
  var d = src.mode === 'fms' ? readFms_(src) : readTable_(src);
  var props = PropertiesService.getScriptProperties();
  var stateKey = 'HASHES_' + src.key;
  var prev = {}; try { prev = JSON.parse(props.getProperty(stateKey) || '{}'); } catch (e) {}
  var next = { chunks: [], head: hash_(JSON.stringify([d.headers, d.headerRow, d.rows.length])) };
  var changed = prev.head !== next.head;
  for (var start = 0, ci = 0; start < d.rows.length; start += CHUNK_ROWS, ci++) {
    var slice = d.rows.slice(start, start + CHUNK_ROWS), h = hash_(JSON.stringify(slice));
    next.chunks.push(h);
    if (!prev.chunks || prev.chunks[ci] !== h) {
      sb_('sheet_rows?on_conflict=sheet_key,row_num', 'post',
        slice.map(function (r, i) { return { sheet_key: src.key, row_num: start + i + 1, data: r }; }),
        'resolution=merge-duplicates,return=minimal');
      changed = true;
    }
  }
  if (!changed) return;
  sb_('rpc/sync_finish', 'post', { p_key: src.key, p_headers: d.headers, p_header_row: d.headerRow,
      p_row_count: d.rows.length, p_hash: next.head });                 // trims extra rows + bumps synced_at (realtime)
  props.setProperty(stateKey, JSON.stringify(next));
}

/* ---------------- FMS write-back ---------------- */
function writebackFms_() {
  var pending = sb_('fms_writeback?done_at=is.null&order=id.asc&limit=200', 'get');
  if (!pending || !pending.length) return [];
  var src = SOURCES.filter(function (s) { return s.key === 'fms'; })[0];
  var sh = SpreadsheetApp.openById(src.ssId).getSheetByName(src.sheet);
  var last = sh.getLastRow(), n = Math.max(0, last - FMS.firstRow + 1);
  var codes = n ? sh.getRange(FMS.firstRow, FMS.codeCol, n, 1).getDisplayValues() : [];
  var done = [];
  pending.forEach(function (w) {
    var row = w.sheet_row, at = row - FMS.firstRow;
    if (at < 0 || at >= n || String(codes[at][0]).trim().toLowerCase() !== String(w.code).trim().toLowerCase()) {
      var hits = [];                                                       // rows moved: look the code up again
      codes.forEach(function (c, i) { if (String(c[0]).trim().toLowerCase() === String(w.code).trim().toLowerCase()) hits.push(i); });
      if (hits.length !== 1) {
        sb_('fms_writeback?id=eq.' + w.id, 'patch', { error: 'UN Code not found uniquely in FMS', done_at: new Date().toISOString() });
        return;
      }
      row = FMS.firstRow + hits[0];
    }
    sh.getRange(row, FMS.remainingCol).setValue(Number(w.new_remaining));
    if (w.set_timestamp) sh.getRange(row, FMS.timestampCol).setValue(new Date());
    done.push(w.id);
  });
  SpreadsheetApp.flush();
  return done;
}

function markWritebackDone_(ids) {
  if (!ids || !ids.length) return;
  sb_('fms_writeback?id=in.(' + ids.join(',') + ')', 'patch', { done_at: new Date().toISOString() });
}


/* ---------------- ONE-TIME: copy the old Uniform IMS sheet (Sheet1) into Supabase ----------------
 * Run migrateIms() once from the editor. It never overwrites rows already in Supabase (safe to re-run).
 * Images keep their Drive links. After this, the old Apps Script IMS app is no longer needed. */
var IMS_SRC = { ssId: '1G01uTS8E2Foyr-hVu2xUMiuf_mzAAQmMuZjTBB9E-TA', sheet: 'Sheet1' };
function migrateIms() {
  var sh = SpreadsheetApp.openById(IMS_SRC.ssId).getSheetByName(IMS_SRC.sheet);
  var v = sh.getDataRange().getValues();
  if (v.length < 2) { console.log('Nothing to migrate.'); return; }
  var h = v[0].map(function (x) { return String(x).trim(); });
  var ix = function (n) { return h.indexOf(n); };
  var t = function (r, n) { var x = ix(n) >= 0 ? r[ix(n)] : ''; x = String(x === null || x === undefined ? '' : x).trim(); return x || '-'; };
  var num = function (r, n) { var x = Number(String(ix(n) >= 0 ? r[ix(n)] : 0).replace(/,/g, '')); return isFinite(x) && x > 0 ? x : 0; };
  var rows = [];
  v.slice(1).forEach(function (r) {
    var style = t(r, 'Style Code'); if (style === '-') return;
    var id = String(r[ix('RowID')] || '').trim() || String(new Date().getTime() + rows.length);
    var ms = /^\d{13}$/.test(id) ? Number(id) : Date.now();
    rows.push({ row_id: id, client_name: t(r, 'Client Name'), style_code: style, category: t(r, 'Category'), sub_category: t(r, 'Sub Category'),
      quantity: num(r, 'Quantity'), color: t(r, 'Color'), fabric: t(r, 'Fabric'), sizes: t(r, 'Sizes'), which_box: t(r, 'Which Box'),
      floor: t(r, 'Floor'), available_balance: num(r, 'Available Balance'), image_url: t(r, 'Image URL'), created_at: new Date(ms).toISOString(), created_by: 'migration' });
  });
  for (var i = 0; i < rows.length; i += 500) sb_('ims_items?on_conflict=row_id', 'post', rows.slice(i, i + 500), 'resolution=ignore-duplicates,return=minimal');
  console.log('Migrated ' + rows.length + ' IMS rows.');
}
