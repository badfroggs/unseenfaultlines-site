/* Marketing page - reads ./data/marketing.json and renders. No dependencies. */
(function () {
  'use strict';

  var DATA_URL = './data/marketing.json';
  var STAT_KEYS = ['views', 'likes', 'comments'];
  var CHECKPOINTS = [
    { key: '48h', label: '+48h' },
    { key: '7d', label: '+7d' },
    { key: '14d', label: '+14d' },
    { key: '30d', label: '+30d' }
  ];
  var READINESS_GROUPS = [
    { key: 'descriptions', label: 'Descriptions' },
    { key: 'titles', label: 'Titles' },
    { key: 'shorts_funnel', label: 'Shorts funnel' },
    { key: 'thumbnails', label: 'Thumbnails' }
  ];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var PAGE_SIZE = 50;
  var state = { items: [], groups: [], summary: [], status: 'all', type: 'all', format: 'all', query: '', limit: PAGE_SIZE, open: {} };

  function $(id) { return document.getElementById(id); }
  function safeArr(v) { return Array.isArray(v) ? v : []; }
  function safeObj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  function isNumber(v) { return typeof v === 'number' && isFinite(v); }
  function norm(v) { return String(v == null ? '' : v).trim().toLowerCase(); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (arguments.length === 3) node.textContent = text == null ? '' : String(text);
    return node;
  }

  // Episode codes are shown in the public site's E0001 format (E1 -> E0001). BATCH and other codes are unchanged.
  function displayCode(v) {
    var s = String(v == null ? '' : v).trim();
    var m = s.match(/^E(\d{1,4})$/i);
    if (!m) return s;
    var n = m[1];
    while (n.length < 4) n = '0' + n;
    return 'E' + n;
  }
  function displayText(v) {
    if (v === null || v === undefined || String(v).trim() === '') return 'No data';
    return String(v);
  }
  function formatNumber(v) { return isNumber(v) ? v.toLocaleString('en-US') : 'No data'; }
  function formatRate(v) {
    if (!isNumber(v)) return 'No data';
    return v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }
  function formatSigned(v, suffix) {
    if (!isNumber(v)) return 'No data';
    var s = v.toLocaleString('en-US', { maximumFractionDigits: 1 });
    return (v > 0 ? '+' : '') + s + (suffix || '');
  }
  function deltaClass(v) { return !isNumber(v) || v === 0 ? 'zero' : (v > 0 ? 'pos' : 'neg'); }

  function parseDate(v) {
    if (!v) return null;
    var m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?/);
    if (!m) { var d = new Date(v); return isNaN(d.getTime()) ? null : { date: d, hasTime: false }; }
    if (m[4] !== undefined && m[6]) {
      var iso = new Date(String(v).replace('Z', '+00:00'));
      if (!isNaN(iso.getTime())) return { date: iso, hasTime: true, zoned: true };
    }
    return { date: new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0))), hasTime: m[4] !== undefined, zoned: false };
  }
  // Timestamps are shown in Mountain Time (America/Denver).
  function formatDate(v, withTime) {
    var p = parseDate(v);
    if (!p) return displayText(v);
    if (p.hasTime && p.zoned && withTime) {
      try {
        return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(p.date) + ' MT';
      } catch (e) { /* fall through */ }
    }
    var d = p.date;
    return MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear();
  }

  function typeKey(v) {
    var k = norm(v).replace(/[\s-]+/g, '_');
    if (k === 'thumbnail_test' || k === 'thumbnails') return 'thumbnail';
    return k;
  }
  function typeLabel(v) {
    var k = typeKey(v);
    if (k === 'title') return 'Title';
    if (k === 'thumbnail') return 'Thumbnail';
    if (k === 'description') return 'Description';
    if (k === 'shorts_funnel') return 'Shorts funnel';
    return humanize(v);
  }
  function formatKey(change) {
    var raw = norm(change.format) || norm(change.video_type);
    if (raw === 'episodes') return 'episode';
    if (raw === 'shorts') return 'short';
    return raw;
  }
  function formatLabel(change) {
    var k = formatKey(change);
    if (k === 'episode') return 'Episode';
    if (k === 'short') return 'Short';
    if (k === 'batch') return 'Batch';
    return humanize(change.format || change.video_type);
  }
  function statusKey(v) {
    var k = norm(v);
    return (k === 'planned' || k === 'live' || k === 'evaluated') ? k : 'unknown';
  }
  function humanize(v) {
    var raw = String(v == null ? '' : v).trim();
    if (!raw) return 'No data';
    raw = raw.replace(/[_-]+/g, ' ');
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }
  function makeBadge(text, className) { return el('span', 'marketing-badge' + (className ? ' ' + className : ''), text); }
  function statusBadge(status) {
    var k = statusKey(status);
    return makeBadge(k === 'unknown' ? humanize(status) : humanize(k), 'marketing-badge-status marketing-badge-' + k);
  }

  /* ---------- Readiness scorecard ---------- */
  function makeSummaryCard(label, value) {
    var card = el('article', 'summary-card');
    card.appendChild(el('p', 'summary-label', label));
    card.appendChild(el('p', 'summary-value' + (isNumber(value) ? '' : ' summary-value-muted'), formatNumber(value)));
    return card;
  }
  function renderTotals(audit) {
    var c = $('marketingTotals');
    if (!c) return;
    var t = safeObj(audit.totals);
    var ep = isNumber(t.episodes) ? t.episodes : null;
    var sh = isNumber(t.shorts) ? t.shorts : null;
    var up = isNumber(t.uploads) ? t.uploads : (ep !== null && sh !== null ? ep + sh : null);
    c.textContent = '';
    c.appendChild(makeSummaryCard('Episodes', ep));
    c.appendChild(makeSummaryCard('Shorts', sh));
    c.appendChild(makeSummaryCard('Uploads', up));
  }
  function makeReadinessMetric(metric) {
    var item = el('div', 'marketing-metric');
    var head = el('div', 'marketing-metric-head');
    var label = displayText(metric.label);
    head.appendChild(el('p', 'marketing-metric-label', label));
    var done = isNumber(metric.done) ? metric.done : null;
    var total = isNumber(metric.total) ? metric.total : null;
    var pct = done !== null && total !== null && total > 0 ? Math.round(done / total * 100) : null;
    var ratio = done !== null && total !== null ? formatNumber(done) + ' / ' + formatNumber(total) : 'No data';
    var nums = el('div', 'marketing-metric-numbers');
    nums.appendChild(el('span', 'marketing-metric-ratio', ratio));
    nums.appendChild(el('span', 'marketing-metric-percent', pct === null ? 'No data' : pct + '%'));
    head.appendChild(nums);
    item.appendChild(head);
    var bar = el('div', 'marketing-progress');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', label);
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    if (pct !== null) { bar.setAttribute('aria-valuenow', String(pct)); bar.setAttribute('aria-valuetext', ratio + ', ' + pct + '%'); }
    else bar.setAttribute('aria-valuetext', 'No data');
    var fill = el('span', 'marketing-progress-fill');
    fill.style.width = (pct === null ? 0 : Math.max(0, Math.min(100, pct))) + '%';
    bar.appendChild(fill);
    item.appendChild(bar);
    return item;
  }
  function renderReadiness(data) {
    var audit = safeObj(data.readiness_audit);
    var date = $('auditDate');
    if (date) date.textContent = 'Baseline audit: ' + formatDate(audit.date || data.updated_at);
    renderTotals(audit);
    var c = $('readinessGroups');
    if (!c) return;
    var metrics = safeArr(audit.metrics);
    c.textContent = '';
    READINESS_GROUPS.forEach(function (g) {
      var panel = el('article', 'panel marketing-readiness-group');
      var head = el('div', 'marketing-readiness-head');
      head.appendChild(el('h3', '', g.label));
      panel.appendChild(head);
      var gm = metrics.filter(function (m) { return norm(safeObj(m).group) === g.key; });
      if (!gm.length) panel.appendChild(el('p', 'marketing-no-data', 'No data'));
      else gm.forEach(function (m) { panel.appendChild(makeReadinessMetric(safeObj(m))); });
      c.appendChild(panel);
    });
  }

  /* ---------- Summary strip by change type ---------- */
  // Recompute "Results by change type" from the changes currently shown in the list.
  var TYPE_ORDER = ['title', 'thumbnail', 'description', 'shorts_funnel'];
  function summarizeChanges(changes) {
    var present = {};
    changes.forEach(function (c) { present[typeKey(c.change_type)] = true; });
    var keys = TYPE_ORDER.concat(Object.keys(present).filter(function (k) { return TYPE_ORDER.indexOf(k) === -1; }).sort());
    return keys.map(function (k) {
      var items = changes.filter(function (c) { return typeKey(c.change_type) === k; });
      var counts = { planned: 0, live: 0, evaluated: 0 };
      var lifts = [];
      items.forEach(function (c) {
        var st = norm(c.status);
        if (Object.prototype.hasOwnProperty.call(counts, st)) counts[st] += 1;
        var lift = safeObj(c.window).lift_pct;
        if ((st === 'live' || st === 'evaluated') && isNumber(lift)) lifts.push(lift);
      });
      var avg = lifts.length ? Math.round(lifts.reduce(function (a, b) { return a + b; }, 0) / lifts.length * 10) / 10 : null;
      return { type: k, total: items.length, counts: counts, measured: lifts.length, avg_lift_pct: avg };
    });
  }
  function renderTypeSummary(summary) {
    var c = $('typeSummary');
    if (!c) return;
    c.textContent = '';
    safeArr(summary || state.summary).forEach(function (s) {
      s = safeObj(s);
      var card = el('article', 'marketing-type-card');
      card.appendChild(el('h4', 'marketing-type-name', typeLabel(s.type)));
      var counts = safeObj(s.counts);
      var row = el('div', 'marketing-type-counts');
      [['planned', 'Planned'], ['live', 'Live'], ['evaluated', 'Evaluated']].forEach(function (pair) {
        var box = el('div', 'marketing-type-count');
        box.appendChild(el('span', 'marketing-type-count-num', isNumber(counts[pair[0]]) ? String(counts[pair[0]]) : 'No data'));
        box.appendChild(el('span', 'marketing-type-count-label', pair[1]));
        row.appendChild(box);
      });
      card.appendChild(row);
      var lift = el('div', 'marketing-type-lift');
      lift.appendChild(el('span', 'marketing-stat-label', 'Avg views/day lift vs Original'));
      var v = s.avg_lift_pct;
      lift.appendChild(el('strong', 'marketing-type-lift-value delta ' + deltaClass(v), formatSigned(v, '%')));
      if (isNumber(v) && isNumber(s.measured)) {
        lift.appendChild(el('span', 'marketing-source', 'From ' + s.measured + ' measured change' + (s.measured === 1 ? '' : 's')));
      } else {
        lift.appendChild(el('span', 'marketing-source', isNumber(s.total) && s.total === 0 ? 'No tests logged yet' : 'Until live tests have window data'));
      }
      card.appendChild(lift);
      c.appendChild(card);
    });
  }

  /* ---------- Filters ---------- */
  function matches(change) {
    var sOk = state.status === 'all' || statusKey(change.status) === state.status;
    var tOk = state.type === 'all' || typeKey(change.change_type) === state.type;
    var fOk = state.format === 'all' || formatKey(change) === state.format;
    return sOk && tOk && fOk;
  }

  /* ---------- Per-video side-by-side cards ---------- */
  function metricRow(label, value, className) {
    var row = el('div', 'marketing-col-metric');
    row.appendChild(el('span', 'marketing-stat-label', label));
    row.appendChild(el('strong', 'marketing-col-metric-value' + (className ? ' ' + className : '') + (value === 'No data' ? ' is-nodata' : ''), value));
    return row;
  }


  function makeOriginalColumn(group) {
    var o = safeObj(group.original);
    var col = el('section', 'marketing-col marketing-col-original');
    var head = el('div', 'marketing-col-head');
    head.appendChild(el('h4', 'marketing-col-title', 'Original'));
    col.appendChild(head);
    var badges = el('div', 'marketing-badges marketing-col-badges');
    badges.appendChild(makeBadge(group.is_batch ? 'Batch baseline' : 'As published', 'marketing-badge-type'));
    col.appendChild(badges);
    var when = o.date ? formatDate(o.date, true) : (group.is_batch ? 'Audit ' + formatDate(state.auditDate) : 'No data');
    if (!group.is_batch && group.privacy && group.privacy !== 'public' && o.date) when = 'Scheduled ' + when;
    col.appendChild(el('p', 'marketing-col-date', when));
    col.appendChild(el('p', 'marketing-col-label', group.is_batch ? 'Before' : 'Original packaging'));
    col.appendChild(el('p', 'marketing-col-text', displayText(o.before)));
    var m = o.metrics ? safeObj(o.metrics) : null;
    var box = el('div', 'marketing-col-metrics');
    box.appendChild(metricRow('Views/day', m ? formatRate(m.views_per_day) : 'No data'));
    box.appendChild(metricRow('Views gained', m ? formatNumber(m.views_gained) : 'No data'));
    if (m && isNumber(m.days)) box.appendChild(el('p', 'marketing-source', 'Over ' + formatRate(m.days) + ' days, publish to ' + (group.hasLive ? 'first live change' : 'latest snapshot')));
    else if (o.reason === 'not public yet') box.appendChild(el('p', 'marketing-source', 'Not public yet'));
    else if (o.reason === 'too early') box.appendChild(el('p', 'marketing-source', 'Less than a day of public data'));
    col.appendChild(box);
    return col;
  }

  function makeCheckpointStrip(change) {
    var wrap = el('div', 'marketing-col-checkpoints');
    wrap.appendChild(el('p', 'marketing-col-label', 'Checkpoints'));
    var grid = el('div', 'marketing-col-cp-grid');
    var cps = safeObj(change.checkpoints);
    var base = safeObj(change.baseline_stats);
    CHECKPOINTS.forEach(function (def) {
      var cell = el('div', 'marketing-col-cp');
      cell.appendChild(el('span', 'marketing-col-cp-label', def.label));
      var cp = cps[def.key];
      if (!cp || typeof cp !== 'object') {
        cell.appendChild(el('span', 'marketing-col-cp-value is-nodata', 'No data'));
      } else {
        cp = safeObj(cp);
        cell.appendChild(el('span', 'marketing-col-cp-value', formatNumber(cp.views) + ' views'));
        var d = safeObj(cp.delta);
        var dv = isNumber(d.views) ? d.views : (isNumber(cp.views) && isNumber(base.views) ? cp.views - base.views : null);
        cell.appendChild(el('span', 'marketing-delta delta ' + deltaClass(dv), isNumber(dv) ? formatSigned(dv) + ' vs baseline' : 'No data'));
      }
      grid.appendChild(cell);
    });
    wrap.appendChild(grid);
    return wrap;
  }

  function makeChangeColumn(change, col, index) {
    col = safeObj(col);
    var node = el('section', 'marketing-col marketing-col-change marketing-col-' + statusKey(change.status));
    var head = el('div', 'marketing-col-head');
    head.appendChild(el('h4', 'marketing-col-title', 'Change ' + index));
    head.appendChild(el('span', 'marketing-change-id', displayText(change.id)));
    node.appendChild(head);
    var badges = el('div', 'marketing-badges marketing-col-badges');
    badges.appendChild(makeBadge(typeLabel(change.change_type), 'marketing-badge-type'));
    badges.appendChild(statusBadge(change.status));
    node.appendChild(badges);
    node.appendChild(el('p', 'marketing-col-date', formatDate(change.date, true)));
    node.appendChild(el('p', 'marketing-col-label', 'Changed to'));
    node.appendChild(el('p', 'marketing-col-text', displayText(change.after)));
    if (index > 1 && change.before) {
      node.appendChild(el('p', 'marketing-col-label', 'Was'));
      node.appendChild(el('p', 'marketing-col-text marketing-col-was', displayText(change.before)));
    }

    var w = change.window ? safeObj(change.window) : col;
    var m = w.metrics ? safeObj(w.metrics) : null;
    var box = el('div', 'marketing-col-metrics');
    box.appendChild(metricRow('Views/day', m ? formatRate(m.views_per_day) : 'No data'));
    box.appendChild(metricRow('Views gained', m ? formatNumber(m.views_gained) : 'No data'));
    var lift = isNumber(w.lift_pct) ? w.lift_pct : null;
    var liftText = lift !== null ? formatSigned(lift, '%') : (m && w.reason === 'no original baseline' ? 'No data' : 'No data');
    box.appendChild(metricRow('Lift vs Original', liftText, 'delta ' + deltaClass(lift)));
    if (m && isNumber(m.days)) box.appendChild(el('p', 'marketing-source', 'Over ' + formatRate(m.days) + ' days'));
    node.appendChild(box);

    var base = safeObj(change.baseline_stats);
    var baseParts = STAT_KEYS.map(function (k) { return humanize(k) + ' ' + formatNumber(base[k]); });
    var baseAllMissing = STAT_KEYS.every(function (k) { return !isNumber(base[k]); });
    node.appendChild(el('p', 'marketing-col-label', 'Baseline stats'));
    node.appendChild(el('p', 'marketing-col-small' + (baseAllMissing ? ' is-nodata' : ''), baseAllMissing ? 'No data' : baseParts.join(' · ')));

    node.appendChild(makeCheckpointStrip(change));

    if (change.hypothesis) {
      node.appendChild(el('p', 'marketing-col-label', 'Hypothesis'));
      node.appendChild(el('p', 'marketing-col-small', String(change.hypothesis)));
    }
    if (change.outcome_note) {
      node.appendChild(el('p', 'marketing-col-label', 'Note'));
      node.appendChild(el('p', 'marketing-col-small marketing-col-note', String(change.outcome_note)));
    }
    return node;
  }

  function makeVideoCard(group, byId) {
    var card = el('article', 'marketing-video' + (group.is_batch ? ' marketing-video-batch' : ''));
    var top = el('div', 'marketing-change-top');
    var left = el('div', 'marketing-video-heading');
    left.appendChild(el('h3', 'marketing-video-title', displayText(group.video_title)));
    left.appendChild(el('p', 'marketing-video-id', (group.is_batch ? 'Batch: ' : 'Video ID: ') + displayText(group.video_id)));
    top.appendChild(left);
    var badges = el('div', 'marketing-badges');
    badges.appendChild(makeBadge(formatLabel(group), 'marketing-badge-type'));
    var n = safeArr(group.changes).length;
    badges.appendChild(makeBadge(n + ' change' + (n === 1 ? '' : 's')));
    top.appendChild(badges);
    card.appendChild(top);

    var scroller = el('div', 'marketing-cols');
    scroller.setAttribute('tabindex', '0');
    scroller.setAttribute('role', 'group');
    scroller.setAttribute('aria-label', 'Original and changes for ' + displayText(group.video_title));
    scroller.appendChild(makeOriginalColumn(group));
    var shown = 0;
    safeArr(group.changes).forEach(function (col) {
      col = safeObj(col);
      var change = byId[col.id];
      if (!change || !matches(change)) return;
      shown++;
      scroller.appendChild(makeChangeColumn(change, col, col.index || shown));
    });
    card.appendChild(scroller);
    card._shown = shown;
    return card;
  }

  function fallbackGroups() {
    // If video_groups is missing, group the flat change list by video_id.
    var order = [], map = {};
    state.items.forEach(function (c) {
      var vid = c.video_id || 'unknown';
      if (!map[vid]) { map[vid] = { video_id: vid, video_title: c.video_title, format: formatKey(c), is_batch: formatKey(c) === 'batch', code: c.code, episode_number: c.episode_number, short_number: c.short_number, original: { before: c.before }, changes: [] }; order.push(vid); }
      map[vid].changes.push({ id: c.id, index: map[vid].changes.length + 1 });
    });
    return order.map(function (v) { return map[v]; });
  }

  function searchMatch(group, changes) {
    var q = norm(state.query);
    if (!q) return true;
    var hay = [group.code, displayCode(group.code), group.video_title, group.video_id];
    changes.forEach(function (c) {
      hay.push(c.code, displayCode(c.code), c.video_title, c.before, c.after, c.hypothesis, c.outcome_note);
    });
    var text = hay.map(function (v) { return norm(v); }).join(' \u0001 ');
    // Every word typed must appear somewhere.
    return q.split(/\s+/).every(function (word) { return text.indexOf(word) !== -1; });
  }

  function visibleGroups() {
    var byId = {};
    state.items.forEach(function (c) { if (c.id) byId[c.id] = c; });
    var groups = state.groups.length ? state.groups : fallbackGroups();
    var out = [];
    groups.forEach(function (g) {
      g = safeObj(g);
      var all = [], shown = [];
      safeArr(g.changes).forEach(function (col) {
        var ch = byId[safeObj(col).id];
        if (!ch) return;
        all.push(ch);
        if (matches(ch)) shown.push(ch);
      });
      if (!shown.length) return;
      if (!searchMatch(g, all)) return;
      g.hasLive = all.some(function (ch) { return statusKey(ch.status) !== 'planned'; });
      out.push({ group: g, all: all, shown: shown });
    });
    return { list: out, byId: byId, totalGroups: groups.length };
  }

  function groupStatus(changes) {
    var set = {};
    changes.forEach(function (c) { set[statusKey(c.status)] = true; });
    var keys = Object.keys(set);
    if (keys.length === 1) return keys[0];
    if (set.live) return 'live';
    if (set.evaluated) return 'evaluated';
    return keys[0] || 'unknown';
  }

  function groupLift(entry) {
    // Latest measured % lift among the shown changes.
    var lift = null;
    entry.shown.forEach(function (c) {
      var w = safeObj(c.window);
      if (isNumber(w.lift_pct)) lift = w.lift_pct;
    });
    return lift;
  }

  function makeRow(entry, byId, idx) {
    var g = entry.group;
    var key = String(g.video_id || ('g' + idx));
    var isOpen = state.open[key] === true;
    var wrap = el('div', 'marketing-row-wrap' + (isOpen ? ' is-open' : '') + (g.is_batch ? ' is-batch' : ''));
    var btn = el('button', 'marketing-row');
    btn.type = 'button';
    btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    var detailId = 'marketing-detail-' + idx;
    btn.setAttribute('aria-controls', detailId);

    btn.appendChild(el('span', 'marketing-code-badge' + (g.is_batch ? ' is-batch' : ''), g.code ? displayText(displayCode(g.code)) : displayText(g.is_batch ? 'BATCH' : null)));
    btn.appendChild(el('span', 'marketing-row-title', displayText(g.video_title)));
    var n = entry.shown.length;
    btn.appendChild(el('span', 'marketing-row-count', n + ' change' + (n === 1 ? '' : 's')));
    var st = groupStatus(entry.shown);
    var pill = statusBadge(st);
    pill.classList.add('marketing-row-status');
    btn.appendChild(pill);

    var om = safeObj(safeObj(g.original).metrics);
    var metric = el('span', 'marketing-row-metric');
    metric.appendChild(el('span', 'marketing-row-metric-label', 'Orig. views/day'));
    metric.appendChild(el('span', 'marketing-row-metric-value' + (isNumber(om.views_per_day) ? '' : ' is-nodata'), isNumber(om.views_per_day) ? formatRate(om.views_per_day) : 'No data'));
    var lift = groupLift(entry);
    metric.appendChild(el('span', 'marketing-row-metric-sep', '·'));
    metric.appendChild(el('span', 'marketing-row-metric-label', 'Lift'));
    metric.appendChild(el('span', 'marketing-row-metric-value delta ' + deltaClass(lift) + (isNumber(lift) ? '' : ' is-nodata'), isNumber(lift) ? formatSigned(lift, '%') : 'No data'));
    btn.appendChild(metric);

    var chev = el('span', 'marketing-chevron', '\u25BE');
    chev.setAttribute('aria-hidden', 'true');
    btn.appendChild(chev);
    wrap.appendChild(btn);

    var detail = el('div', 'marketing-row-detail');
    detail.id = detailId;
    if (isOpen) detail.appendChild(makeVideoCard(g, byId)); // lazy: built only when open
    else detail.hidden = true;
    wrap.appendChild(detail);

    btn.addEventListener('click', function () {
      var open = btn.getAttribute('aria-expanded') !== 'true';
      state.open[key] = open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      wrap.classList.toggle('is-open', open);
      if (open) {
        if (!detail.firstChild) detail.appendChild(makeVideoCard(g, byId));
        detail.hidden = false;
      } else {
        detail.hidden = true;
        detail.textContent = ''; // release the detail DOM while collapsed
      }
    });
    wrap._key = key;
    return wrap;
  }

  function renderChanges() {
    var list = $('marketingList');
    var countEl = $('marketingCount');
    if (!list || !countEl) return;
    var v = visibleGroups();
    var groups = v.list;
    list.textContent = '';
    var page = groups.slice(0, state.limit);
    var frag = document.createDocumentFragment();
    page.forEach(function (entry, i) { frag.appendChild(makeRow(entry, v.byId, i)); });
    list.appendChild(frag);

    var totalChanges = state.items.length;
    var shownChanges = 0;
    groups.forEach(function (e) { shownChanges += e.shown.length; });
    if (!v.totalGroups) {
      countEl.textContent = 'No changes logged yet.';
    } else {
      var txt = 'Showing ' + page.length + ' of ' + groups.length + ' video' + (groups.length === 1 ? '' : 's');
      if (groups.length !== v.totalGroups || shownChanges !== totalChanges) txt += ' (filtered from ' + v.totalGroups + ')';
      txt += ' · ' + shownChanges + ' change' + (shownChanges === 1 ? '' : 's');
      countEl.textContent = txt + '.';
    }
    // Summary cards reflect the filtered rows (every shown change, including rows past "Show more").
    var shownList = [];
    groups.forEach(function (e) { e.shown.forEach(function (ch) { shownList.push(ch); }); });
    renderTypeSummary(summarizeChanges(shownList));

    if (!groups.length) {
      list.appendChild(el('div', 'rec-empty', v.totalGroups ? 'No videos match these filters or search.' : 'No changes to show yet.'));
    }
    var moreRow = $('marketingMoreRow');
    if (moreRow) moreRow.hidden = groups.length <= page.length;
    var ex = $('expandAllBtn'), co = $('collapseAllBtn');
    if (ex) ex.disabled = !page.length;
    if (co) co.disabled = !page.length;
  }

  function setAllOpen(open) {
    var rows = document.querySelectorAll('#marketingList .marketing-row-wrap');
    for (var i = 0; i < rows.length; i++) {
      var wrap = rows[i];
      var btn = wrap.querySelector('.marketing-row');
      var isOpen = btn.getAttribute('aria-expanded') === 'true';
      if (isOpen !== open) btn.click();
    }
  }

  function bindToolbar() {
    var search = $('marketingSearch');
    var clear = $('marketingSearchClear');
    if (search) {
      search.addEventListener('input', function () {
        state.query = search.value;
        state.limit = PAGE_SIZE;
        if (clear) clear.hidden = !search.value;
        renderChanges();
      });
      search.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && search.value) { search.value = ''; state.query = ''; state.limit = PAGE_SIZE; if (clear) clear.hidden = true; renderChanges(); }
      });
    }
    if (clear) clear.addEventListener('click', function () {
      if (search) { search.value = ''; search.focus(); }
      state.query = ''; state.limit = PAGE_SIZE; clear.hidden = true; renderChanges();
    });
    var ex = $('expandAllBtn'), co = $('collapseAllBtn');
    if (ex) ex.addEventListener('click', function () { setAllOpen(true); });
    if (co) co.addEventListener('click', function () { setAllOpen(false); });
    var more = $('showMoreBtn');
    if (more) more.addEventListener('click', function () { state.limit += PAGE_SIZE; renderChanges(); });
  }

  function bindFilters() {
    var btns = document.querySelectorAll('.rec-filter-btn[data-filter-group]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function (ev) {
        var btn = ev.currentTarget;
        var group = btn.getAttribute('data-filter-group');
        state[group] = btn.getAttribute('data-filter-value');
        var gb = document.querySelectorAll('.rec-filter-btn[data-filter-group="' + group + '"]');
        for (var j = 0; j < gb.length; j++) {
          var on = gb[j] === btn;
          gb[j].classList.toggle('active', on);
          gb[j].setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        state.limit = PAGE_SIZE;
        renderChanges();
      });
    }
  }

  function makeErrorBox(titleText) {
    var box = el('div', 'rec-error');
    box.appendChild(el('p', 'rec-error-title', titleText));
    var msg = el('p', 'rec-error-msg');
    msg.appendChild(document.createTextNode('This page looks for '));
    msg.appendChild(el('code', '', 'data/marketing.json'));
    msg.appendChild(document.createTextNode(' next to this page. If the file is missing or you opened the page directly, use a local server in this folder after the data is available.'));
    box.appendChild(msg);
    return box;
  }
  function showError() {
    var date = $('auditDate');
    if (date) date.textContent = 'Baseline audit: No data';
    renderTotals({});
    var r = $('readinessGroups');
    if (r) { r.textContent = ''; r.appendChild(makeErrorBox('Could not load readiness scorecard')); }
    var ts = $('typeSummary');
    if (ts) ts.textContent = '';
    var count = $('marketingCount');
    if (count) count.textContent = 'Could not load marketing changes.';
    var list = $('marketingList');
    if (list) { list.textContent = ''; list.appendChild(makeErrorBox('Could not load change tracker')); }
  }

  function load() {
    bindFilters();
    bindToolbar();
    fetch(DATA_URL, { cache: 'no-store' })
      .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
      .then(function (data) {
        var d = safeObj(data);
        state.items = safeArr(d.changes).map(function (c) { return safeObj(c); });
        state.groups = safeArr(d.video_groups).map(function (g) { return safeObj(g); });
        state.summary = safeArr(d.type_summary);
        state.auditDate = safeObj(d.readiness_audit).date || d.updated_at;
        renderReadiness(d);
        renderTypeSummary();
        renderChanges();
      })
      .catch(function (err) { console.error('Failed to load marketing data:', err); showError(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load); else load();
})();
