/* Recommendations page - reads ./data/recommendations.json and renders. No dependencies. */
(function () {
  'use strict';

  var DATA_URL = './data/recommendations.json';
  var state = { items: [], decision: 'all', stage: 'all' };

  function $(id) { return document.getElementById(id); }
  function safeArr(v) { return Array.isArray(v) ? v : []; }
  function safeObj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }

  function parseDate(s) {
    if (!s) return null;
    var m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    var d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }
  function dateTs(s) {
    var d = parseDate(s);
    return d ? d.getTime() : 0;
  }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(iso) {
    var d = parseDate(iso);
    if (d) return MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear();
    return iso ? String(iso) : '—';
  }

  function norm(value) {
    return String(value || '').trim().toLowerCase();
  }
  function decisionKey(value) {
    var v = norm(value);
    if (v === 'approved') return 'approved';
    if (v === 'denied') return 'denied';
    if (v === 'pending') return 'pending';
    return 'unknown';
  }
  function stageKey(value) {
    var v = norm(value).replace(/[_\s]+/g, '-');
    if (v === 'not-started' || v === 'notstarted') return 'not-started';
    if (v === 'in-progress' || v === 'inprogress') return 'in-progress';
    if (v === 'done' || v === 'complete' || v === 'completed') return 'done';
    if (v === 'unknown' || v === '') return 'unknown';
    return 'unknown';
  }
  function stageLabel(value) {
    var k = stageKey(value);
    if (k === 'not-started') return 'Not started';
    if (k === 'in-progress') return 'In progress';
    if (k === 'done') return 'Done';
    return 'Unknown';
  }
  function decisionLabel(value) {
    var k = decisionKey(value);
    if (k === 'approved') return 'Approved';
    if (k === 'denied') return 'Denied';
    if (k === 'pending') return 'Pending';
    var raw = String(value || '').trim();
    return raw || 'Unknown';
  }

  function normalizeItems(data) {
    var obj = safeObj(data);
    var raw = Array.isArray(obj.items) ? obj.items.slice() : (obj.text || obj.note || obj.summary ? [obj] : []);
    var items = [];
    for (var i = 0; i < raw.length; i++) {
      var it = safeObj(raw[i]);
      if (!it || (!it.id && !it.date && !it.summary && !it.note && !it.from)) continue;
      items.push({
        id: typeof it.id === 'string' ? it.id : '',
        date: typeof it.date === 'string' ? it.date : '',
        from: typeof it.from === 'string' ? it.from : '',
        summary: typeof it.summary === 'string' ? it.summary : (typeof it.text === 'string' ? it.text : ''),
        decision: typeof it.decision === 'string' ? it.decision : '',
        stage: typeof it.stage === 'string' ? it.stage : '',
        area: typeof it.area === 'string' ? it.area : '',
        note: typeof it.note === 'string' ? it.note : '',
        current: it.current === true,
        _index: i
      });
    }
    items.sort(function (a, b) {
      var dt = dateTs(b.date) - dateTs(a.date);
      if (dt !== 0) return dt;
      return b._index - a._index; // stable tie: later in source treated as newer
    });
    return items;
  }

  function pickCurrentItem(items) {
    var i, it;
    for (i = 0; i < items.length; i++) {
      it = items[i];
      if (it && it.current === true) return it;
    }
    for (i = 0; i < items.length; i++) {
      it = items[i];
      if (decisionKey(it.decision) === 'approved' && stageKey(it.stage) === 'in-progress') return it;
    }
    return items.length ? items[0] : null;
  }

  function getFilteredItems() {
    return state.items.filter(function (it) {
      var dOk = state.decision === 'all' || decisionKey(it.decision) === state.decision;
      var sOk = state.stage === 'all' || stageKey(it.stage) === state.stage;
      return dOk && sOk;
    });
  }

  function makeCell(labelText, valueText, className) {
    var cell = document.createElement('div');
    cell.className = 'rec-cell ' + className;
    var label = document.createElement('p');
    label.className = 'rec-label';
    label.textContent = labelText;
    cell.appendChild(label);
    var value = document.createElement('p');
    value.className = valueText.className;
    value.textContent = valueText.text;
    cell.appendChild(value);
    return cell;
  }

  function makeBadge(text, className) {
    var span = document.createElement('span');
    span.className = 'rec-badge ' + className;
    span.textContent = text;
    return span;
  }

  function render() {
    var list = $('recList');
    var countEl = $('recCount');
    if (!list || !countEl) return;

    var filtered = getFilteredItems();
    var total = state.items.length;
    var current = pickCurrentItem(state.items);
    var currentId = current ? (current.id || ('idx-' + current._index)) : null;

    var showing = filtered.length;
    if (total === 0) {
      countEl.textContent = 'No recommendations yet.';
    } else if (showing === total) {
      countEl.textContent = 'Showing ' + showing + ' recommendation' + (showing === 1 ? '' : 's') + '.';
    } else {
      countEl.textContent = 'Showing ' + showing + ' of ' + total + ' recommendation' + (total === 1 ? '' : 's') + '.';
    }

    list.textContent = '';
    if (!filtered.length) {
      var empty = document.createElement('div');
      empty.className = 'rec-empty';
      empty.textContent = total === 0 ? 'No recommendations to show yet.' : 'No recommendations match these filters.';
      list.appendChild(empty);
      return;
    }

    for (var i = 0; i < filtered.length; i++) {
      var it = filtered[i];
      var row = document.createElement('article');
      var isCurrent = currentId && (it.id || ('idx-' + it._index)) === currentId;
      row.className = 'rec-row' + (isCurrent ? ' rec-row-current' : '');

      var main = document.createElement('div');
      main.className = 'rec-row-main';

      var dateCell = document.createElement('div');
      dateCell.className = 'rec-cell rec-cell-date';
      var dateLabel = document.createElement('p');
      dateLabel.className = 'rec-label';
      dateLabel.textContent = 'Date';
      var dateVal = document.createElement('p');
      dateVal.className = 'rec-date';
      dateVal.textContent = fmtDate(it.date);
      dateCell.appendChild(dateLabel);
      dateCell.appendChild(dateVal);

      var whoCell = document.createElement('div');
      whoCell.className = 'rec-cell rec-cell-who';
      var whoLabel = document.createElement('p');
      whoLabel.className = 'rec-label';
      whoLabel.textContent = 'Who';
      var whoVal = document.createElement('p');
      whoVal.className = 'rec-who';
      whoVal.textContent = it.from || '—';
      whoCell.appendChild(whoLabel);
      whoCell.appendChild(whoVal);

      var summaryCell = document.createElement('div');
      summaryCell.className = 'rec-cell rec-cell-summary';
      var summaryLabel = document.createElement('p');
      summaryLabel.className = 'rec-label';
      summaryLabel.textContent = 'Recommendation';
      var summaryVal = document.createElement('p');
      summaryVal.className = 'rec-summary';
      summaryVal.textContent = it.summary || it.note || 'No summary provided.';
      summaryCell.appendChild(summaryLabel);
      summaryCell.appendChild(summaryVal);

      var decisionCell = document.createElement('div');
      decisionCell.className = 'rec-cell rec-cell-decision';
      var decisionLabel = document.createElement('p');
      decisionLabel.className = 'rec-label';
      decisionLabel.textContent = 'Decision';
      var decisionWrap = document.createElement('div');
      decisionWrap.className = 'rec-badges';
      var dKey = decisionKey(it.decision);
      var dClass = dKey === 'approved' ? 'rec-badge-decision-approved' : (dKey === 'denied' ? 'rec-badge-decision-denied' : 'rec-badge-decision-pending');
      decisionWrap.appendChild(makeBadge(decisionLabelText(it.decision), dClass));
      if (isCurrent) {
        decisionWrap.appendChild(makeBadge('Current', 'rec-badge-current'));
      }
      decisionCell.appendChild(decisionLabel);
      decisionCell.appendChild(decisionWrap);

      var stageCell = document.createElement('div');
      stageCell.className = 'rec-cell rec-cell-stage';
      var stageLabel = document.createElement('p');
      stageLabel.className = 'rec-label';
      stageLabel.textContent = 'Stage';
      var stageWrap = document.createElement('div');
      stageWrap.className = 'rec-badges';
      stageWrap.appendChild(makeBadge(stageLabelText(it.stage), 'rec-badge-stage'));
      stageCell.appendChild(stageLabel);
      stageCell.appendChild(stageWrap);

      main.appendChild(dateCell);
      main.appendChild(whoCell);
      main.appendChild(summaryCell);
      main.appendChild(decisionCell);
      main.appendChild(stageCell);
      row.appendChild(main);
      list.appendChild(row);
    }
  }

  function decisionLabelText(value) {
    var k = decisionKey(value);
    if (k === 'approved') return 'Approved';
    if (k === 'denied') return 'Denied';
    if (k === 'pending') return 'Pending';
    var raw = String(value || '').trim();
    return raw || 'Pending';
  }
  function stageLabelText(value) {
    var raw = String(value || '').trim();
    if (!raw) return 'Unknown';
    var k = stageKey(raw);
    if (k === 'not-started') return 'Not started';
    if (k === 'in-progress') return 'In progress';
    if (k === 'done') return 'Done';
    if (k === 'unknown') return 'Unknown';
    return raw;
  }

  function bindFilters() {
    var buttons = document.querySelectorAll('.rec-filter-btn[data-filter-group]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].addEventListener('click', function (e) {
        var btn = e.currentTarget;
        var group = btn.getAttribute('data-filter-group');
        var value = btn.getAttribute('data-filter-value') || 'all';
        if (group !== 'decision' && group !== 'stage') return;
        state[group] = value;
        var groupBtns = document.querySelectorAll('.rec-filter-btn[data-filter-group="' + group + '"]');
        for (var j = 0; j < groupBtns.length; j++) {
          var on = groupBtns[j].getAttribute('data-filter-value') === value;
          groupBtns[j].classList.toggle('active', on);
          groupBtns[j].setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        render();
      });
    }
  }

  function showError() {
    var list = $('recList');
    var countEl = $('recCount');
    if (countEl) countEl.textContent = 'Could not load recommendations.';
    if (!list) return;
    list.textContent = '';
    var box = document.createElement('div');
    box.className = 'rec-error';
    var title = document.createElement('p');
    title.className = 'rec-error-title';
    title.textContent = 'Could not load recommendations';
    var msg = document.createElement('p');
    msg.className = 'rec-error-msg';
    msg.appendChild(document.createTextNode('This page looks for '));
    var code = document.createElement('code');
    code.textContent = 'data/recommendations.json';
    msg.appendChild(code);
    msg.appendChild(document.createTextNode(' next to this page. If the file is missing or you opened the page directly, try again after the data is available or use a local server in this folder.'));
    box.appendChild(title);
    box.appendChild(msg);
    list.appendChild(box);
  }

  function load() {
    bindFilters();
    fetch(DATA_URL, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        state.items = normalizeItems(data);
        render();
      })
      .catch(function (err) {
        console.error('Failed to load recommendations:', err);
        showError();
      });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load); else load();
})();
