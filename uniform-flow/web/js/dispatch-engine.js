/* "In Packing" list for the Dispatched List tab (port of DispatchService.getData). */
(function () {
  'use strict';
  var UF = window.UF, Utilities = UF.Utilities, appError_ = UF.appError_;
  var REQUIRED = {
    client: /client\s*name/i, person: /name\s*of\s*the\s*person/i, style: /style\s*code/i, category: /^category$/i,
    status: /current\s*status/i, qty: /^qty$|quantity/i, colour: /^colou?r$/i, orderNo: /^(order\s*no\.?|order\s*number|un\s*code)$/i
  };
  var PO = /^(po\s*(number|no\.?)|p\.?\s*o\.?\s*(number|no\.?)|purchase\s*order\s*(number|no\.?))$/i;
  var REM = /^remaining\s*qty\.?$/i;

  function clean(v) { return v === null || v === undefined ? '' : String(v).replace(/\u00a0/g, ' ').trim(); }
  function isInPacking(v) { return /\bin[\s\W_]*packing\b/.test(clean(v).replace(/\s+/g, ' ').toLowerCase()); }
  function toNum(v) { var t = clean(v).replace(/,/g, ''); return t === '' ? NaN : Number(t); }
  function find(h, re, label, optional) {
    for (var i = 0; i < h.length; i++) if (re.test(clean(h[i]))) return i;
    if (optional) return -1;
    throw appError_('COLUMN_MISSING', 'Required column not found in Dashboard For Client: ' + label);
  }

  function load_(sheet) {
    var h = sheet.headers, ix = {}, values = sheet.rows;
    if (!h.length) throw appError_('SOURCE_EMPTY', 'Dashboard For Client is empty.');
    Object.keys(REQUIRED).forEach(function (k) { if (k !== 'status') ix[k] = find(h, REQUIRED[k], k, false); });
    ix.po = find(h, PO, 'PO Number', true); ix.rem = find(h, REM, 'Remaining Qty', true);
    var cands = []; h.forEach(function (v, c) { if (REQUIRED.status.test(clean(v))) cands.push(c); });
    if (!cands.length) throw appError_('COLUMN_MISSING', 'Required column not found in Dashboard For Client: Current Status');
    var best = cands[0], bestN = -1;
    cands.forEach(function (c) { var n = 0; values.forEach(function (r) { if (isInPacking(r[c])) n++; }); if (n > bestN) { bestN = n; best = c; } });
    ix.status = best;
    var out = [];
    values.forEach(function (r) {
      if (!isInPacking(r[ix.status])) return;
      var rem = ix.rem >= 0 ? toNum(r[ix.rem]) : NaN, actual = clean(r[ix.qty]);
      out.push({ client: clean(r[ix.client]), orderNo: clean(r[ix.orderNo]), poNumber: ix.po >= 0 ? clean(r[ix.po]) : '',
        person: clean(r[ix.person]), style: clean(r[ix.style]), category: clean(r[ix.category]),
        qty: (isFinite(rem) && rem > 0) ? String(rem) : actual, colour: clean(r[ix.colour]) });
    });
    return out;
  }
  function matches_(r, f, skip) {
    f = f || {};
    return ['client', 'person', 'style', 'category'].every(function (k) {
      if (k === skip) return true;
      var s = f[k]; if (!s || (Array.isArray(s) && !s.length)) return true; if (!Array.isArray(s)) s = [s];
      return s.some(function (v) { return clean(v).toLowerCase() === clean(r[k]).toLowerCase(); });
    });
  }
  function unique_(rows, k) { var m = {}; rows.forEach(function (r) { if (r[k]) m[r[k]] = 1; }); return Object.keys(m).sort(function (a, b) { return a.localeCompare(b); }); }

  var memo = null;
  UF.dispatch = {
    getData: async function (filters) {
      filters = filters || {};
      var sheet = await UF.loadSheet('packing');
      if (!memo || memo.at !== sheet.synced_at) memo = { at: sheet.synced_at, rows: load_(sheet) };
      var rows = memo.rows, filtered = rows.filter(function (r) { return matches_(r, filters); }), options = {};
      ['client', 'person', 'style', 'category'].forEach(function (k) { options[k] = unique_(rows.filter(function (r) { return matches_(r, filters, k); }), k); });
      return { totalInPacking: rows.length, totalMatching: filtered.length, options: options, rows: filtered, sourceDiagnostic: null,
        generatedOn: Utilities.formatDate(new Date(), window.UF_CONFIG.TIMEZONE, 'dd/MM/yyyy') };
    }
  };
})();
