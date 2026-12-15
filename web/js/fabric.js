/* Fabric Issue / Purchase: update the status inside the app (no Google Form, no sheet formulas).
   The change is saved in the database, shown at once, and pasted into the sheet as plain values by the sync script. */
(function () {
  'use strict';
  var UF = window.UF, sb = UF.sb, C = window.UF_CONFIG, AVAIL = 'Fabric / Item Available';
  var OPTS = [
    { v: AVAIL, d: 'Fabric is available in inventory. Reena can directly issue the fabric for the order.' },
    { v: 'Fabric Purchase', d: 'Fabric needs to be purchased. Once received, Reena can issue the fabric for the order.' },
    { v: 'Item Purchase', d: 'Finished goods need to be purchased. Both Avinash and Vinay can handle the purchase. Once received, the items go directly to QC.' }
  ];
  var ISSUES = [{ v: 'Fabric Only', t: 'Fabric Only ( Reena can issue this )' }, { v: 'Finish Goods', t: 'Finish Goods ( Vinay can do the QC and Dispatched )' }];
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(id) { return document.getElementById(id); }
  function toast(msg, err) { var t = document.createElement('div'); t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg; $('toasts').appendChild(t); setTimeout(function () { t.remove(); }, 4200); }
  function stamp(iso) { return iso ? UF.Utilities.formatDate(new Date(iso), C.TIMEZONE, 'yyyy-MM-dd HH:mm:ss') : ''; }

  /* Overlay the saved updates on the sheet rows so the table is always current, even before the sheet is written. */
  UF.fabricDecorate = function (sheet) {
    var acts = sheet.actions || [], H = sheet.headers || [];
    var col = function (re) { for (var i = 0; i < H.length; i++) if (re.test(String(H[i]).trim())) return i; return -1; };
    var cU = col(/^unique\s*order/i), cF = col(/first\s*action/i), cS = col(/current\s*status/i), cE = col(/expected\s*total/i), cA = col(/fabric\s*available/i);
    if ((!acts.length && !sheet.keyed) || cU < 0 || cF < 0 || cS < 0 || cE < 0 || cA < 0) return sheet;
    var map = {}; acts.forEach(function (a) { map[String(a.unique_order).trim().toLowerCase()] = a; });
    var cI = col(/^issue\s*type/i);
    var rows = sheet.rows.map(function (r) {
      var a = map[String(r[cU] == null ? '' : r[cU]).trim().toLowerCase()];
      if (!a) {                                   // once captured, the database alone decides: no action = blank, whatever the sheet row holds
        if (!sheet.keyed) return r;
        var b = r.slice(); b[cF] = b[cS] = b[cE] = b[cA] = ''; if (cI >= 0) b[cI] = ''; return b;
      }
      var n = r.slice(); n[cF] = stamp(a.first_action_at); n[cS] = a.current_status; n[cE] = a.expected_days == null ? '' : Number(a.expected_days); n[cA] = stamp(a.fabric_available_at); if (cI >= 0 && a.issue_type) n[cI] = a.issue_type;
      return n;
    });
    return { headers: sheet.headers, rows: rows };
  };

  /* ---- modal (lives in <body>: fixed overlays must be outside the glass cards) ---- */
  var modal = document.createElement('div'); modal.className = 'ims-modal'; modal.id = 'fabModal'; modal.hidden = true;
  modal.innerHTML =
    '<div class="ims-box glass" style="max-width:640px"><div class="card-head"><h2>Fabric availability / purchase</h2><button type="button" class="btn ghost sm" id="fabClose">Close</button></div>' +
    '<form id="fabForm" autocomplete="off"><div class="ims-grid" style="grid-template-columns:1fr">' +
    '<label>Unique Order<input type="text" id="fabOrder" readonly></label><p class="muted" id="fabInfo" style="margin:0"></p>' +
    '<div id="fabOpts">' + OPTS.map(function (o, i) {
      return '<label class="fab-opt"><input type="radio" name="fabStatus" value="' + esc(o.v) + '" id="fabO' + i + '"><span><b>' + esc(o.v) + '</b><br><small class="muted">' + esc(o.d) + '</small></span></label>';
    }).join('') + '</div>' +
    '<div id="fabIssueWrap" hidden><b>Choose One *</b>' + ISSUES.map(function (o, i) {
      return '<label class="fab-opt" style="margin-top:8px"><input type="radio" name="fabIssue" value="' + esc(o.v) + '" id="fabI' + i + '"><span><b>' + esc(o.t) + '</b></span></label>';
    }).join('') + '</div>' +
    '<label id="fabDaysWrap" hidden>Expected Total Days *<input type="number" id="fabDays" min="0.01" step="any" inputmode="decimal" placeholder="Number of days (above 0)"></label>' +
    '<p id="fabErr" class="notice" hidden></p></div>' +
    '<button type="submit" class="btn primary lg" id="fabSave" style="margin-top:14px;width:100%">Submit</button></form></div>';
  document.body.appendChild(modal);

  function showErr(m) { var e = $('fabErr'); e.textContent = m || ''; e.hidden = !m; }
  function syncDays() {
    var v = (document.querySelector('input[name="fabStatus"]:checked') || {}).value;
    $('fabDaysWrap').hidden = !v || v === AVAIL;
    $('fabIssueWrap').hidden = v !== AVAIL;
  }
  function close() { modal.hidden = true; document.body.classList.remove('ims-open'); }
  $('fabClose').onclick = close;
  modal.addEventListener('mousedown', function (e) { if (e.target === modal) close(); });
  $('fabIssueWrap').addEventListener('change', function () { showErr(''); });
  $('fabOpts').addEventListener('change', function () { showErr(''); syncDays(); if (!$('fabDaysWrap').hidden) $('fabDays').focus(); });

  UF.fabricOpen = function (uo, info) {
    info = info || {};
    $('fabOrder').value = uo; showErr('');
    $('fabInfo').textContent = [info['Client Name'], info['Style Code'], info['Color']].filter(Boolean).join(' \u2022 ') +
      (info['First Action Date'] ? '  |  First action: ' + info['First Action Date'] : '');
    var cur = info['Current Status'] || '';
    OPTS.forEach(function (o, i) { $('fabO' + i).checked = o.v === cur; });
    $('fabDays').value = info['Expected Total Days'] || '';
    ISSUES.forEach(function (o, i) { $('fabI' + i).checked = o.v === info['Issue Type']; });
    syncDays(); modal.hidden = false; document.body.classList.add('ims-open');
  };

  $('fabForm').addEventListener('submit', async function (e) {
    e.preventDefault(); showErr('');
    var sel = document.querySelector('input[name="fabStatus"]:checked');
    if (!sel) { showErr('Please choose one option.'); return; }
    var days = null, issue = null;
    if (sel.value === AVAIL) {
      var si = document.querySelector('input[name="fabIssue"]:checked');
      if (!si) { showErr('Please choose one: Fabric Only or Finish Goods.'); return; }
      issue = si.value;
    } else {
      days = Number($('fabDays').value);
      if ($('fabDays').value.trim() === '' || !isFinite(days) || !(days > 0)) { showErr('Expected Total Days must be a number greater than 0.'); $('fabDays').focus(); return; }
    }
    var btn = $('fabSave'); btn.disabled = true; btn.textContent = 'Saving...';
    var r = await sb.rpc('fabric_update', { p_order: $('fabOrder').value, p_status: sel.value, p_days: days, p_issue: issue });
    btn.disabled = false; btn.textContent = 'Submit';
    if (r.error) { showErr(r.error.message); return; }
    close();
    toast(sel.value === AVAIL ? 'Marked as available. This order has left the list.' : 'Saved. Expected days updated.');
    if (UF.onSync && UF.onSync.fabric) UF.onSync.fabric();      // show it right away
    if (UF.syncNow) UF.syncNow(['fabric']);                      // and paste it into the sheet now (needs the optional web app; otherwise within a minute)
  });
})();
