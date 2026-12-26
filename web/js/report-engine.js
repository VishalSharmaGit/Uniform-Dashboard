(function () {
'use strict';
var UF = window.UF, CONFIG = window.UF_CONFIG.report, Utilities = UF.Utilities, appError_ = UF.appError_;
var ReportService = (function () {
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // ---------- helpers ----------
  function blank_(v) { return v === '' || v === null || v === undefined || (typeof v === 'string' && v.trim() === ''); }
  function isDate_(v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v); }
  function pad_(n) { return (n < 10 ? '0' : '') + n; }
  function isoDisp_(iso) { return iso ? iso.slice(8, 10) + '-' + MONTHS[+iso.slice(5, 7) - 1] + '-' + iso.slice(0, 4) : ''; }
  function parseTextDate_(s) {
    s = String(s).trim();
    var m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(s);
    if (m) { var d = +m[1], mo = +m[2]; if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return m[3] + '-' + pad_(mo) + '-' + pad_(d); return ''; }
    m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    return m ? m[1] + '-' + m[2] + '-' + m[3] : '';
  }
  function fmtNum_(n) {
    if (n === '' || n === null) return '';
    var neg = n < 0, s = Math.abs(n).toFixed(2).replace(/\.?0+$/, '');
    var parts = s.split('.'), ip = parts[0];
    if (ip.length > 3) ip = ip.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + ip.slice(-3);
    return (neg ? '-' : '') + ip + (parts[1] ? '.' + parts[1] : '');
  }
  function disp_(col, v) {
    if (col.type === 'date') return isoDisp_(v);
    if (col.type === 'number') return fmtNum_(v);
    return v === null || v === undefined ? '' : String(v);
  }
  // ---------- type detection ----------
  function analyze_(values, layout) {
    var info = layout.cols.map(function (c) {
      return { c: c, image: CONFIG.IMAGE_COLUMN.test(c.name), opt: CONFIG.OPTION_COLUMNS.test(c.name), nb: 0, dates: 0, nums: 0, strs: 0, tdates: 0, seen: {}, nd: 0, over: false };
    });
    var dateHead = /date|\+\s*\d/i;
    for (var r = 0; r < values.length; r++) {
      var row = values[r];
      for (var k = 0; k < info.length; k++) {
        var x = info[k]; if (x.image) continue;
        var v = row[x.c.index]; if (blank_(v)) continue;
        x.nb++;
        if (isDate_(v)) x.dates++;
        else if (typeof v === 'number') x.nums++;
        else { x.strs++; if (dateHead.test(x.c.name) && parseTextDate_(v)) x.tdates++; }
        if (!x.over) { var key = String(v); if (!x.seen.hasOwnProperty(key)) { x.seen[key] = 1; if (++x.nd > (x.opt ? CONFIG.MAX_OPTION_VALUES : CONFIG.MAX_DROPDOWN_VALUES)) x.over = true; } }
      }
    }
    var columns = info.map(function (x) {
      var t, forced = CONFIG.FORCE_TEXT_COLUMN.test(x.c.name);
      if (x.image) t = 'image';
      else if (!x.nb) t = 'text';
      else if (x.dates + x.tdates >= 0.9 * x.nb) t = 'date';
      else if (x.opt && !x.over && x.nd >= 1) t = 'select';
      else if (x.nums >= 0.9 * x.nb && !forced) t = 'number';
      else if (!forced && !x.over && x.nd >= 1) t = 'select';
      else t = 'text';
      var col = { id: x.c.index, name: x.c.name, type: t };
      if (t === 'select') col.options = Object.keys(x.seen).sort(function (a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : 1; });
      return col;
    });
    return { sig: layout.sig, columns: columns };
  }

  // ---------- filters ----------
  function compile_(filters, byId) {
    var preds = [], labels = [], f = filters || {};
    Object.keys(f).forEach(function (id) {
      var col = byId[id], q = f[id];
      if (!col) throw appError_('BAD_FILTER', 'Unknown filter column.');
      var i = col.id, mode = q.mode || 'any', name = col.name;
      if (mode === 'blank') { preds.push(function (row) { return blank_(row[i]); }); labels.push(name + (col.type === 'image' ? ': Not available' : ': is blank')); }
      else if (mode === 'nonblank') { preds.push(function (row) { return !blank_(row[i]); }); labels.push(name + (col.type === 'image' ? ': Available' : ': is not blank')); }
      if (mode === 'blank' || col.type === 'image') return;
      if (col.type === 'date') {
        var from = q.from || '', to = q.to || '';
        if (from && to && from > to) throw appError_('BAD_RANGE', name + ': "From" date is after "To" date.');
        if (from || to) {
          preds.push(function (row) { var v = row[i]; return v !== '' && (!from || v >= from) && (!to || v <= to); });
          labels.push(name + ': ' + (from ? isoDisp_(from) : 'start') + ' to ' + (to ? isoDisp_(to) : 'latest'));
        }
      } else if (col.type === 'number') {
        var mn = q.min === '' || q.min == null ? null : Number(q.min), mx = q.max === '' || q.max == null ? null : Number(q.max);
        if ((mn !== null && isNaN(mn)) || (mx !== null && isNaN(mx))) throw appError_('BAD_RANGE', name + ': minimum/maximum must be numbers.');
        if (mn !== null && mx !== null && mn > mx) throw appError_('BAD_RANGE', name + ': minimum is greater than maximum.');
        if (mn !== null || mx !== null) {
          preds.push(function (row) { var v = row[i]; return v !== '' && (mn === null || v >= mn) && (mx === null || v <= mx); });
          labels.push(name + ': ' + (mn !== null ? 'min ' + fmtNum_(mn) : '') + (mn !== null && mx !== null ? ', ' : '') + (mx !== null ? 'max ' + fmtNum_(mx) : ''));
        }
      } else if (q.values && q.values.length) {
        var set = {}; q.values.forEach(function (v) { set[String(v).toLowerCase()] = 1; });
        preds.push(function (row) { return set[String(row[i]).toLowerCase()] === 1; });
        labels.push(name + ': ' + q.values.join(', '));
      } else if (q.text && String(q.text).trim()) {
        var term = String(q.text).trim().toLowerCase();
        preds.push(function (row) { return String(row[i]).toLowerCase().indexOf(term) >= 0; });
        labels.push(name + ' contains "' + String(q.text).trim() + '"');
      }
    });
    return { preds: preds, labels: labels };
  }

  function filterIds_(meta) {
    var hidden = {}; CONFIG.HIDDEN_FILTERS.forEach(function (n) { hidden[n.toLowerCase()] = 1; });
    return meta.columns.filter(function (c) { return !hidden[c.name.toLowerCase()]; }).map(function (c) { return c.id; });
  }

  /** For every visible dropdown/date filter: values that still exist given ALL OTHER filters. */
  function facets(filters) {
    var d = load_(), out = {}, f0 = filters || {};
    filterIds_(d.meta).forEach(function (id) {
      var col = d.byId[id]; if (col.type !== 'select' && col.type !== 'date') return;
      var f = {}; Object.keys(f0).forEach(function (k) { if (String(k) !== String(id)) f[k] = f0[k]; });
      var preds = compile_(f, d.byId).preds, seen = {}, list = [], mn = '', mx = '';
      for (var r = 0; r < d.rows.length; r++) {
        var row = d.rows[r], ok = true;
        for (var p = 0; p < preds.length; p++) if (!preds[p](row)) { ok = false; break; }
        if (!ok) continue;
        var v = row[id]; if (v === '') continue;
        if (col.type === 'select') { if (!seen[v]) { seen[v] = 1; list.push(v); } }
        else { if (!mn || v < mn) mn = v; if (!mx || v > mx) mx = v; }
      }
      out[id] = col.type === 'select'
        ? { options: list.sort(function (a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : 1; }) }
        : { min: mn, max: mx };
    });
    return out;
  }

  function findCol_(meta, re) { for (var k = 0; k < meta.columns.length; k++) if (re.test(meta.columns[k].name)) return meta.columns[k]; return null; }


  // ---------- data (from Supabase snapshot) ----------
  var state = null;
  function build_(sheet) {
    var seen = {}, cols = [], warnings = [];
    sheet.headers.forEach(function (h, i) {
      h = String(h).trim(); if (!h) return;
      var key = h.toLowerCase();
      if (seen[key]) { seen[key]++; warnings.push('Duplicate header "' + h + '" renamed to "' + h + ' (' + seen[key] + ')".'); h = h + ' (' + seen[key] + ')'; }
      else seen[key] = 1;
      cols.push({ index: i, name: h });
    });
    if (!cols.length) throw appError_('HEADERS_MISSING', 'The header row is empty.');
    var layout = { cols: cols, warnings: warnings, sig: cols.map(function (c) { return c.index + ':' + c.name; }).join('|') };
    var values = sheet.rows.map(function (r) { return r.slice(); });
    var meta = analyze_(values, layout), r;
    meta.columns.forEach(function (c) {
      var i = c.id;
      if (c.type === 'date') { for (r = 0; r < values.length; r++) { var v = values[r][i]; values[r][i] = isDate_(v) ? v : (blank_(v) ? '' : parseTextDate_(v)); } }
      else if (c.type === 'number') {
        for (r = 0; r < values.length; r++) { var n = values[r][i];
          if (typeof n !== 'number') { n = blank_(n) ? '' : Number(String(n).replace(/,/g, '')); if (n !== '' && isNaN(n)) n = ''; }
          values[r][i] = n; }
      } else { for (r = 0; r < values.length; r++) { var s = values[r][i]; values[r][i] = blank_(s) ? '' : String(s).trim(); } }
    });
    var byId = {}; meta.columns.forEach(function (c) { byId[c.id] = c; });
    var live = values.filter(function (row) { return meta.columns.some(function (c) { return !blank_(row[c.id]); }); });
    return { at: sheet.synced_at, rows: live, meta: meta, byId: byId, layout: layout };
  }
  async function prime_() {
    var sheet = await UF.loadSheet('report');
    if (!state || state.at !== sheet.synced_at) state = build_(sheet);
    return state;
  }
  function load_() { return state; }
  function todayDisp_() { return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'dd-MMM-yyyy'); }

  function init() {
    var d = load_(), wanted = {};
    CONFIG.DEFAULT_COLUMNS.forEach(function (n) { wanted[n.toLowerCase()] = 1; });
    var def = d.meta.columns.filter(function (c) { return wanted[c.name.toLowerCase()]; }).map(function (c) { return c.id; });
    if (!def.length) def = d.meta.columns.map(function (c) { return c.id; });

    var nameOf = {}; d.meta.columns.forEach(function (c) { nameOf[c.id] = c.name; });
    var po = def.filter(function (id) { return /^po\s*(no|number)/i.test(nameOf[id]); })[0];      // PO Number is the 2nd column by default
    if (po !== undefined && def.length > 1) { def = def.filter(function (id) { return id !== po; }); def.splice(1, 0, po); }
    
    return {
      columns: d.meta.columns, filterColumns: filterIds_(d.meta), defaultColumns: def, totalRows: d.rows.length, warnings: d.layout.warnings,
      user: UF.user, today: todayDisp_(),
      limits: { maxPdfRows: CONFIG.MAX_PDF_ROWS, maxPdfImages: CONFIG.MAX_PDF_IMAGES },
      whatsappCloud: !!(window.UF_CONFIG.FEATURES.whatsappCloud)
    };
  }
  function query(req, all) {
    req = req || {};
    var d = load_(), meta = d.meta;
    var selIds = (req.columns || []).map(Number), seen = {};
    if (!selIds.length) throw appError_('NO_COLUMNS', 'Select at least one column for the report.');
    var sel = selIds.map(function (id) {
      if (seen[id]) throw appError_('DUP_COLUMN', 'A column was selected twice.'); seen[id] = 1;
      if (!d.byId[id]) throw appError_('BAD_COLUMN', 'A selected column no longer exists. Reload the dashboard.');
      return d.byId[id];
    });
    var cf = compile_(req.filters, d.byId), preds = cf.preds, rows = d.rows, match = [];
    for (var r = 0; r < rows.length; r++) {
      var ok = true;
      for (var p = 0; p < preds.length; p++) if (!preds[p](rows[r])) { ok = false; break; }
      if (ok) match.push(rows[r]);
    }
    var searchTerm = String(req.search || '').trim().toLowerCase();
    if (searchTerm) {
      match = match.filter(function (row) {
        for (var k = 0; k < sel.length; k++) if (disp_(sel[k], row[sel[k].id]).toLowerCase().indexOf(searchTerm) >= 0) return true;
        return false;
      });
    }
    if (req.sort && d.byId[req.sort.col]) {
      var sc = d.byId[req.sort.col], dir = req.sort.dir === 'desc' ? -1 : 1, si = sc.id;
      match.sort(function (a, b) {
        var x = a[si], y = b[si], bx = x === '', by = y === '';
        if (bx || by) return bx && by ? 0 : (bx ? 1 : -1);
        if (sc.type === 'number') return (x - y) * dir;
        x = String(x).toLowerCase(); y = String(y).toLowerCase();
        return (x < y ? -1 : x > y ? 1 : 0) * dir;
      });
    }
    var total = match.length, pageSize = Math.max(1, Math.min(200, Number(req.pageSize) || 25)), page = Math.max(1, Number(req.page) || 1);
    var pages = Math.max(1, Math.ceil(total / pageSize)); if (page > pages) page = pages;
    if (all && total > CONFIG.MAX_PDF_ROWS) throw appError_('TOO_LARGE', 'This report has ' + total + ' orders; the PDF limit is ' + CONFIG.MAX_PDF_ROWS + '. Narrow the filters (for example one client or a shorter date range) and generate again.');
    var slice = all ? match : match.slice((page - 1) * pageSize, page * pageSize);
    var out = slice.map(function (row) { return sel.map(function (c) { return disp_(c, row[c.id]); }); });

    // party, e-mails, period (always computed from ALL matching rows)
    var cc = findCol_(meta, CONFIG.CLIENT_COLUMN), ec = findCol_(meta, CONFIG.EMAIL_COLUMN), pc = findCol_(meta, CONFIG.PERIOD_COLUMN);
    var parties = {}, pn = 0, firstName = '', emails = {}, en = 0, mn = '', mx = '';
    var tpc = findCol_(meta, /^total\s*price/i), priceSum = 0;       // total price of all matching orders
    for (var m = 0; m < match.length; m++) {
      var row2 = match[m];
      if (tpc && typeof row2[tpc.id] === 'number') priceSum += row2[tpc.id];
      if (cc && pn < 2) { var nm = row2[cc.id]; if (nm && !parties[nm.toLowerCase()]) { parties[nm.toLowerCase()] = 1; if (!pn) firstName = nm; pn++; } }
      if (ec && en < 30) { var em = String(row2[ec.id]).toLowerCase(); if (em && !emails[em]) { emails[em] = 1; en++; } }
      if (pc && pc.type === 'date') { var dv = row2[pc.id]; if (dv) { if (!mn || dv < mn) mn = dv; if (!mx || dv > mx) mx = dv; } }
    }
    var stc = findCol_(meta, CONFIG.STATUS_COLUMN), statusCounts = [];
    if (stc) {
      var cnt = {};
      for (var q = 0; q < match.length; q++) { var sv = match[q][stc.id] || '(Blank)'; cnt[sv] = (cnt[sv] || 0) + 1; }
      statusCounts = Object.keys(cnt).map(function (k) { return [k, cnt[k]]; })
        .sort(function (a, b) { return b[1] - a[1] || (a[0].toLowerCase() < b[0].toLowerCase() ? -1 : 1); });
    }
    var mode = pn === 1 ? 'single' : pn > 1 ? 'multiple' : 'none';
    var labels = cf.labels.slice(); if (searchTerm) labels.push('Search: "' + req.search.trim() + '"');
    var pf = pc && req.filters && req.filters[pc.id] || {};
    var from = pf.from || mn, to = pf.to || mx;
    return {
      columns: sel.map(function (c) { return { id: c.id, name: c.name, type: c.type }; }),
      rows: out, total: total, totalRows: rows.length, page: page, pageSize: pageSize, pages: pages,
      meta: {
        partyMode: mode, partyName: mode === 'single' ? firstName : '',
        heading: mode === 'single' ? firstName.toUpperCase() : mode === 'multiple' ? 'MULTIPLE CLIENTS' : 'CLIENT ORDER REPORT',
        totalPrice: tpc ? Math.round(priceSum * 100) / 100 : null,
        emails: Object.keys(emails), filters: labels,
        statusLabel: stc ? stc.name : '', statusCounts: statusCounts,
        period: from || to ? (from ? isoDisp_(from) : '') + (from && to && from !== to ? ' to ' + isoDisp_(to) : '') : '',
        generatedOn: Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'dd-MMM-yyyy')
      }
    };
  }

  return { init: init, query: query, facets: facets, prime_: prime_ };
})();
UF.report = {
  init: async function () { await ReportService.prime_(); return ReportService.init(); },
  facets: async function (f) { await ReportService.prime_(); return ReportService.facets(f); },
  query: async function (r, all) { await ReportService.prime_(); return ReportService.query(r, all); }
};
})();
