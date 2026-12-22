/* Searchable multi-select dropdown with "Select all" / "Clear".
   getValues() returns [] when nothing or everything is ticked (= no filter), otherwise the ticked values.
   onChange fires when the dropdown closes after a change, so the data is not reloaded on every tick. */
(function () {
  'use strict';
  var UF = window.UF, MAXROWS = 300, open = null;
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function closeOpen() { if (open) { var o = open; open = null; o.close(); } }
  document.addEventListener('click', function (e) { if (open && !open.host.contains(e.target)) closeOpen(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeOpen(); });

  UF.multiSelect = function (host, cfg) {
    cfg = cfg || {};
    var options = [], sel = {}, dirty = false;
    host.classList.add('ms');
    host.innerHTML = '<button type="button" class="ss-btn ms-btn"></button>' +
      '<div class="ss-pop ms-pop" hidden><input type="search" class="ss-q" placeholder="Search..." autocomplete="off">' +
      '<label class="ms-all"><input type="checkbox"> <b>Select all</b> <span class="muted ms-count"></span></label>' +
      '<div class="ss-list"></div><div class="ms-foot"><button type="button" class="btn ghost sm ms-clear">Clear</button></div></div>';
    var btn = host.querySelector('.ms-btn'), pop = host.querySelector('.ms-pop'), q = host.querySelector('.ss-q'),
        all = host.querySelector('.ms-all input'), cnt = host.querySelector('.ms-count'), list = host.querySelector('.ss-list');

    function count() { var n = 0; options.forEach(function (o) { if (sel[o]) n++; }); return n; }
    function label() {
      var n = count(), t;
      if (n === 0 || n === options.length) t = cfg.all || 'All'; else if (n === 1) t = options.filter(function (o) { return sel[o]; })[0]; else t = n + ' selected';
      btn.textContent = t; btn.classList.toggle('placeholder', n === 0 || n === options.length);
    }
    function matches() { var t = q.value.trim().toLowerCase(); return t ? options.filter(function (o) { return o.toLowerCase().indexOf(t) >= 0; }) : options; }
    function render() {
      var m = matches(), shown = m.slice(0, MAXROWS), on = 0;
      m.forEach(function (o) { if (sel[o]) on++; });
      all.checked = m.length > 0 && on === m.length; all.indeterminate = on > 0 && on < m.length;
      cnt.textContent = '(' + on + ' of ' + m.length + ')';
      list.innerHTML = shown.map(function (o, i) {
        return '<label class="ss-item ms-item"><input type="checkbox" data-i="' + i + '"' + (sel[o] ? ' checked' : '') + '> <span>' + esc(o) + '</span></label>';
      }).join('') + (m.length > shown.length ? '<div class="ss-none">+ ' + (m.length - shown.length) + ' more. Type to narrow the list.</div>' : '') + (m.length ? '' : '<div class="ss-none">No matches</div>');
      list._shown = shown;
    }
    function close() { pop.hidden = true; host.classList.remove('open'); if (dirty) { dirty = false; if (cfg.onChange) cfg.onChange(api.getValues()); } }
    btn.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (!pop.hidden) { closeOpen(); return; }
      closeOpen(); q.value = ''; render(); pop.hidden = false; host.classList.add('open'); open = { host: host, close: close }; q.focus();
    });
    q.addEventListener('input', render);
    list.addEventListener('change', function (e) {
      var i = e.target.getAttribute('data-i'); if (i === null) return;
      sel[list._shown[Number(i)]] = e.target.checked ? 1 : 0; dirty = true; label(); render();
    });
    all.addEventListener('change', function () {
      matches().forEach(function (o) { sel[o] = all.checked ? 1 : 0; }); dirty = true; label(); render();
    });
    host.querySelector('.ms-clear').addEventListener('click', function () { sel = {}; dirty = true; label(); render(); });
    pop.addEventListener('click', function (e) { e.stopPropagation(); });

    var api = {
      setOptions: function (list2) {
        options = (list2 || []).map(String); var keep = {}; options.forEach(function (o) { if (sel[o]) keep[o] = 1; }); sel = keep; label();
        if (!pop.hidden) render();
      },
      getValues: function () { var n = count(); return n === 0 || n === options.length ? [] : options.filter(function (o) { return sel[o]; }); },
      setValues: function (arr) { sel = {}; (arr || []).forEach(function (v) { sel[String(v)] = 1; }); label(); },
      clear: function () { sel = {}; dirty = false; label(); if (!pop.hidden) render(); }
    };
    label();
    return api;
  };
})();
