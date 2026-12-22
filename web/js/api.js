/* Replaces google.script.run so the original UI code runs unchanged on Supabase. */
(function () {
  'use strict';
  var UF = window.UF, C = window.UF_CONFIG, sb = UF.sb, appError_ = UF.appError_, Utilities = UF.Utilities;

  function gtoken() { return sessionStorage.getItem('uf_gtoken') || ''; }
  function T(s) { return String(s == null ? '' : s).replace(/[\u2013\u2014]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[^\u0000-\u00FF]/g, '?'); }

  /* ---------------- report helpers ---------------- */
  function sanitize(s) {
    return String(s || '').replace(/[\\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, '_').replace(/[^A-Za-z0-9_\-().&]/g, '_')
      .replace(/_+/g, '_').replace(/^[_.]+|[_.]+$/g, '').slice(0, 80);
  }
  function apiFileName(mode, name) {
    var date = Utilities.formatDate(new Date(), C.TIMEZONE, 'dd-MM-yyyy'), base;
    if (mode === 'single') base = sanitize(name); else if (mode === 'multiple') base = 'Multiple_Clients';
    else return { fileName: 'Client_Order_Report_' + date + '.pdf', date: date };
    return { fileName: (base || 'Client') + '_Order_Report_' + date + '.pdf', date: date };
  }

  async function apiImages(urls) {
    urls = (urls || []).slice(0, 10);
    var out = {};
    if (C.FEATURES.imageProxy) {
      var h = {}, t = gtoken(); if (t) h['x-google-token'] = t;
      var r = await sb.functions.invoke('image-proxy', { body: { urls: urls }, headers: h });
      if (r.error) throw r.error;
      return (r.data && r.data.images) || {};
    }
    await Promise.all(urls.map(function (u) {                       // direct fetch: works only for CORS-enabled hosts
      out[u] = null;
      return fetch(u).then(function (x) { return x.ok ? x.blob() : null; }).then(function (b) {
        if (!b || !/^image\//.test(b.type)) return;
        return new Promise(function (res) { var fr = new FileReader(); fr.onload = function () { out[u] = fr.result; res(); }; fr.readAsDataURL(b); });
      }).catch(function () {});
    }));
    return out;
  }

  /* ---------------- e-mail (optional): Gmail API with the user's own token ---------------- */
  var EMAIL_RE = /^[A-Za-z0-9._%+\-']+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}$/, sentIds = {};
  function parseList(s, label, required) {
    var l = String(s || '').split(/[;,\s]+/).map(function (x) { return x.trim(); }).filter(Boolean);
    if (required && !l.length) throw appError_('BAD_EMAIL', label + ' address is required.');
    if (l.length > 20) throw appError_('BAD_EMAIL', label + ': at most 20 addresses.');
    l.forEach(function (a) { if (!EMAIL_RE.test(a)) throw appError_('BAD_EMAIL', label + ': "' + a + '" is not a valid e-mail address.'); });
    return l;
  }
  function b64utf8(s) { return btoa(unescape(encodeURIComponent(s))); }
  function wrap76(s) { return s.replace(/(.{76})/g, '$1\r\n'); }
  async function apiSendEmail(p) {
    if (!C.FEATURES.email) throw appError_('DISABLED', 'E-mail is turned off for this app.');
    p = p || {};
    var to = parseList(p.to, 'Recipient', true), cc = parseList(p.cc, 'CC', false);
    var subject = String(p.subject || '').replace(/[\r\n]+/g, ' ').trim(), body = String(p.message || '');
    if (!subject) throw appError_('BAD_INPUT', 'Subject is required.');
    if (!body.trim()) throw appError_('BAD_INPUT', 'Message is required.');
    var fileName = String(p.fileName || '');
    if (!/^[\w\-.()&]+\.pdf$/.test(fileName)) throw appError_('BAD_INPUT', 'Invalid attachment file name.');
    var pdf = String(p.pdfBase64 || '');
    if (!pdf || pdf.length > 32 * 1024 * 1024) throw appError_('TOO_LARGE', 'The PDF is empty or too large to e-mail (limit about 24 MB).');
    var rid = String(p.requestId || ''); if (sentIds[rid]) throw appError_('DUPLICATE', 'This e-mail was already submitted. It was not sent again.');
    var token = gtoken();
    if (!token) throw appError_('GMAIL_AUTH', 'Gmail permission is missing or expired. Click "Sign out", sign in again and allow "Send email on your behalf".');
    var bd = 'uf_' + Math.random().toString(36).slice(2);
    var mime = ['To: ' + to.join(', '), cc.length ? 'Cc: ' + cc.join(', ') : null, 'Subject: =?UTF-8?B?' + b64utf8(subject) + '?=', 'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="' + bd + '"', '',
      '--' + bd, 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', wrap76(b64utf8(body)),
      '--' + bd, 'Content-Type: application/pdf; name="' + fileName + '"', 'Content-Transfer-Encoding: base64',
      'Content-Disposition: attachment; filename="' + fileName + '"', '', wrap76(pdf), '--' + bd + '--', ''].filter(function (x) { return x !== null; }).join('\r\n');
    var res = await fetch('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'message/rfc822' }, body: new Blob([mime], { type: 'message/rfc822' }) });
    if (res.status === 401 || res.status === 403) throw appError_('GMAIL_AUTH', 'Gmail refused the request (permission missing or expired). Sign out, sign in again and allow Gmail sending.');
    if (!res.ok) throw appError_('MAIL_FAIL', 'Mail could not be sent (HTTP ' + res.status + ').');
    var j = await res.json().catch(function () { return {}; });
    sentIds[rid] = 1;
    return { sentFrom: UF.user, to: to, cc: cc, fileName: fileName, messageId: j.id || '' };
  }

  /* ---------------- WhatsApp ---------------- */
  function waValidate(cc, num) {
    cc = String(cc || '').replace(/\D/g, ''); num = String(num || '').replace(/\D/g, '').replace(/^0+/, '');
    if (!/^\d{1,4}$/.test(cc)) throw appError_('BAD_PHONE', 'Enter a valid country code (digits only, e.g. 91).');
    if (!/^\d{6,14}$/.test(num) || (cc + num).length > 15) throw appError_('BAD_PHONE', 'Enter a valid WhatsApp number (6-14 digits, without country code).');
    return cc + num;
  }
  function apiWhatsAppLink(p) {
    var full = waValidate(p.countryCode, p.number);
    return { url: 'https://wa.me/' + full + '?text=' + encodeURIComponent(String(p.message || '')), number: '+' + full };
  }
  async function apiWhatsAppCloud(p) {
    if (!C.FEATURES.whatsappCloud) throw appError_('WA_CLOUD', 'WhatsApp Business Cloud API is not enabled.');
    waValidate(p.countryCode, p.number);
    var r = await sb.functions.invoke('whatsapp-cloud', { body: p });
    if (r.error) { var msg = r.error.message; try { var b = await r.error.context.json(); msg = b.error || msg; } catch (e) {} throw appError_('WA_CLOUD', msg); }
    return { sentTo: r.data.sentTo };
  }

  /* ---------------- dispatch ---------------- */
  function buildDispatchPdf(client, date, rows, total) {
    var doc = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(20, 83, 45); doc.text('Dispatch Details', 148.5, 14, { align: 'center' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(32, 48, 39); doc.text('Date: ' + T(date), 287, 10, { align: 'right' });
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text(T(client), 148.5, 22, { align: 'center' });
    doc.autoTable({
      startY: 28, margin: { left: 10, right: 10, bottom: 12 },
      head: [['S.No', 'PO Number', 'Name of the Person', 'Style Code', 'Category', 'QTY', 'Colour', 'Bill/Alter']],
      body: rows.map(function (r, i) { return [i + 1, T(r.poNumber), T(r.person), T(r.style), T(r.category), T(r.qty), T(r.colour), T(r.billAfter)]; }),
      styles: { fontSize: 9, cellPadding: 2, lineColor: [154, 169, 158], lineWidth: 0.2, textColor: [32, 48, 39] },
      headStyles: { fillColor: [16, 66, 42], textColor: 255 }
    });
    var y = doc.lastAutoTable.finalY + 10; if (y > 195) { doc.addPage(); y = 20; }
    doc.setFillColor(239, 246, 240); doc.rect(10, y - 6, 277, 10, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(20, 83, 45);
    doc.text('Grand Total - Total Quantity: ' + T(total), 284, y, { align: 'right' });
    return doc.output('blob');
  }

  /* Preview links are signed only when clicked (a link signed at page load expires after an hour: "InvalidJWT / exp claim").
     'storage:<path>' = PDF stored in Supabase; an https link = an older PDF that lives in Google Drive. */
  UF.resolvePdfUrl = async function (ref) {
    ref = String(ref || '');
    if (ref.indexOf('storage:') !== 0) return ref;
    var r = await sb.storage.from('dispatch-pdfs').createSignedUrl(ref.slice(8), 3600);
    if (r.error || !r.data || !r.data.signedUrl) throw new Error((r.error && r.error.message) || 'The PDF file was not found in storage.');
    return r.data.signedUrl;
  };
  function pdfRef(path) { return /^https?:\/\//i.test(path || '') ? path : 'storage:' + path; }

  async function apiCreateDispatch(p) {
    p = p || {};
    var rows = (p.rows || []).map(function (r) { return { orderNo: String(r.orderNo || '').trim(), poNumber: String(r.poNumber || '').trim(),
      person: String(r.person || '').trim(), style: String(r.style || '').trim(), category: String(r.category || '').trim(),
      qty: String(r.qty || '').trim(), colour: String(r.colour || '').trim(), billAfter: String(r.billAfter || '').trim() || 'Bill' }; });
    if (!rows.length) throw appError_('INVALID_DISPATCH', 'No dispatch rows were provided.');
    var txn = String(p.transactionId || '').trim(); if (!txn) throw appError_('INVALID_DISPATCH', 'Missing transaction ID. Please try again.');
    var total = 0; rows.forEach(function (r) {
      var q = r.qty.replace(/,/g, ''); if (!/^\d+(\.\d+)?$/.test(q) || !(Number(q) > 0)) throw appError_('INVALID_DISPATCH', 'Quantity must be a valid number greater than zero.');
      total += Number(q);
    });
    var client = String(p.clientName || '').trim() || 'All Clients', now = new Date();
    var stamp = Utilities.formatDate(now, C.TIMEZONE, 'dd/MM/yyyy HH:mm:ss');
    var path = Utilities.formatDate(now, C.TIMEZONE, 'yyyy/MM') + '/Dispatch_' + Utilities.formatDate(now, C.TIMEZONE, 'yyyyMMdd_HHmmss') + '_' + txn.replace(/[^\w\-]/g, '') + '.pdf';

    var up = await sb.storage.from('dispatch-pdfs').upload(path, buildDispatchPdf(client, stamp, rows, total), { contentType: 'application/pdf', upsert: true });
    if (up.error) throw appError_('STORAGE', 'Could not save the PDF: ' + up.error.message);

    var r = await sb.rpc('create_dispatch', { p: { transactionId: txn, clientName: client, rows: rows, updateFms: p.updateFms === true, pdfPath: path } });
    if (r.error) { await sb.storage.from('dispatch-pdfs').remove([path]); throw appError_('DISPATCH', r.error.message); }
    var d = r.data, url = pdfRef(d.pdfPath);
    UF.invalidate('packing');
    return { fileId: d.pdfPath, fileUrl: url, previewUrl: url, clientName: d.clientName, total: d.total, createdDate: d.createdDate, updatedFms: d.updatedFms };
  }

  async function apiDispatchHistory() {
    var r = await sb.from('dispatch_history').select('client_name,quantity,created_date,pdf_path,fms_updated').order('created_at', { ascending: false }).limit(500);
    if (r.error) throw appError_('DB', r.error.message);
    return (r.data || []).map(function (x) {
      return { clientName: x.client_name, quantity: x.quantity, createdDate: x.created_date, fileId: x.pdf_path, fileUrl: pdfRef(x.pdf_path),
        previewUrl: pdfRef(x.pdf_path), updatedFms: x.fms_updated ? 'Yes' : 'No' };
    });
  }

  /* ---------------- API table ---------------- */
  var API = {
    apiInit: function () { return UF.report.init(); },
    apiRefresh: function () { UF.invalidate('report'); return UF.report.init(); },
    apiFacets: function (f) { return UF.report.facets(f); },
    apiQuery: function (r) { return UF.report.query(r, false); },
    apiPdfData: function (r) { return UF.report.query(r, true); },
    apiImages: apiImages, apiFileName: apiFileName, apiSendEmail: apiSendEmail,
    apiWhatsAppLink: apiWhatsAppLink, apiWhatsAppCloud: apiWhatsAppCloud,
    apiDispatchData: function (f) { return UF.dispatch.getData(f || {}); },
    apiDispatchRefresh: function () { UF.invalidate('packing'); return UF.dispatch.getData({}); },
    apiCreateDispatch: apiCreateDispatch, apiDispatchHistory: apiDispatchHistory,
    apiSheetData: async function (key) {
      if (key === 'fmsdb') {                      // only the rows whose Final Doer Email is the signed-in user (enforced in the database)
        var r = await sb.rpc('my_fms_tasks');
        if (r.error) throw appError_('DB', r.error.message);
        return { headers: r.data.headers || [], rows: r.data.rows || [], missingEmailColumn: !!r.data.missingEmailColumn };
      }
      if (key === 'fabric') {                     // sheet snapshot + the latest in-app updates (shown instantly)
        var rs = await Promise.all([UF.loadSheet('fabric'), sb.from('fabric_actions').select('*').range(0, 4999), sb.from('sheet_meta').select('sheet_key').eq('sheet_key', 'fabric_captured')]);
        if (rs[1].error) throw appError_('DB', rs[1].error.message);
        return { headers: rs[0].headers, rows: rs[0].rows, synced_at: rs[0].synced_at, actions: rs[1].data || [], keyed: !!(rs[2].data && rs[2].data.length) };
      }
      return UF.loadSheet(key);
    },
    apiPendingData: async function () { return UF.pending.getData(await UF.loadSheet('pending')); },
    apiDashboardData: async function (f) { return UF.dashboard.getData(f || {}, await UF.loadSheet('flow')); }
  };

  function runner(ok, fail) {
    return new Proxy({}, { get: function (_, name) {
      if (name === 'withSuccessHandler') return function (fn) { return runner(fn, fail); };
      if (name === 'withFailureHandler') return function (fn) { return runner(ok, fn); };
      return function () {
        var args = [].slice.call(arguments), f = API[name];
        Promise.resolve().then(function () { if (!f) throw new Error('Unknown API: ' + String(name)); return f.apply(null, args); })
          .then(function (data) { return { ok: true, data: data }; }, function (e) {
            console.error(e);
            return e && e.code ? { ok: false, code: e.code, error: e.message } : { ok: false, code: 'ERROR', error: 'Unexpected error: ' + ((e && e.message) || e) };
          }).then(function (env) { if (ok) ok(env); });
      };
    } });
  }
  window.google = { script: { run: runner(null, null) } };

  /* ---------------- live updates (Supabase Realtime + polling fallback) ---------------- */
  var known = {};
  function visible(id) { var e = document.getElementById(id); return e && !e.hidden; }
  function onChange(key, row) {
    if (known[key] === row.synced_at) return; known[key] = row.synced_at;
    UF.invalidate(key);
    var badge = document.getElementById('syncBadge');
    if (badge) badge.textContent = '● Live · synced ' + Utilities.formatDate(new Date(row.synced_at), C.TIMEZONE, 'HH:mm:ss');
    if (key === 'report') { var st = document.getElementById('statTotal'); if (st && row.row_count != null) st.textContent = row.row_count; }
    var click = function (id) { var b = document.getElementById(id); if (b) b.click(); };
    if (key === 'flow' && visible('dashboardTab')) click('dashRefreshBtn');
    if (key === 'pending' && visible('pendingTab')) click('pendRefreshBtn');
    if (UF.onSync && UF.onSync[key]) UF.onSync[key]();
    if (key === 'packing' && visible('dispatchCreateModal') && !visible('dispatchOutput')) click('dispatchRefresh');
  }
  async function poll() {
    var r = await sb.from('sheet_meta').select('sheet_key,synced_at,row_count');
    (r.data || []).forEach(function (m) { if (known[m.sheet_key] === undefined) known[m.sheet_key] = m.synced_at; else onChange(m.sheet_key, m); });
  }
  var boostT = null, boostUntil = 0;
  UF.boost = function (sec) {            // poll every 4 s for a while (after the user opens a Google Form)
    boostUntil = Date.now() + sec * 1000;
    var badge = document.getElementById('syncBadge'); if (badge) badge.textContent = '\u27F3 Waiting for the form update...';
    poll(); if (boostT) return;
    boostT = setInterval(function () { if (Date.now() > boostUntil) { clearInterval(boostT); boostT = null; return; } poll(); }, 4000);
  };
  UF.syncNow = function (keys) {          // ask the sync script to read the sheets right now (optional, needs SYNC_URL)
    if (C.SYNC_URL && C.SYNC_KEY) {
      fetch(C.SYNC_URL + (C.SYNC_URL.indexOf('?') < 0 ? '?' : '&') + 'k=' + encodeURIComponent(C.SYNC_KEY) + '&keys=' + encodeURIComponent((keys || []).join(',')), { mode: 'no-cors' }).catch(function () {});
    }
    UF.boost(60);
  };
  var lastForm = 0;
  UF.startLive = function () {
    poll();
    sb.channel('uf-fabric').on('postgres_changes', { event: '*', schema: 'public', table: 'fabric_actions' }, function () { if (UF.onSync && UF.onSync.fabric) UF.onSync.fabric(); }).subscribe();
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href]');
      if (a && /docs\.google\.com\/forms|forms\.gle|forms\.google/i.test(a.href)) { lastForm = Date.now(); UF.boost(240); }
    });
    document.addEventListener('visibilitychange', function () {   // user comes back from the form: sync immediately
      if (document.hidden) return;
      poll();
      if (Date.now() - lastForm < 15 * 60000) { UF.syncNow(['fabric', 'fmsdb', 'pending', 'allorders', 'flow']); boostUntil = Date.now() + 90000; }
    });
    sb.channel('uf-meta').on('postgres_changes', { event: '*', schema: 'public', table: 'sheet_meta' }, function (e) { if (e.new && e.new.sheet_key) onChange(e.new.sheet_key, e.new); }).subscribe();
    setInterval(poll, Math.max(10, C.POLL_SECONDS || 30) * 1000);
  };
})();
