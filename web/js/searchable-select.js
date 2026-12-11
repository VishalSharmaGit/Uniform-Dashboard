/* Turns any <select> into a searchable dropdown. The original <select> stays in the DOM (hidden),
   so existing code that reads .value, rewrites options or listens to "change" keeps working. */
(function () {
  'use strict';
  var UF = window.UF;
  var desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var openOne = null;
  function closeAll() { if (openOne) { openOne.hidden = true; openOne.parentNode.classList.remove('open'); openOne = null; } }
  document.addEventListener('click', function (e) { if (!e.target.closest('.ss')) closeAll(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeAll(); });

  UF.enhanceSelect = function (sel) {
    if (!sel || sel._ss) return; sel._ss = true;
    var wrap = document.createElement('div'); wrap.className = 'ss';
    var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'ss-btn';
    var pop = document.createElement('div'); pop.className = 'ss-pop'; pop.hidden = true;
    pop.innerHTML = '<input type="search" class="ss-q" placeholder="Search..." autocomplete="off"><div class="ss-list"></div>';
    sel.parentNode.insertBefore(wrap, sel); wrap.appendChild(sel); wrap.appendChild(btn); wrap.appendChild(pop); sel.style.display = 'none';
    var q = pop.querySelector('.ss-q'), list = pop.querySelector('.ss-list');

    function label() { var o = sel.options[sel.selectedIndex]; btn.textContent = o ? o.textContent : ''; btn.classList.toggle('placeholder', !sel.value); }
    function renderList() {
      var t = q.value.trim().toLowerCase(), html = '';
      [].forEach.call(sel.options, function (o) {
        if (t && o.textContent.toLowerCase().indexOf(t) < 0) return;
        html += '<div class="ss-item' + (o.value === sel.value ? ' sel' : '') + '" data-v="' + esc(o.value) + '">' + esc(o.textContent) + '</div>';
      });
      list.innerHTML = html || '<div class="ss-none">No matches</div>';
    }
    function choose(v) {
      desc.set.call(sel, v); label(); closeAll();
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    Object.defineProperty(sel, 'value', { configurable: true, get: function () { return desc.get.call(sel); }, set: function (v) { desc.set.call(sel, v); label(); } });
    new MutationObserver(function () { label(); if (!pop.hidden) renderList(); }).observe(sel, { childList: true, subtree: true });
    btn.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (!pop.hidden) { closeAll(); return; }
      closeAll(); q.value = ''; renderList(); pop.hidden = false; wrap.classList.add('open'); openOne = pop; q.focus();
      var s = list.querySelector('.sel'); if (s) s.scrollIntoView({ block: 'nearest' });
    });
    q.addEventListener('input', renderList);
    q.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); var f = list.querySelector('.ss-item'); if (f) choose(f.getAttribute('data-v')); } });
    list.addEventListener('click', function (e) { var it = e.target.closest('.ss-item'); if (it) choose(it.getAttribute('data-v')); });
    pop.addEventListener('click', function (e) { e.stopPropagation(); });
    label();
  };
  UF.enhanceIds = function (ids) { ids.forEach(function (id) { UF.enhanceSelect(document.getElementById(id)); }); };
})();
