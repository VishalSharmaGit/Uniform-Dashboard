(function () {
  'use strict';

  var dispatchData = null;
  var currentDispatchRows = [];
  var allDispatchRows = [];   // full In Packing list, loaded once per open / Refresh
  var requestNumber = 0;

  var multiFilters = {
    client: {
      id: 'clientMulti',
      panel: null,
      values: [],
      options: [],
      placeholder: 'All Clients',
      searchPlaceholder: 'Search client...'
    },
    person: {
      id: 'personMulti',
      values: [],
      options: [],
      placeholder: 'All Persons',
      searchPlaceholder: 'Search person...'
    },
    style: {
      id: 'styleMulti',
      values: [],
      options: [],
      placeholder: 'All Styles',
      searchPlaceholder: 'Search style code...'
    },
    category: {
      id: 'categoryMulti',
      values: [],
      options: [],
      placeholder: 'All Categories',
      searchPlaceholder: 'Search category...'
    }
  };

  function el(id) {
    return document.getElementById(id);
  }

  // Panels are moved to <body>, so search box / options list must be looked up inside config.panel.
  function part(config, selector) {
    var root = el(config.id);
    var panel = config.panel || (root && root.querySelector('.multi-select-panel'));
    return (panel && panel.querySelector(selector)) ||
           (root && root.querySelector(selector)) || null;
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[c];
    });
  }

  function getFilters() {
    return {
      client: multiFilters.client.values[0] || '',
      person: multiFilters.person.values.slice(),
      style: multiFilters.style.values.slice(),
      category: multiFilters.category.values.slice()
    };
  }

  function setClientOptions(values, selected) {
    var select = el('dfClient');

    select.innerHTML =
      '<option value="">All Clients</option>' +
      values.map(function (value) {
        return '<option value="' + esc(value) + '">' +
          esc(value) + '</option>';
      }).join('');

    if (values.indexOf(selected) !== -1) {
      select.value = selected;
    }
  }

  function renderMultiFilter(key) {
    var config = multiFilters[key];
    var root = el(config.id);
    var summary = root.querySelector('.multi-select-summary');
    var search = part(config, '.multi-select-search');
    var optionsBox = part(config, '.multi-select-options');
    if (!summary || !search || !optionsBox) return;

    var selected = config.values;
    var options = config.options.slice();

    // Keep selected options visible even if the available options changed.
    selected.forEach(function (value) {
      if (options.indexOf(value) === -1) options.push(value);
    });

    if (!selected.length) {
      summary.textContent = config.placeholder;
    } else if (selected.length === 1) {
      summary.textContent = selected[0];
    } else {
      summary.textContent = selected.length + ' selected';
    }

    var term = search.value.trim().toLowerCase();

    var visible = options.filter(function (value) {
      return value.toLowerCase().indexOf(term) !== -1;
    });

    optionsBox.innerHTML = visible.length
      ? visible.map(function (value) {
          var checked = selected.indexOf(value) !== -1;
          return '<label class="multi-option">' +
            '<input type="checkbox" value="' + esc(value) + '"' +
            (checked ? ' checked' : '') + '>' +
            '<span>' + esc(value) + '</span></label>';
        }).join('')
      : '<div class="multi-empty">No matching values</div>';


  }


  function positionDispatchPanel(key) {
    var config = multiFilters[key];
    var root = el(config.id);

    if (!root) return;

    var trigger = root.querySelector('.multi-select-trigger');
    var panel = config.panel || root.querySelector('.multi-select-panel');

    if (!trigger || !panel || panel.hidden) return;

    var rect = trigger.getBoundingClientRect();
    var gap = 6;
    var vw = window.innerWidth;
    var vh = window.innerHeight;

    var width = Math.min(rect.width, vw - 20);
    var left = Math.max(10, Math.min(rect.left, vw - width - 10));

    var below = vh - rect.bottom - gap - 10;
    var above = rect.top - gap - 10;

    var openAbove = below < 180 && above > below;
    var available = openAbove ? above : below;

    panel.style.setProperty('position', 'fixed', 'important');
    panel.style.setProperty('left', left + 'px', 'important');
    panel.style.setProperty('right', 'auto', 'important');
    panel.style.setProperty('width', width + 'px', 'important');
    panel.style.setProperty('max-width', 'calc(100vw - 20px)', 'important');
    panel.style.setProperty('max-height', Math.max(120, Math.min(300, available)) + 'px', 'important');
    panel.style.setProperty('overflow-y', 'auto', 'important');
    panel.style.setProperty('z-index', '999999', 'important');

    if (openAbove) {
      panel.style.setProperty('top', 'auto', 'important');
      panel.style.setProperty('bottom', (vh - rect.top + gap) + 'px', 'important');
    } else {
      panel.style.setProperty('bottom', 'auto', 'important');
      panel.style.setProperty('top', (rect.bottom + gap) + 'px', 'important');
    }
  }




  function closeMultiFilters(except) {
    Object.keys(multiFilters).forEach(function(key) {
      var config = multiFilters[key];
      var root = el(config.id);

      if (!root || root === except) return;

      var panel = config.panel || root.querySelector('.multi-select-panel');
      var trigger = root.querySelector('.multi-select-trigger');

      if (panel) {
        panel.hidden = true;
        panel.removeAttribute('style');
      }

      if (trigger) {
        trigger.setAttribute('aria-expanded', 'false');
      }
    });
  }



  function updateOptions(data) {
    Object.keys(multiFilters).forEach(function (key) {
      multiFilters[key].options = data.options[key] || [];
      renderMultiFilter(key);
    });
  }

  function dispatchSourceHint(diagnostic) {
    if (!diagnostic) return 'Could not read status diagnostics.';
    var counts = diagnostic.statusCounts || {};
    var labels = Object.keys(counts).map(function (value) {
      return value + ' (' + counts[value] + ')';
    });
    var summary = labels.slice(0, 5).join(', ');
    if (labels.length > 5) summary += ', …';
    return 'Source status values: ' + (summary || 'none') +
      '. Header row ' + diagnostic.headerRow +
      ', column ' + diagnostic.statusColumn +
      ' (“' + diagnostic.statusHeader + '”).';
  }

  // Filters the cached list in the browser: no server call.
  function applyDispatchFilters() {
    var f = getFilters();
    var keys = ['client', 'person', 'style', 'category'];

    function norm(v) { return String(v == null ? '' : v).trim().toLowerCase(); }

    function selectedOf(k) {
      var s = f[k];
      if (!s || (Array.isArray(s) && !s.length)) return [];
      return (Array.isArray(s) ? s : [s]).map(norm);
    }

    function matches(row, skip) {
      return keys.every(function (k) {
        if (k === skip) return true;
        var sel = selectedOf(k);
        return !sel.length || sel.indexOf(norm(row[k])) !== -1;
      });
    }

    var options = {};
    keys.forEach(function (k) {
      var seen = {};
      allDispatchRows.forEach(function (r) {
        if (r[k] && matches(r, k)) seen[r[k]] = 1;
      });
      options[k] = Object.keys(seen).sort(function (a, b) {
        return a.localeCompare(b);
      });
    });

    updateOptions({ options: options });

    currentDispatchRows = allDispatchRows.filter(function (r) {
      return matches(r, null);
    });

    el('dispatchCount').textContent =
      currentDispatchRows.length + ' matching orders';

    var diagnosticEl = el('dispatchDiagnostic');
    if (diagnosticEl) {
      if (!currentDispatchRows.length && !allDispatchRows.length && dispatchData) {
        diagnosticEl.textContent = dispatchSourceHint(dispatchData.sourceDiagnostic);
        diagnosticEl.hidden = false;
      } else {
        diagnosticEl.hidden = true;
        diagnosticEl.textContent = '';
      }
    }

    el('dispatchOutput').hidden = true;
  }

  function loadDispatchData(reset) {

    if (reset) {
      closeMultiFilters(null);

      Object.keys(multiFilters).forEach(function (key) {
        var config = multiFilters[key];

        config.values = [];

        var search = part(config, '.multi-select-search');

        if (search) {
          search.value = '';
        }

        renderMultiFilter(key);
      });
    }

    var thisRequest = ++requestNumber;

    el('dispatchCount').textContent = 'Loading...';
    var diagnosticEl = el('dispatchDiagnostic');
    if (diagnosticEl) {
      diagnosticEl.hidden = true;
      diagnosticEl.textContent = '';
    }

    google.script.run
      .withSuccessHandler(function (response) {
        if (thisRequest !== requestNumber) return;

        if (!response || !response.ok) {
          el('dispatchCount').textContent = 'Unable to load records';
          alert(response && response.error
            ? response.error
            : 'Unable to load dispatch data.');
          return;
        }

        dispatchData = response.data;
        allDispatchRows = dispatchData.rows || [];
        applyDispatchFilters();
      })
      .withFailureHandler(function (err) {
        if (thisRequest !== requestNumber) return;

        el('dispatchCount').textContent = 'Unable to load records';
        alert(err && err.message ? err.message : err);
      })
      .apiDispatchData({});
  }


  function updateDispatchGrandTotal() {
    var rows = el('dispatchTableBody').querySelectorAll('tr');
    var total = 0;

    rows.forEach(function (row) {
      var qtyCell = row.cells[5];

      if (!qtyCell) return;

      var value = qtyCell.innerText.trim().replace(/,/g, '');

      if (/^-?\d+(\.\d+)?$/.test(value)) {
        total += Number(value);
      }
    });

    el('dispatchGrandTotal').textContent =
      total.toLocaleString('en-IN', {
        maximumFractionDigits: 2
      });
  }




function renderDispatchTable() {
  if (!currentDispatchRows.length) {
    alert('No In Packing records match the selected filters.');
    return;
  }

  var clients = [];

  currentDispatchRows.forEach(function (row) {
    if (row.client && clients.indexOf(row.client) === -1) {
      clients.push(row.client);
    }
  });

  var clientTitle = clients.length === 1
    ? clients[0]
    : clients.length > 1 ? 'Multiple Clients' : 'All Clients';

  el('dispatchClientName').textContent = clientTitle;

  el('dispatchDate').textContent =
    dispatchData.generatedOn || new Date().toLocaleDateString('en-IN');

  el('dispatchTableBody').innerHTML =
    currentDispatchRows.map(function (row, index) {
      return '<tr data-un-code="' + esc(row.orderNo || '') + '">' +
        '<td class="serial-cell">' + (index + 1) + '</td>' +
        '<td contenteditable="true" spellcheck="false">' + esc(row.poNumber || '') + '</td>' +
        '<td contenteditable="true" spellcheck="false">' + esc(row.person) + '</td>' +
        '<td contenteditable="true" spellcheck="false">' + esc(row.style) + '</td>' +
        '<td contenteditable="true" spellcheck="false">' + esc(row.category) + '</td>' +
        '<td contenteditable="true" spellcheck="false">' + esc(row.qty) + '</td>' +
        '<td contenteditable="true" spellcheck="false">' + esc(row.colour) + '</td>' +
        '<td contenteditable="true" spellcheck="false">Bill</td>' +
        '</tr>';
    }).join('');

  updateDispatchGrandTotal();

  el('dispatchOutput').hidden = false;

  el('dispatchOutput').scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
}



  function printDispatch() {
    if (el('dispatchOutput').hidden) { alert('Create the Dispatched List first.'); return; }
    updateDispatchGrandTotal();
    var confirmBox = el('dispatchConfirm');
    // Must sit above the Create Dispatch window (z-index 999990).
    confirmBox.style.setProperty('z-index', '1000010', 'important');
    confirmBox.hidden = false;
  }

  function collectDispatchRows() {
    return Array.prototype.slice.call(el('dispatchTableBody').querySelectorAll('tr')).map(function(row) {
      var c=row.cells;
      return {orderNo:row.getAttribute('data-un-code')||'',poNumber:c[1].innerText.trim(),person:c[2].innerText.trim(),style:c[3].innerText.trim(),category:c[4].innerText.trim(),qty:c[5].innerText.trim(),colour:c[6].innerText.trim(),billAfter:c[7].innerText.trim()||'Bill'};
    });
  }

  // ---------- in-page dialog (replaces browser alert) ----------
  function closeDispatchDialog() {
    var d = el('dispatchStatusDialog');
    if (d) d.hidden = true;
  }

  function dispatchDialog(title, bodyHtml, buttons) {
    buttons = buttons || [];
    var d = el('dispatchStatusDialog');
    if (!d) {
      d = document.createElement('div');
      d.id = 'dispatchStatusDialog';
      d.className = 'dispatch-confirm';
      document.body.appendChild(d);
    }
    d.style.setProperty('z-index', '1000020', 'important');
    d.innerHTML =
      '<div class="dispatch-confirm-box" role="dialog" aria-modal="true">' +
      '<h3>' + esc(title) + '</h3>' +
      '<div style="color:#52665a;margin:0 0 20px;line-height:1.5">' + bodyHtml + '</div>' +
      '<div class="row">' +
      buttons.map(function (b, i) {
        return '<button type="button" class="btn ' + (b.primary ? 'primary' : 'ghost') +
          '" data-i="' + i + '">' + esc(b.label) + '</button>';
      }).join('') +
      '</div></div>';
    d.hidden = false;
    Array.prototype.forEach.call(d.querySelectorAll('button'), function (btn) {
      btn.addEventListener('click', function () {
        var b = buttons[Number(btn.getAttribute('data-i'))];
        closeDispatchDialog();
        if (b && b.onClick) b.onClick();
      });
    });
  }

  // ---------- print inside the same window (hidden iframe) ----------
  function printDispatchInPage(client, date, total, done) {
    var table = el('dispatchTable').outerHTML;
    var html = '<!doctype html><html><head><meta charset="utf-8"><title>Dispatch Details</title><style>' +
      '@page{size:A4 landscape;margin:10mm}' +
      'body{font-family:Arial;color:#203027;margin:0}' +
      '.head{text-align:center;position:relative;margin-bottom:16px}' +
      '.head h2{color:#14532d;margin:0 0 8px}.head h3{margin:0}' +
      '.date{position:absolute;right:0;top:0;font-size:12px}' +
      'table{width:100%;border-collapse:collapse}' +
      'thead{display:table-header-group}tr{page-break-inside:avoid}' +
      'th,td{border:1px solid #9aa99e;padding:7px 8px;font-size:12px;text-align:left}' +
      'th{white-space:nowrap}' +
      'th{background:#10422a!important;color:#fff!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.grand-total{text-align:right;margin-top:12px;padding:10px;background:#eff6f0;color:#14532d;font-weight:bold;font-size:14px;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '</style></head><body><div class="head"><h2>Dispatch Details</h2><div class="date">Date: ' + esc(date) +
      '</div><h3>' + esc(client) + '</h3></div>' + table +
      '<div class="grand-total">Grand Total — Total Quantity: ' + esc(total) + '</div></body></html>';

    var frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;';
    document.body.appendChild(frame);

    var w = frame.contentWindow, doc = w.document, finished = false;

    function finish() {
      if (finished) return;
      finished = true;
      setTimeout(function () {
        try { document.body.removeChild(frame); } catch (ignore) {}
        done();
      }, 300);
    }

    doc.open();
    doc.write(html);
    doc.close();
    w.onafterprint = finish;

    setTimeout(function () {
      try { w.focus(); w.print(); } catch (ignore) {}
      finish();
    }, 400);
  }

  // ---------- history: add the new row on top, no reload ----------
  function dispatchHistoryRowHtml(r) {
    return '<tr>' +
      '<td>' + esc(r.clientName) + '</td>' +
      '<td>' + esc(r.quantity) + '</td>' +
      '<td>' + esc(r.createdDate) + '</td>' +
      '<td><a href="#" class="dispatch-pdf-link" data-url="' + esc(r.previewUrl) + '">Preview PDF</a></td>' +
      '</tr>';
  }

  function prependDispatchHistory(d) {
    var row = {
      clientName: d.clientName, quantity: d.total, createdDate: d.createdDate,
      fileId: d.fileId, fileUrl: d.fileUrl, previewUrl: d.previewUrl,
      updatedFms: d.updatedFms ? 'Yes' : 'No'
    };
    dispatchHistoryRows.unshift(row);
    var body = el('dispatchHistoryBody');
    if (!body) return;
    var first = body.querySelector('tr');
    if (first && !first.querySelector('.dispatch-pdf-link')) body.innerHTML = ''; // "Loading/No lists" row
    body.insertAdjacentHTML('afterbegin', dispatchHistoryRowHtml(row));
    var count = el('dispatchHistoryCount');
    if (count) count.textContent = dispatchHistoryRows.length + ' dispatched lists';
  }

  function saveDispatchAndPrint(updateFms) {
    var rows = collectDispatchRows();
    var txn = 'DSP-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
    var client = el('dispatchClientName').textContent;
    var date = el('dispatchDate').textContent;
    var total = el('dispatchGrandTotal').textContent;

    function fail(msg) {
      dispatchDialog('Could not save the dispatched list',
        '<span style="color:#b42318">' + esc(msg) + '</span>',
        [{ label: 'Close', primary: true }]);
    }

    el('dispatchConfirm').hidden = true;
    dispatchDialog('Saving dispatched list…',
      'Creating the PDF' + (updateFms ? ' and updating FMS' : '') + '. Please wait…', []);

    google.script.run
      .withSuccessHandler(function (response) {
        if (!response || !response.ok) {
          fail(response && response.error || 'Unable to create dispatched PDF.');
          return;
        }
        var d = response.data;
        closeDispatchDialog();

        // Print in this same window, then show the in-page confirmation.
        printDispatchInPage(client, date, total, function () {
          closeDispatchCreate();
          prependDispatchHistory(d);
          dispatchDialog('Dispatch saved',
            'The PDF was saved.<br>' +
            (d.updatedFms ? '<b>FMS remaining quantities were updated.</b>'
                          : '<b>FMS was not changed.</b>'),
            [
              { label: 'Preview PDF', onClick: function () { openDispatchPreview(d.previewUrl); } },
              { label: 'Done', primary: true }
            ]);
        });
      })
      .withFailureHandler(function (err) {
        fail(err && err.message ? err.message : String(err));
      })
      .apiCreateDispatch({ transactionId: txn, clientName: client, rows: rows, updateFms: updateFms });
  }

  // function loadDispatchHistory() {
  //   var body=el('dispatchHistoryBody'); if(!body)return;
  //   body.innerHTML='<tr><td colspan="4">Loading…</td></tr>';
  //   google.script.run.withSuccessHandler(function(response){
  //     if(!response||!response.ok){body.innerHTML='<tr><td colspan="4">Unable to load history.</td></tr>';return;}
  //     var rows=response.data||[];
  //     body.innerHTML=rows.length?rows.map(function(r){return '<tr><td>'+esc(r.clientName)+'</td><td>'+esc(r.quantity)+'</td><td>'+esc(r.createdDate)+'</td><td><a href="#" class="dispatch-pdf-link" data-url="'+esc(r.previewUrl)+'">Preview PDF</a></td></tr>';}).join(''):'<tr><td colspan="4">No dispatched lists created yet.</td></tr>';
  //   }).withFailureHandler(function(err){body.innerHTML='<tr><td colspan="4">'+esc(err&&err.message?err.message:err)+'</td></tr>';}).apiDispatchHistory();
  // }

var dispatchHistoryRows = [];
var dispatchHistoryLoaded = false;


function renderDispatchHistory() {

  var body = el('dispatchHistoryBody');
  var selectedClient = el('dispatchHistoryClientFilter').value || '';

  var rows = dispatchHistoryRows.filter(function (r) {

    return !selectedClient ||
      String(r.clientName || '') === selectedClient;

  });

  el('dispatchHistoryCount').textContent =
    rows.length + ' dispatch list' +
    (rows.length === 1 ? '' : 's');


  if (!rows.length) {

    body.innerHTML =
      '<tr><td colspan="4" class="empty">' +
      'No dispatched lists found for this client.' +
      '</td></tr>';

    return;
  }


  body.innerHTML = rows.map(function (r) {

    return '<tr>' +

      '<td>' + esc(r.clientName) + '</td>' +

      '<td>' + esc(r.quantity) + '</td>' +

      '<td>' + esc(r.createdDate) + '</td>' +

      '<td>' +
      '<a href="#" class="dispatch-pdf-link" data-url="' +
      esc(r.previewUrl) +
      '">Preview PDF</a>' +
      '</td>' +

      '</tr>';

  }).join('');

}


function dispatchDateValue(value) {

  if (!value) return 0;

  var text = String(value).trim();

  // dd/MM/yyyy or dd/MM/yyyy HH:mm:ss
  var match = text.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  );

  if (match) {
    return new Date(
      Number(match[3]),
      Number(match[2]) - 1,
      Number(match[1]),
      Number(match[4] || 0),
      Number(match[5] || 0),
      Number(match[6] || 0)
    ).getTime();
  }

  var parsed = new Date(text).getTime();

  return isNaN(parsed) ? 0 : parsed;
}


function loadDispatchHistory() {

  var body = el('dispatchHistoryBody');

  if (!body) return;

  body.innerHTML =
    '<tr><td colspan="4">Loading history...</td></tr>';

  google.script.run

    .withSuccessHandler(function(response) {

      if (!response || !response.ok) {
        body.innerHTML =
          '<tr><td colspan="4">Unable to load history.</td></tr>';
        return;
      }

      var rows = response.data || [];
      dispatchHistoryLoaded = true;

      // Latest created dispatch list first.
      rows.sort(function(a, b) {
        return dispatchDateValue(b.createdDate) -
               dispatchDateValue(a.createdDate);
      });
      dispatchHistoryRows = rows.slice();

      el('dispatchHistoryCount').textContent =
        rows.length + ' dispatched lists';

      body.innerHTML = rows.length
        ? rows.map(function(r) {

            return '<tr>' +
              '<td>' + esc(r.clientName) + '</td>' +
              '<td>' + esc(r.quantity) + '</td>' +
              '<td>' + esc(r.createdDate) + '</td>' +
              '<td><a href="#" class="dispatch-pdf-link" data-url="' +
              esc(r.previewUrl) +
              '">Preview PDF</a></td>' +
              '</tr>';

          }).join('')
        : '<tr><td colspan="4">No dispatched lists created yet.</td></tr>';

    })

    .withFailureHandler(function(err) {

      body.innerHTML =
        '<tr><td colspan="4">' +
        esc(err && err.message ? err.message : err) +
        '</td></tr>';

    })

    .apiDispatchHistory();
}

function openDispatchCreate() {
  var modal = el('dispatchCreateModal');

  if (!modal) {
    alert('ERROR: Element with ID dispatchCreateModal was not found in Index.html.');
    return;
  }

  // Open the modal
  modal.hidden = false;
  modal.removeAttribute('hidden');

  modal.style.setProperty('display', 'flex', 'important');
  modal.style.setProperty('visibility', 'visible', 'important');
  modal.style.setProperty('opacity', '1', 'important');
  modal.style.setProperty('z-index', '999990', 'important');

  document.body.classList.add('dispatch-modal-open');

  // Hide previous output
  var output = el('dispatchOutput');
  if (output) output.hidden = true;

  closeMultiFilters(null);

  // Load fresh dispatch records
  loadDispatchData(true);
}


function closeDispatchCreate() {
  var modal = el('dispatchCreateModal');

  if (modal) {
    modal.hidden = true;
    modal.style.removeProperty('display');
  }

  document.body.classList.remove('dispatch-modal-open');

  if (el('dispatchOutput')) {
    el('dispatchOutput').hidden = true;
  }

  closeMultiFilters(null);
}

  function openDispatchPreview(url) {
    url = String(url || '');
    if (/^https?:\/\/(drive|docs)\.google\.com\//i.test(url)) { window.open(url, '_blank', 'noopener'); return; }   // older PDFs live in Google Drive
    var frame = el('dispatchPdfFrame'), box = el('dispatchPdfPreview');
    frame.removeAttribute('srcdoc'); frame.src = 'about:blank';
    box.style.setProperty('z-index', '1000010', 'important'); box.hidden = false;
    Promise.resolve(window.UF && window.UF.resolvePdfUrl ? window.UF.resolvePdfUrl(url) : url).then(function (u) { frame.src = u; })
      .catch(function (e) { frame.srcdoc = '<p style="font:14px sans-serif;padding:22px;color:#9b1c1c">Could not open this PDF: ' + esc((e && e.message) || e) + '</p>'; });
  }


  function moveDispatchPanelsToBody() {
    Object.keys(multiFilters).forEach(function(key) {
      var config = multiFilters[key];
      var root = el(config.id);

      if (!root) return;

      var panel = root.querySelector('.multi-select-panel');

      if (!panel) return;

      config.panel = panel;

      // Move dropdown outside the modal and its stacking contexts.
      document.body.appendChild(panel);

      panel.hidden = true;
    });
  }

  
  function initDispatch() {
    moveDispatchPanelsToBody();
    // Main tab switching
    // Main tab switching is handled by Index.html.
    // Only refresh history when the Dispatched List tab is opened.

    // Main tab visibility is controlled by Index.html.
    document.querySelectorAll(
      '.main-tab[data-tab="dispatchReport"]'
    ).forEach(function(button) {

      button.addEventListener('click', function() {
        if (!dispatchHistoryLoaded) loadDispatchHistory();
      });

    });

    // Search and multi-select behavior
    Object.keys(multiFilters).forEach(function (key) {
      var config = multiFilters[key];
      var root = el(config.id);

      var trigger = root.querySelector('.multi-select-trigger');
      var search = part(config, '.multi-select-search');
      var optionsBox = part(config, '.multi-select-options');

      // Open / close dropdown
      trigger.addEventListener('click', function () {
        var panel = config.panel || root.querySelector('.multi-select-panel');
        var opening = panel.hidden;

        closeMultiFilters(opening ? root : null);

        panel.hidden = !opening;
        trigger.setAttribute('aria-expanded', opening ? 'true' : 'false');

        if (opening) {
          positionDispatchPanel(key);
          search.focus();
        }
      });

      // Search options
      search.addEventListener('input', function () {
        renderMultiFilter(key);
        positionDispatchPanel(key);
      });

      // Handle selections
      optionsBox.addEventListener('change', function (event) {
        if (!event.target.matches('input[type="checkbox"]')) return;

        var value = event.target.value;
        var values = config.values.slice();

        if (key === 'client') {
          // Client Name: only one selection allowed
          config.values = event.target.checked ? [value] : [];
        } else {
          // Person, Style and Category: multiple selections allowed
          if (event.target.checked) {
            if (values.indexOf(value) === -1) {
              values.push(value);
            }
          } else {
            values = values.filter(function (item) {
              return item !== value;
            });
          }

          config.values = values;
        }

        renderMultiFilter(key);
        applyDispatchFilters();
      });
    });

    // Close dropdown when clicking outside
    document.addEventListener('click', function (event) {
      if (!event.target.closest('.multi-select') &&
          !event.target.closest('.multi-select-panel')) {
        closeMultiFilters(null);
      }
    });

    // Close dropdown on Escape
    document.addEventListener('keydown', function (event) {

      if (event.key === 'Escape') {

        closeMultiFilters(null);

        if (!el('dispatchCreateModal').hidden) {
          closeDispatchCreate();
        }

      }

    });

    // Action buttons
    // =====================================
    // HISTORY AND CREATION WINDOW ACTIONS
    // =====================================

    // Open new dispatch creation window.


    // Close modal when clicking outside its content.
    el('dispatchCreateModal').addEventListener(
      'click',
      function (event) {

        if (event.target === el('dispatchCreateModal')) {
          closeDispatchCreate();
        }

      }
    );

    // Client filter in history.
    // History client filter is optional.
    var historyClientFilter = el('dispatchHistoryClientFilter');

    if (historyClientFilter) {
      historyClientFilter.addEventListener(
        'change',
        renderDispatchHistory
      );
    }

    // Create dispatch table.
    el('createDispatch').addEventListener(
      'click',
      renderDispatchTable
    );

    // Refresh dispatch source data.
    el('dispatchRefresh').addEventListener(
      'click',
      function () {
        loadDispatchData(false);
      }
    );

    // Reset filters.
    el('resetDispatch').addEventListener(
      'click',
      function () {
        closeMultiFilters(null);
        Object.keys(multiFilters).forEach(function (key) {
          var config = multiFilters[key];
          config.values = [];
          var search = part(config, '.multi-select-search');
          if (search) search.value = '';
          renderMultiFilter(key);
        });
        applyDispatchFilters();
      }
    );

    // Print dispatch.
    el('printDispatch').addEventListener(
      'click',
      printDispatch
    );

    // FMS confirmation.
    el('dispatchYesUpdate').addEventListener(
      'click',
      function () {
        saveDispatchAndPrint(true);
      }
    );

    el('dispatchNoUpdate').addEventListener(
      'click',
      function () {
        saveDispatchAndPrint(false);
      }
    );

    // Refresh history manually.
    el('refreshDispatchHistory').addEventListener(
      'click',
      loadDispatchHistory
    );

    // PDF preview.
    el('closeDispatchPreview').addEventListener(
      'click',
      function () {
        el('dispatchPdfFrame').src = 'about:blank';
        el('dispatchPdfPreview').hidden = true;
      }
    );

    el('dispatchHistoryBody').addEventListener(
      'click',
      function (event) {

        var link = event.target.closest('.dispatch-pdf-link');

        if (link) {
          event.preventDefault();
          openDispatchPreview(link.getAttribute('data-url'));
        }

      }
    );

    el('dispatchPdfPreview').addEventListener(
      'click',
      function (event) {

        if (event.target === el('dispatchPdfPreview')) {
          el('dispatchPdfFrame').src = 'about:blank';
          el('dispatchPdfPreview').hidden = true;
        }

      }
    );

    // Load history when application initializes.
    loadDispatchHistory();

    // Recalculate Grand Total when QTY is edited
    el('dispatchTableBody').addEventListener('input', function (event) {
      if (event.target.cellIndex === 5) {
        updateDispatchGrandTotal();
      }
    });

    // Reposition open dropdowns on resize / scroll
    window.addEventListener('resize', function () {
      Object.keys(multiFilters).forEach(function (key) {
        var config = multiFilters[key];
        if (config.panel && !config.panel.hidden) {
          positionDispatchPanel(key);
        }
      });
    });

    window.addEventListener('scroll', function () {
      Object.keys(multiFilters).forEach(function (key) {
        var config = multiFilters[key];
        if (config.panel && !config.panel.hidden) {
          positionDispatchPanel(key);
        }
      });
    }, true);
  }


  // Initialize whether the script loads before or after DOMContentLoaded.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDispatch);
  } else {
    initDispatch();
  }
  // =====================================================
  // RELIABLE CREATE NEW DISPATCH BUTTON
  // Independent of initDispatch()
  // =====================================================

  document.addEventListener('click', function (event) {
    var closeButton = event.target.closest('#closeDispatchCreate');
    if (closeButton) {
      event.preventDefault();
      event.stopPropagation();
      closeDispatchCreate();
      return;
    }

    var button = event.target.closest('#createNewDispatch');

    if (!button) return;

    event.preventDefault();
    event.stopPropagation();

    openDispatchCreate();
  }, true);
})();