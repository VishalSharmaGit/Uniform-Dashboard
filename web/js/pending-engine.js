/* "Order to be Issued / Pending" tab: picks only the requested columns from the synced sheet. */
(function () {
  'use strict';
  var UF = window.UF;
  var SPEC = [
    { label: 'Timestamp', re: /^timestamp$/i, type: 'datetime' },
    { label: 'Order No', re: /^order\s*no\.?$/i },
    { label: 'Client Name', re: /client\s*name|^party/i },
    { label: 'Name of Person', re: /^name\s*of\s*(the\s*)?person/i },
    { label: 'Style Code', re: /style\s*code/i },
    { label: 'Categories', re: /^categor/i },
    { label: 'Quantity', re: /^(quantity|qty)$/i, type: 'num' },
    { label: 'Color', re: /^colou?r$/i },
    { label: 'Actual Order Received Date', re: /actual.*(order|received)|received\s*date/i, type: 'date' },
    { label: 'Measurement Date', re: /measurement\s*date/i, type: 'date' },
    { label: 'Delivery Date', re: /delivery\s*date/i, type: 'date' },
    { label: 'Person Name (Who fill the Form)', re: /who\s*fill|^person\s*name/i },
    { label: 'Merchandiser Name (Who give order)', re: /merchandiser/i },
    { label: 'Status Required', re: /status\s*required/i },
    { label: 'Remaining Quantity', re: /remaining/i, type: 'num' },
    { label: 'Prefilled Link', re: /prefilled|pre-?filled|link/i, type: 'link' }
  ];
  function clean(v) { return v === null || v === undefined ? '' : String(v).replace(/\u00a0/g, ' ').trim(); }
  function num(v) { var s = clean(v).replace(/,/g, ''); return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : 0; }
  /* sortable key: 'yyyy-MM-dd HH:mm:ss' (from ISO or dd/MM/yyyy[ HH:mm[:ss]] text) */
  function key(v) {
    var s = clean(v), m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?/.exec(s);
    if (m) return m[1] + '-' + m[2] + '-' + m[3] + ' ' + (m[4] || '00:00');
    m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})(?:\s+(\d{1,2}:\d{2}(?::\d{2})?))?/.exec(s);
    if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2) + ' ' + (m[4] ? ('0' + m[4]).slice(-(m[4].length > 5 ? 8 : 5)) : '00:00');
    return '';
  }
  function show(v, type) {
    var k = key(v); if (!k || (type !== 'date' && type !== 'datetime')) return clean(v);
    var d = k.slice(8, 10) + '/' + k.slice(5, 7) + '/' + k.slice(0, 4);
    return type === 'datetime' ? d + ' ' + k.slice(11, 16) : d;
  }
  function uniq(list) { var m = {}; list.forEach(function (x) { if (x) m[x] = 1; }); return Object.keys(m).sort(function (a, b) { return a.localeCompare(b); }); }

  UF.pending = {
    getData: function (sheet) {
      var used = {}, cols = [], warnings = [];
      SPEC.forEach(function (sp) {
        var idx = -1;
        for (var i = 0; i < sheet.headers.length; i++) { if (!used[i] && sp.re.test(clean(sheet.headers[i]))) { idx = i; break; } }
        if (idx < 0) { warnings.push('Column "' + sp.label + '" was not found in the sheet.'); return; }
        used[idx] = 1; cols.push({ label: sp.label, type: sp.type || 'text', idx: idx });
      });
      var at = function (label) { for (var i = 0; i < cols.length; i++) if (cols[i].label === label) return i; return -1; };
      var iOrder = at('Order No'), iClient = at('Client Name'), iCat = at('Categories'), iStatus = at('Status Required'),
          iQty = at('Quantity'), iRem = at('Remaining Quantity'), iDel = at('Delivery Date');
      var rows = [];
      sheet.rows.forEach(function (r) {
        var cells = cols.map(function (c) { return c.type === 'link' ? clean(r[c.idx]) : show(r[c.idx], c.type); });
        if (!cells.some(function (x) { return x !== ''; })) return;
        rows.push({
          c: cells,
          k: cols.map(function (c, j) { return c.type === 'num' ? num(r[c.idx]) : (c.type === 'date' || c.type === 'datetime') ? key(r[c.idx]) : cells[j].toLowerCase(); }),
          order: iOrder >= 0 ? cells[iOrder] : '', client: iClient >= 0 ? cells[iClient] : '', cat: iCat >= 0 ? cells[iCat] : '',
          status: iStatus >= 0 ? cells[iStatus] : '', qty: iQty >= 0 ? num(r[cols[iQty].idx]) : 0, rem: iRem >= 0 ? num(r[cols[iRem].idx]) : 0,
          del: iDel >= 0 ? key(r[cols[iDel].idx]).slice(0, 10) : ''
        });
      });
      return {
        columns: cols.map(function (c) { return { label: c.label, type: c.type }; }), rows: rows, warnings: warnings,
        options: { clients: uniq(rows.map(function (r) { return r.client; })), categories: uniq(rows.map(function (r) { return r.cat; })), statuses: uniq(rows.map(function (r) { return r.status; })) },
        generatedOn: UF.Utilities.formatDate(new Date(), window.UF_CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm')
      };
    }
  };
})();
