/* Website analytics page - reads stats.website from ./data/stats.json. */
(function () {
  'use strict';

  var DATA_URL = './data/stats.json';
  var TRACKING_START = '2026-12-15';
  var PERIODS = ['day', 'week', 'month', 'year', 'all'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var state = { data: null, period: 'all', chart: null, hasRendered: false };
  var denverFormatter = null;

  function $(id) { return document.getElementById(id); }
  function esc(value) {
    return value == null ? '' : String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function safeArr(value) { return Array.isArray(value) ? value : []; }
  function safeObj(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
  function isNum(value) { return typeof value === 'number' && isFinite(value); }
  function fmtNumFull(value) { return isNum(value) ? value.toLocaleString('en-US') : 'No data'; }
  function setText(id, value) { var el = $(id); if (el) el.textContent = value; }

  function parseDay(value) {
    var match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    var date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
    if (date.getUTCFullYear() !== +match[1] || date.getUTCMonth() !== +match[2] - 1 || date.getUTCDate() !== +match[3]) return null;
    return date;
  }
  function fmtDate(value) {
    var date = parseDay(value);
    return date ? MONTHS[date.getUTCMonth()] + ' ' + date.getUTCDate() + ', ' + date.getUTCFullYear() : 'No data';
  }
  function fmtDateShort(value) {
    var date = parseDay(value);
    return date ? MONTHS[date.getUTCMonth()] + ' ' + date.getUTCDate() : '';
  }
  function formatRange(period) {
    if (!period || !parseDay(period.start) || !parseDay(period.end)) return 'No data';
    if (period.start === period.end) return fmtDate(period.start);
    return fmtDate(period.start) + ' - ' + fmtDate(period.end);
  }
  function denverToday() {
    try {
      if (!denverFormatter) {
        denverFormatter = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit' });
      }
      var now = new Date();
      if (typeof denverFormatter.formatToParts === 'function') {
        var values = {};
        denverFormatter.formatToParts(now).forEach(function (part) { values[part.type] = part.value; });
        if (values.year && values.month && values.day) return values.year + '-' + values.month + '-' + values.day;
      }
      var match = denverFormatter.format(now).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      if (match) return match[3] + '-' + ('0' + match[1]).slice(-2) + '-' + ('0' + match[2]).slice(-2);
    } catch (e) {}
    return null;
  }

  function websiteData() { return safeObj(safeObj(state.data).website); }
  function selectedPeriod() {
    var website = websiteData();
    if (website.available !== true) return null;
    var raw = safeObj(website.periods)[state.period];
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  }

  // Keep the overview's rolling-number behavior, including reduced-motion support.
  function setOverviewValue(el, tile, animate) {
    if (!el) return;
    if (el._ufAnimation) {
      cancelAnimationFrame(el._ufAnimation);
      el._ufAnimation = null;
    }
    var next = isNum(tile.value) ? tile.value : null;
    var previous = isNum(el._ufDisplayValue) ? el._ufDisplayValue : null;
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.classList.toggle('summary-value-muted', next === null);
    if (next === null) {
      el._ufDisplayValue = null;
      el.textContent = 'No data';
      return;
    }
    if (!animate || previous === null || previous === next || reduced) {
      el._ufDisplayValue = next;
      el.textContent = fmtNumFull(next);
      return;
    }
    var start = null;
    function frame(now) {
      if (start === null) start = now;
      var progress = Math.min(1, (now - start) / 700);
      var eased = 1 - Math.pow(1 - progress, 3);
      var shown = Math.round(previous + (next - previous) * eased);
      el._ufDisplayValue = shown;
      el.textContent = fmtNumFull(shown);
      if (progress < 1) el._ufAnimation = requestAnimationFrame(frame);
      else {
        el._ufAnimation = null;
        el._ufDisplayValue = next;
        el.textContent = fmtNumFull(next);
      }
    }
    el._ufAnimation = requestAnimationFrame(frame);
  }

  function updatePeriodControls(period) {
    document.querySelectorAll('.bucket-btn[data-period]').forEach(function (btn) {
      var active = btn.getAttribute('data-period') === state.period;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    setText('periodRangeLabel', state.period === 'all' ? 'All time' : (period ? formatRange(period) : 'No data'));
  }

  function renderSummary(period) {
    var hasData = !!period && period.hasData === true;
    var visits = hasData && isNum(period.visits) ? period.visits : null;
    var pageViews = hasData && isNum(period.pageViews) ? period.pageViews : null;
    setOverviewValue($('websiteVisits'), { value: visits }, state.hasRendered);
    setOverviewValue($('websitePageViews'), { value: pageViews }, state.hasRendered);
    setText('websiteCoverage', period && parseDay(period.start) && parseDay(period.end) ? 'Covers ' + formatRange(period) + '.' : 'No data');
  }

  function rankedListHtml(items, labelKey) {
    var list = safeArr(items).slice(0, 10);
    if (!list.length) return '<p class="website-empty">No data</p>';
    var rows = '';
    list.forEach(function (item) {
      var it = safeObj(item);
      var rawLabel = it[labelKey];
      var label = rawLabel == null || String(rawLabel).trim() === '' ? 'No data' : String(rawLabel);
      var value = isNum(it.pageViews) ? fmtNumFull(it.pageViews) + (it.pageViews === 1 ? ' page view' : ' page views') : 'No data';
      rows += '<li><span class="website-list-label" title="' + esc(label) + '">' + esc(label) + '</span>' +
        '<span class="ex-val">' + esc(value) + '</span></li>';
    });
    return '<ul class="extras-list website-list">' + rows + '</ul>';
  }

  function renderLists(period) {
    var hasData = !!period && period.hasData === true;
    $('websiteTopPages').innerHTML = rankedListHtml(hasData ? period.topPages : [], 'path');
    $('websiteReferrers').innerHTML = rankedListHtml(hasData ? period.referrers : [], 'host');
    $('websiteCountries').innerHTML = rankedListHtml(hasData ? period.countries : [], 'name');
    $('websiteDevices').innerHTML = rankedListHtml(hasData ? period.devices : [], 'name');
  }

  function destroyChart() {
    if (state.chart && typeof state.chart.destroy === 'function') {
      try { state.chart.destroy(); } catch (e) {}
    }
    state.chart = null;
  }
  function setChartEmpty(message) {
    var canvas = $('websiteDailyChart');
    if (!canvas || !canvas.parentNode) return;
    var box = canvas.parentNode;
    var empty = box.querySelector('.chart-box-empty');
    if (message) {
      canvas.hidden = true;
      if (!empty) {
        empty = document.createElement('div');
        empty.className = 'chart-empty chart-box-empty';
        box.appendChild(empty);
      }
      empty.textContent = message;
    } else {
      canvas.hidden = false;
      if (empty) empty.parentNode.removeChild(empty);
    }
  }

  function chartDates(period) {
    if (!period) return [];
    var start = parseDay(period.start);
    var end = parseDay(period.end);
    var tracking = parseDay(TRACKING_START);
    if (!start || !end || !tracking) return [];
    if (start < tracking) start = tracking;
    var today = denverToday();
    var todayDate = parseDay(today);
    if (todayDate && end > todayDate) end = todayDate;
    var dates = [];
    var cursor = new Date(start.getTime());
    while (cursor <= end) {
      dates.push(cursor.toISOString().slice(0, 10));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return dates;
  }

  function renderChart(period) {
    destroyChart();
    var dates = chartDates(period);
    var days = safeObj(websiteData().days);
    var visits = [];
    var pageViews = [];
    var hasData = false;
    dates.forEach(function (day) {
      var item = safeObj(days[day]);
      var visitValue = isNum(item.visits) ? item.visits : null;
      var pageViewValue = isNum(item.pageViews) ? item.pageViews : null;
      if (visitValue !== null || pageViewValue !== null) hasData = true;
      visits.push(visitValue);
      pageViews.push(pageViewValue);
    });
    if (!hasData) { setChartEmpty('No data'); return; }
    if (typeof Chart === 'undefined') { setChartEmpty('Chart unavailable'); return; }
    setChartEmpty(null);
    var canvas = $('websiteDailyChart');
    state.chart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels: dates,
        datasets: [
          {
            label: 'Visits', data: visits, borderColor: '#E89B2D', backgroundColor: '#E89B2D',
            pointBackgroundColor: '#E89B2D', pointRadius: dates.length > 60 ? 0 : 2, pointHoverRadius: 3,
            borderWidth: 2, tension: 0, spanGaps: false, fill: false
          },
          {
            label: 'Page views', data: pageViews, borderColor: '#5AA9E6', backgroundColor: '#5AA9E6',
            pointBackgroundColor: '#5AA9E6', pointRadius: dates.length > 60 ? 0 : 2, pointHoverRadius: 3,
            borderWidth: 2, tension: 0, spanGaps: false, fill: false
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            display: true,
            position: 'bottom',
            labels: { color: '#C9D5E3', boxWidth: 12, boxHeight: 12, padding: 12, font: { size: 12 } }
          },
          tooltip: {
            callbacks: {
              title: function (items) { return items.length ? fmtDate(dates[items[0].dataIndex]) : ''; },
              label: function (ctx) {
                var name = ctx.dataset.label || '';
                var value = ctx.parsed && isNum(ctx.parsed.y) ? ctx.parsed.y : null;
                return name + ': ' + (value === null ? 'No data' : fmtNumFull(value));
              }
            }
          }
        },
        scales: {
          x: {
            ticks: {
              color: '#8FA3BF', maxRotation: 0, autoSkip: true, maxTicksLimit: 12, font: { size: 11 },
              callback: function (value) { return dates[value] ? fmtDateShort(dates[value]) : ''; }
            },
            grid: { color: 'rgba(143,163,191,0.18)' }
          },
          y: {
            beginAtZero: true,
            ticks: { color: '#8FA3BF', precision: 0, font: { size: 11 } },
            grid: { color: 'rgba(143,163,191,0.18)' }
          }
        }
      }
    });
  }

  function bindPeriodFilter() {
    document.querySelectorAll('.bucket-btn[data-period]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var period = btn.getAttribute('data-period') || 'all';
        if (PERIODS.indexOf(period) === -1) return;
        state.period = period;
        if (state.data) render();
        else updatePeriodControls(null);
      });
    });
  }

  function bindDetails() {
    var wrap = $('websiteNote');
    var toggle = $('websiteMoreDetails');
    var panel = $('websiteDetails');
    if (!wrap || !toggle || !panel) return;
    function close() {
      panel.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
    }
    toggle.addEventListener('click', function () {
      var open = panel.hidden;
      if (!open) { close(); return; }
      panel.hidden = false;
      toggle.setAttribute('aria-expanded', 'true');
      panel.style.left = '';
      panel.style.right = '';
      var rect = panel.getBoundingClientRect();
      if (rect.right > window.innerWidth - 8) { panel.style.left = 'auto'; panel.style.right = '0'; }
    });
    panel.querySelector('.tile-details-close').addEventListener('click', close);
    document.addEventListener('click', function (event) { if (!wrap.contains(event.target)) close(); });
    document.addEventListener('keydown', function (event) { if (event.key === 'Escape') close(); });
  }

  function render() {
    var period = selectedPeriod();
    updatePeriodControls(period);
    renderSummary(period);
    renderChart(period);
    renderLists(period);
    state.hasRendered = true;
  }
  function showError() { var el = $('dataError'); if (el) el.hidden = false; }
  function load() {
    bindPeriodFilter();
    bindDetails();
    fetch(DATA_URL, { cache: 'no-store' })
      .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
      .then(function (data) { state.data = safeObj(data); render(); })
      .catch(function (err) {
        console.error('Failed to load website stats:', err);
        state.data = {};
        showError();
        render();
      });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load); else load();
})();
