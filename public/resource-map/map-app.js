(() => {
  "use strict";

  const DATA = window.UF_DATA;
  const app = document.getElementById("app");
  const stage = document.getElementById("main");
  const host = document.getElementById("levelHost");
  const fxLayer = document.getElementById("fxLayer");
  const backButton = document.getElementById("backButton");
  const breadcrumbs = document.getElementById("breadcrumbs").querySelector("ol");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const epCode = num => "E" + String(num).padStart(4, "0");
  const episodes = [...DATA.episodes].sort((a, b) => a.num - b.num);
  const newestEpisodes = [...episodes].reverse();
  const groups = DATA.resourceGroups;
  const episodeBySlug = new Map(episodes.map(episode => [episode.slug, episode]));
  const groupById = new Map(groups.map(group => [group.id, group]));
  const rangeSize = Math.max(1, Math.floor(Number(DATA.rangeSize) || 10));
  const ranges = [];
  const rangeById = new Map();
  const rangeByEpisode = new Map();
  const origins = new Map();
  const pillars = Array.isArray(DATA.pillars) ? DATA.pillars : [];
  const pillarById = new Map(pillars.map(pillar => [pillar.id, pillar]));
  const pillarByEpisode = new Map();
  pillars.forEach(pillar => {
    pillar.episodes = (pillar.slugs || []).map(slug => episodeBySlug.get(slug)).filter(Boolean);
    pillar.episodes.forEach(episode => pillarByEpisode.set(episode.slug, pillar));
  });

  for (let start = 0; start < episodes.length; start += rangeSize) {
    const rangeEpisodes = episodes.slice(start, start + rangeSize);
    const range = {
      id: `r${ranges.length + 1}`,
      episodes: rangeEpisodes,
      first: rangeEpisodes[0].num,
      last: rangeEpisodes[rangeEpisodes.length - 1].num
    };
    range.label = epCode(range.first) + '–' + epCode(range.last);
    ranges.push(range);
    rangeById.set(range.id, range);
    rangeEpisodes.forEach(episode => rangeByEpisode.set(episode.slug, range));
  }

  let currentPath = [];
  let currentLevel = null;
  let busy = false;
  let navigationToken = 0;
  let searchResults = [];
  let selectedSearchIndex = -1;
  let searchInput;
  let searchDropdown;
  let episodeList;

  function element(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined && value !== null) node.textContent = decodeEntities(value);
    return node;
  }

  function decodeEntities(value) {
    const textarea = document.createElement("textarea");
    textarea.innerHTML = String(value == null ? "" : value);
    return textarea.value;
  }

  function externalLink(url, className, label) {
    const link = element("a", className, label);
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  }

  function pathKey(path) { return path.join("/"); }
  function wait(milliseconds) { return new Promise(resolve => setTimeout(resolve, milliseconds)); }
  function episodeCount(count) { return `${count} episode${count === 1 ? "" : "s"}`; }
  function episodePath(episode) {
    const range = rangeByEpisode.get(episode.slug);
    return range ? ["episodes", range.id, episode.slug] : ["episodes"];
  }

  function cleanPath(path) {
    if (!Array.isArray(path) || path.length === 0) return [];
    if (path[0] === "episodes") {
      const range = rangeById.get(path[1]);
      if (!range) return ["episodes"];
      if (path.length === 2) return ["episodes", range.id];
      const episode = episodeBySlug.get(path[2]);
      if (episode && rangeByEpisode.get(episode.slug) === range) {
        return ["episodes", range.id, episode.slug];
      }
      return ["episodes", range.id];
    }
    if (path[0] === "resources") {
      if (path.length > 1 && groupById.has(path[1])) return ["resources", path[1]];
      return ["resources"];
    }
    if (path[0] === "pillars") {
      const pillar = pillarById.get(path[1]);
      if (!pillar) return ["pillars"];
      if (path.length === 2) return ["pillars", pillar.id];
      const episode = episodeBySlug.get(path[2]);
      if (episode && pillarByEpisode.get(episode.slug) === pillar) {
        return ["pillars", pillar.id, episode.slug];
      }
      return ["pillars", pillar.id];
    }
    return [];
  }

  function createLevel(className, label) {
    const level = element("section", `level ${className}`);
    level.setAttribute("aria-label", label);
    level._nodeWraps = new Map();
    level._connectorGroups = new Map();
    level._activeKey = null;
    return level;
  }

  // Pillar names are long ("Dams, Levees & Water Systems"). Split them into
  // balanced line spans so the label stays inside the circle instead of
  // running past the amber border on one nowrap line.
  const PILLAR_TITLE_LINES = {
    "power grid": ["Power Grid"],
    "dams, levees & water systems": ["Dams, Levees", "& Water Systems"],
    "wildfires & utility risk": ["Wildfires &", "Utility Risk"],
    "public oversight & institutions": ["Public Oversight", "& Institutions"],
  };

  function balancedTitleLines(text, maxChars) {
    const words = text.split(/\s+/).filter(Boolean);
    if (words.join(" ").length <= maxChars || words.length < 2) return [words.join(" ")];
    let best = null;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(" ");
      const b = words.slice(i).join(" ");
      const overflow = Math.max(0, a.length - maxChars) + Math.max(0, b.length - maxChars);
      const score = overflow * 100 + Math.abs(a.length - b.length);
      if (!best || score < best.score) best = { score, lines: [a, b] };
    }
    return best.lines;
  }

  function setPillarTitleLines(titleEl, title) {
    const text = decodeEntities(title).replace(/\s+/g, " ").trim();
    const lines = PILLAR_TITLE_LINES[text.toLowerCase()] || balancedTitleLines(text, 16);
    titleEl.textContent = "";
    lines.forEach((line, index) => {
      if (index) titleEl.append(document.createTextNode(" "));
      titleEl.append(element("span", "node-title-line", line));
    });
  }

  function createCircle(title, subtitle, className, key, onOpen) {
    const wrap = element("div", "node-wrap");
    wrap.dataset.nodeKey = key;
    const node = element(onOpen ? "button" : "div", `map-node circle-node ${className}`);
    if (onOpen) {
      node.type = "button";
      node.setAttribute("aria-label", `${decodeEntities(title)}${subtitle ? `, ${decodeEntities(subtitle)}` : ""}`);
      node.addEventListener("click", () => onOpen(wrap));
    }
    const titleEl = element("span", "node-title", title);
    if (/\bpillar-(node|center)\b/.test(className)) setPillarTitleLines(titleEl, title);
    node.append(titleEl);
    if (subtitle) node.append(element("span", "node-subtitle", subtitle));
    wrap.append(node);
    wrap._mapNode = node;
    return wrap;
  }

  function wireConnectorHover(level, wrap) {
    const key = wrap.dataset.nodeKey;
    const activate = () => setActiveConnector(level, key, true);
    const deactivate = () => setActiveConnector(level, key, false);
    wrap.addEventListener("mouseenter", activate);
    wrap.addEventListener("mouseleave", deactivate);
    wrap.addEventListener("focusin", activate);
    wrap.addEventListener("focusout", deactivate);
  }

  function setActiveConnector(level, key, active) {
    level._activeKey = active ? key : null;
    for (const [connectorKey, group] of level._connectorGroups || []) {
      const always = group.dataset.always === "true";
      group.classList.toggle("is-active", always || (active && connectorKey === key));
    }
  }

  function svgElement(tag, attributes = {}) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }

  function seededRandom(seedText) {
    let seed = 2166136261;
    for (let index = 0; index < seedText.length; index++) {
      seed ^= seedText.charCodeAt(index);
      seed = Math.imul(seed, 16777619);
    }
    return () => {
      seed += 0x6D2B79F5;
      let value = seed;
      value = Math.imul(value ^ value >>> 15, value | 1);
      value ^= value + Math.imul(value ^ value >>> 7, value | 61);
      return ((value ^ value >>> 14) >>> 0) / 4294967296;
    };
  }

  function crackGeometry(start, end, key) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const distance = Math.max(1, Math.hypot(dx, dy));
    const nx = -dy / distance;
    const ny = dx / distance;
    const random = seededRandom(key);
    const segments = Math.max(5, Math.min(11, Math.round(distance / 48)));
    const points = [{ x: start.x, y: start.y }];
    for (let index = 1; index < segments; index++) {
      const t = index / segments;
      const envelope = Math.sin(Math.PI * t);
      const jitter = (index % 2 ? 1 : -1) * (4 + random() * 7) * envelope;
      points.push({ x: start.x + dx * t + nx * jitter, y: start.y + dy * t + ny * jitter });
    }
    points.push({ x: end.x, y: end.y });
    const anchorIndex = Math.max(2, Math.floor(points.length * .56));
    const anchor = points[anchorIndex];
    const direction = random() > .5 ? 1 : -1;
    const reach = 11 + random() * 9;
    const branch = [
      anchor,
      { x: anchor.x + nx * reach * direction + dx / distance * 5, y: anchor.y + ny * reach * direction + dy / distance * 5 },
      { x: anchor.x + nx * (reach + 7) * direction - dx / distance * 5, y: anchor.y + ny * (reach + 7) * direction - dy / distance * 5 }
    ];
    return { points, branch };
  }

  function pointString(points) {
    return points.map(point => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
  }

  function relativeCenter(node, container) {
    const rect = node.getBoundingClientRect();
    const base = container.getBoundingClientRect();
    return {
      x: rect.left - base.left + rect.width / 2,
      y: rect.top - base.top + rect.height / 2
    };
  }

  function drawCracks(level, svg, container, pairs) {
    const width = container.clientWidth;
    const height = container.clientHeight;
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("width", width);
    svg.setAttribute("height", height);
    svg.replaceChildren();
    level._connectorGroups = new Map();

    for (const pair of pairs) {
      const start = relativeCenter(pair.from, container);
      const end = relativeCenter(pair.to, container);
      const geometry = crackGeometry(start, end, pair.key);
      const group = svgElement("g", {
        class: `crack-group${pair.className ? ` ${pair.className}` : ""}`
      });
      group.dataset.always = pair.always ? "true" : "false";
      group.classList.toggle("is-active", pair.always || level._activeKey === pair.key);
      group.append(svgElement("polyline", { class: "crack-shadow", points: pointString(geometry.points) }));
      group.append(svgElement("polyline", { class: "crack", points: pointString(geometry.points) }));
      group.append(svgElement("polyline", { class: "crack crack-branch", points: pointString(geometry.branch) }));
      svg.append(group);
      level._connectorGroups.set(pair.key, group);
    }
  }

  function resourceSubtitle() {
    const match = String(DATA.resourcesCount).match(/\d+\s+sources?/i);
    return match ? match[0] : DATA.resourcesCount;
  }

  function buildRoot() {
    const level = createLevel("root-level radial-level", DATA.site);
    const canvas = element("div", "radial-canvas");
    const svg = svgElement("svg", { class: "connections", "aria-hidden": "true" });
    canvas.append(svg);
    level.append(canvas);

    const site = createCircle(DATA.site, "Resource Map", "site-node", "site");
    const pulse = element("span", "pulse-ring");
    const pulse2 = element("span", "pulse-ring two");
    const siteLogo = document.createElement("img");
    siteLogo.className = "site-logo";
    siteLogo.src = "/brand/logo-corner-v3.png";
    siteLogo.alt = "";
    site._mapNode.prepend(pulse, pulse2, siteLogo);
    const episodesNode = createCircle("Episodes", episodeCount(episodes.length), "branch-node", "episodes", wrap => forward(["episodes"], wrap));
    const pillarsNode = createCircle("Pillars", pillars.length + " systems", "branch-node", "pillars", wrap => forward(["pillars"], wrap));
    const resourcesNode = createCircle("Resources", resourceSubtitle(), "branch-node", "resources", wrap => forward(["resources"], wrap));
    const hint = element("div", "root-hint", "Click a circle to open it");
    canvas.append(site, episodesNode, pillarsNode, resourcesNode, hint);
    level._nodeWraps.set("site", site);
    level._nodeWraps.set("episodes", episodesNode);
    level._nodeWraps.set("pillars", pillarsNode);
    level._nodeWraps.set("resources", resourcesNode);
    wireConnectorHover(level, episodesNode);
    wireConnectorHover(level, pillarsNode);
    wireConnectorHover(level, resourcesNode);

    level._redraw = () => {
      const width = level.clientWidth;
      const compact = width < 620;
      canvas.style.height = compact ? `${Math.max(level.clientHeight, 560)}px` : "100%";
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const sitePosition = compact ? { x: w / 2, y: 118 } : { x: w / 2, y: h * .28 };
      const episodePosition = compact ? { x: w * .22, y: 340 } : { x: w * .22, y: h * .70 };
      const pillarPosition = compact ? { x: w * .50, y: 500 } : { x: w * .50, y: h * .74 };
      const resourcePosition = compact ? { x: w * .78, y: 340 } : { x: w * .78, y: h * .70 };
      if (compact) canvas.style.height = `${Math.max(level.clientHeight, 680)}px`;
      for (const [node, position] of [[site, sitePosition], [episodesNode, episodePosition], [pillarsNode, pillarPosition], [resourcesNode, resourcePosition]]) {
        node.style.left = `${position.x}px`;
        node.style.top = `${position.y}px`;
      }
      hint.style.left = "50%";
      hint.style.top = `${(compact ? canvas.clientHeight : h) - 28}px`;
      drawCracks(level, svg, canvas, [
        { from: site._mapNode, to: episodesNode._mapNode, key: "episodes" },
        { from: site._mapNode, to: pillarsNode._mapNode, key: "pillars" },
        { from: site._mapNode, to: resourcesNode._mapNode, key: "resources" }
      ]);
    };
    return level;
  }

  function buildEpisodes() {
    const level = createLevel("episodes-level radial-level", "Episodes");
    const dense = ranges.length > 12;
    const canvas = element("div", `radial-canvas range-canvas${dense ? " is-dense" : ""}`);
    const svg = svgElement("svg", { class: "connections", "aria-hidden": "true" });
    canvas.append(svg);
    level.append(canvas);
    const center = createCircle("Episodes", episodeCount(episodes.length), "parent-node", "episodes-center");
    canvas.append(center);

    const nodes = ranges.map((range, index) => {
      const wrap = createCircle(
        range.label,
        episodeCount(range.episodes.length),
        "range-node",
        range.id,
        node => forward(["episodes", range.id], node)
      );
      wrap.style.setProperty("--i", index + 1);
      level._nodeWraps.set(range.id, wrap);
      canvas.append(wrap);
      wireConnectorHover(level, wrap);
      return wrap;
    });

    level._redraw = () => {
      const width = level.clientWidth;
      const compact = width < 780;
      const w = canvas.clientWidth;
      const cx = w / 2;

      if (dense) {
        const size = ranges.length > 48 ? (compact ? 74 : 86) : (compact ? 96 : 112);
        const gap = compact ? 14 : 18;
        const columns = Math.max(1, Math.min(nodes.length, Math.floor((w - 32) / (size + gap))));
        const rows = Math.ceil(nodes.length / columns);
        const firstY = compact ? 225 : 240;
        const stepY = size + gap;
        const contentHeight = firstY + Math.max(0, rows - 1) * stepY + size / 2 + 42;
        canvas.style.height = `${Math.max(level.clientHeight, contentHeight)}px`;
        center.style.left = `${cx}px`;
        center.style.top = `${compact ? 82 : 90}px`;

        nodes.forEach((node, index) => {
          const row = Math.floor(index / columns);
          const rowStart = row * columns;
          const rowCount = Math.min(columns, nodes.length - rowStart);
          const column = index - rowStart;
          const stepX = Math.min(size + gap + 30, (w - 32) / columns);
          const x = cx + (column - (rowCount - 1) / 2) * stepX;
          const y = firstY + row * stepY;
          node.style.left = `${x}px`;
          node.style.top = `${y}px`;
          node.style.setProperty("--range-size", `${size}px`);
        });
      } else {
        const size = compact ? 120 : 140;
        const contentHeight = nodes.length ? 240 + (nodes.length - 1) * 154 + 90 : 360;
        canvas.style.height = compact ? `${Math.max(level.clientHeight, contentHeight)}px` : "100%";
        const h = canvas.clientHeight;
        const cy = compact ? 82 : h * .51;
        center.style.left = `${cx}px`;
        center.style.top = `${cy}px`;
        nodes.forEach((node, index) => {
          let x;
          let y;
          if (compact) {
            x = cx;
            y = 240 + index * 154;
          } else {
            const angle = (-90 + index * 360 / nodes.length) * Math.PI / 180;
            x = cx + Math.cos(angle) * Math.min(430, w * .36);
            y = cy + Math.sin(angle) * Math.min(205, h * .33);
          }
          node.style.left = `${x}px`;
          node.style.top = `${y}px`;
          node.style.setProperty("--range-size", `${size}px`);
        });
      }

      drawCracks(level, svg, canvas, nodes.map(node => ({
        from: center._mapNode,
        to: node._mapNode,
        key: node.dataset.nodeKey
      })));
    };
    return level;
  }

  function buildRange(range) {
    const level = createLevel("episodes-level range-level radial-level", range.label);
    const canvas = element("div", "radial-canvas");
    const svg = svgElement("svg", { class: "connections", "aria-hidden": "true" });
    canvas.append(svg);
    level.append(canvas);
    const center = createCircle(range.label, episodeCount(range.episodes.length), "parent-node", "range-center");
    canvas.append(center);

    const nodes = range.episodes.map((episode, index) => {
      const wrap = element("div", "node-wrap");
      wrap.dataset.nodeKey = episode.slug;
      wrap.style.setProperty("--i", index + 1);
      const button = element("button", "map-node episode-pill");
      button.type = "button";
      button.setAttribute("aria-label", `${epCode(episode.num)} ${decodeEntities(episode.title)}, ${episode.date}`);
      const title = element("span", "pill-title");
      title.append(element("span", "ep-num", epCode(episode.num)), document.createTextNode(` ${decodeEntities(episode.title)}`));
      button.append(title);
      const meta = element("span", "pill-meta", episode.date);
      if (episode.duration) meta.append(element("span", "duration", episode.duration));
      button.append(meta);
      button.addEventListener("click", () => forward(["episodes", range.id, episode.slug], wrap));
      wrap.append(button);
      wrap._mapNode = button;
      level._nodeWraps.set(episode.slug, wrap);
      canvas.append(wrap);
      wireConnectorHover(level, wrap);
      return wrap;
    });

    level._redraw = () => {
      const width = level.clientWidth;
      const compact = width < 780;
      canvas.style.height = compact ? `${Math.max(level.clientHeight, 190 + nodes.length * 92)}px` : "100%";
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const cx = w / 2;
      const cy = compact ? 79 : h * .51;
      center.style.left = `${cx}px`;
      center.style.top = `${cy}px`;
      const total = nodes.length;
      const rx = Math.min(455, w * .375);
      const ry = Math.min(205, h * .335);
      const spread = total >= 6 && total <= 12 ? 8 : 0;
      nodes.forEach((node, index) => {
        let x;
        let y;
        if (compact) {
          x = cx;
          y = 190 + index * 92;
        } else {
          // Push the two nodes beside the top node a little outward so long titles do not overlap it.
          let deg = -90 + index * 360 / total;
          if (spread && index === 1) deg += spread;
          if (spread && index === total - 1) deg -= spread;
          const angle = deg * Math.PI / 180;
          x = cx + Math.cos(angle) * rx * (spread && (index === 1 || index === total - 1) ? 1.08 : 1);
          y = cy + Math.sin(angle) * ry;
        }
        node.style.left = `${x}px`;
        node.style.top = `${y}px`;
      });
      if (!compact) separatePills(nodes, center, canvas);
      drawCracks(level, svg, canvas, nodes.map(node => ({
        from: center._mapNode,
        to: node._mapNode,
        key: node.dataset.nodeKey
      })));
    };
    return level;
  }

  // Nudge overlapping episode pills apart (long titles), keeping them inside the canvas and clear of the center circle.
  function separatePills(nodes, center, canvas) {
    const gap = 10;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    const items = nodes.map(node => ({
      node,
      x: parseFloat(node.style.left),
      y: parseFloat(node.style.top),
      hw: node.offsetWidth / 2,
      hh: node.offsetHeight / 2
    }));
    const c = { x: parseFloat(center.style.left), y: parseFloat(center.style.top), hw: center.offsetWidth / 2 + 14, hh: center.offsetHeight / 2 + 14 };
    for (let iter = 0; iter < 80; iter++) {
      let moved = false;
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const A = items[i], Bp = items[j];
          const ox = A.hw + Bp.hw + gap - Math.abs(A.x - Bp.x);
          const oy = A.hh + Bp.hh + gap - Math.abs(A.y - Bp.y);
          if (ox <= 0 || oy <= 0) continue;
          moved = true;
          if (oy <= ox) {
            const dir = A.y <= Bp.y ? -1 : 1;
            A.y += dir * oy / 2; Bp.y -= dir * oy / 2;
          } else {
            const dir = A.x <= Bp.x ? -1 : 1;
            A.x += dir * ox / 2; Bp.x -= dir * ox / 2;
          }
        }
        const A = items[i];
        const ox = A.hw + c.hw - Math.abs(A.x - c.x);
        const oy = A.hh + c.hh - Math.abs(A.y - c.y);
        if (ox > 0 && oy > 0) {
          moved = true;
          if (oy <= ox) A.y += (A.y <= c.y ? -1 : 1) * oy;
          else A.x += (A.x <= c.x ? -1 : 1) * ox;
        }
        A.x = Math.min(Math.max(A.x, A.hw + 8), W - A.hw - 8);
        A.y = Math.min(Math.max(A.y, A.hh + 8), H - A.hh - 8);
      }
      if (!moved) break;
    }
    items.forEach(A => { A.node.style.left = A.x + "px"; A.node.style.top = A.y + "px"; });
  }

  function buildEpisode(episode) {
    const level = createLevel("episode-level", `${epCode(episode.num)} ${episode.title}`);
    const svg = svgElement("svg", { class: "connections", "aria-hidden": "true" });
    const layout = element("div", "episode-detail");
    level.append(svg, layout);

    const chapterPanel = element("section", "branch-panel chapters-panel");
    chapterPanel.style.setProperty("--i", 1);
    const chapterHeader = element("header", "panel-header");
    chapterHeader.append(element("h2", "", "Chapters"), element("span", "count-badge", episode.chapters.length));
    const chapterList = element("div", "panel-list");
    episode.chapters.forEach(chapter => {
      const row = element("div", "chapter-row");
      row.append(element("span", "chapter-time", chapter.label), element("span", "chapter-title", chapter.title));
      chapterList.append(row);
    });
    chapterPanel.append(chapterHeader, chapterList);

    const core = element("div", "episode-core");
    core.style.setProperty("--i", 0);
    const titleNode = element("div", "node-wrap episode-title-node");
    titleNode.dataset.nodeKey = episode.slug;
    level._nodeWraps.set(episode.slug, titleNode);
    const heading = element("h1");
    heading.append(
      element("span", "ep-num", epCode(episode.num)),
      document.createTextNode(" "),
      element("span", "episode-name", episode.title)
    );
    titleNode.append(heading);
    const date = element("div", "episode-date", episode.date);
    if (episode.duration) date.append(document.createTextNode(" · "), element("span", "", episode.duration));
    titleNode.append(date);
    const watch = element("a", "watch-episode", "Watch / episode page ↗");
    watch.href = episode.url;
    core.append(titleNode, watch);

    const shortNodes = (episode.shorts || []).map(short => {
      const link = externalLink(short.url, "short-node short-chip");
      link.dataset.shortId = short.id;
      link.title = decodeEntities(short.title);
      link.setAttribute("aria-label", `Short: ${decodeEntities(short.title)} (opens in a new tab)`);
      link.append(element("span", "short-title", short.title), element("span", "short-label short-code", short.code || "Short"));
      if (short.code) link.setAttribute("aria-label", `${short.code}: ${decodeEntities(short.title)} (opens in a new tab)`);
      return link;
    });
    let shortBranches = null;
    if (shortNodes.length) {
      shortBranches = element("div", "short-branches");
      shortBranches.setAttribute("aria-label", "Shorts");
      shortBranches.append(...shortNodes);
      core.append(shortBranches);
    }

    const sourcePanel = element("section", "branch-panel sources-panel");
    sourcePanel.style.setProperty("--i", 2);
    const sourceHeader = element("header", "panel-header");
    sourceHeader.append(element("h2", "", "Sources"), element("span", "count-badge", episode.sources.length));
    const sourceList = element("div", "panel-list");
    if (episode.sources.length === 0) {
      sourceList.append(element("p", "empty-sources", "Sources are listed in the video description"));
    } else {
      episode.sources.forEach(source => {
        const link = externalLink(source.url, "source-link");
        link.append(element("span", "source-label", source.label), element("span", "source-host", source.host));
        sourceList.append(link);
      });
    }
    sourcePanel.append(sourceHeader, sourceList);
    layout.append(chapterPanel, core, sourcePanel);

    level._redraw = () => {
      if (level.clientWidth <= 820) return;
      const pairs = [
        { from: titleNode, to: chapterPanel, key: "chapters", always: true },
        { from: titleNode, to: sourcePanel, key: "sources", always: true }
      ];
      shortNodes.forEach((shortNode, index) => {
        pairs.push({
          from: titleNode,
          to: shortNode,
          key: `short-${episode.shorts[index].id}`,
          always: true,
          className: "short-crack-group"
        });
      });
      drawCracks(level, svg, level, pairs);
    };
    return level;
  }

  function buildResources() {
    const level = createLevel("resources-level radial-level", "Resources");
    const canvas = element("div", "radial-canvas");
    const svg = svgElement("svg", { class: "connections", "aria-hidden": "true" });
    canvas.append(svg);
    const stat = element("div", "level-stat");
    stat.append(element("strong", "", "Resource index"), element("span", "", DATA.resourcesCount));
    level.append(stat);
    const center = createCircle("Resources", resourceSubtitle(), "parent-node", "resources-center");
    canvas.append(center);
    level.append(canvas);
    const nodes = groups.map((group, index) => {
      const wrap = createCircle(group.title, `${group.items.length} sources`, "group-node", group.id, node => forward(["resources", group.id], node));
      wrap.style.setProperty("--i", index + 1);
      level._nodeWraps.set(group.id, wrap);
      canvas.append(wrap);
      wireConnectorHover(level, wrap);
      return wrap;
    });

    level._redraw = () => {
      const width = level.clientWidth;
      const compact = width < 820;
      const oneColumn = width < 540;
      let contentHeight = level.clientHeight;
      if (compact) contentHeight = oneColumn ? 310 + nodes.length * 176 : 250 + Math.ceil(nodes.length / 2) * 190;
      canvas.style.height = compact ? `${Math.max(level.clientHeight, contentHeight)}px` : "100%";
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const cx = w / 2;
      const cy = compact ? (oneColumn ? 150 : 95) : h * .51;
      center.style.left = `${cx}px`;
      center.style.top = `${cy}px`;
      nodes.forEach((node, index) => {
        let x;
        let y;
        if (compact && oneColumn) {
          x = cx;
          y = 310 + index * 176;
        } else if (compact) {
          x = w * (index % 2 ? .73 : .27);
          y = 265 + Math.floor(index / 2) * 190;
        } else {
          const angle = (-90 + index * 360 / nodes.length) * Math.PI / 180;
          x = cx + Math.cos(angle) * Math.min(440, w * .365);
          y = cy + Math.sin(angle) * Math.min(205, h * .33);
        }
        node.style.left = `${x}px`;
        node.style.top = `${y}px`;
      });
      drawCracks(level, svg, canvas, nodes.map(node => ({ from: center._mapNode, to: node._mapNode, key: node.dataset.nodeKey })));
    };
    return level;
  }

  function buildGroup(group) {
    const level = createLevel("group-level", group.title);
    const layout = element("div", "group-layout");
    const heading = element("header", "group-heading");
    const headingText = element("div");
    headingText.append(element("h2", "", group.title), element("p", "", group.blurb));
    heading.append(headingText, element("span", "count-badge", `${group.items.length} sources`));
    const scroll = element("div", "resource-scroll");
    const grid = element("div", "resource-grid");

    group.items.forEach((item, index) => {
      const card = element("article", "source-card");
      card.style.setProperty("--i", index);
      const title = externalLink(item.url, "card-name", item.name);
      const header = element("h3");
      header.style.margin = "0";
      header.append(title);
      card.append(header, element("div", "card-host", item.host));
      if (item.about) card.append(element("p", "card-about", item.about));

      if (item.docs && item.docs.length) {
        const docs = element("section", "card-section");
        docs.append(element("span", "card-label", "Documents"));
        const list = element("ul", "doc-list");
        item.docs.slice(0, 3).forEach(doc => {
          const row = element("li");
          row.append(externalLink(doc.url, "", `${doc.label} ↗`));
          list.append(row);
        });
        docs.append(list);
        card.append(docs);
      }

      if (item.eps && item.eps.length) {
        const used = element("section", "card-section");
        used.append(element("span", "card-label", "Used in"));
        const list = element("ul", "used-list");
        item.eps.forEach(slug => {
          const episode = episodeBySlug.get(slug);
          if (episode) list.append(element("li", "", episode.title));
        });
        used.append(list);
        card.append(used);
      }
      grid.append(card);
    });
    scroll.append(grid);
    layout.append(heading, scroll);
    level.append(layout);
    level._redraw = () => {};
    return level;
  }

  function buildPillars() {
    const level = createLevel("pillars-level radial-level", "Pillars");
    const canvas = element("div", "radial-canvas");
    const svg = svgElement("svg", { class: "connections", "aria-hidden": "true" });
    canvas.append(svg);
    level.append(canvas);
    const center = createCircle("Pillars", pillars.length + " systems", "parent-node", "pillars-center");
    canvas.append(center);

    const nodes = pillars.map((pillar, index) => {
      const wrap = createCircle(
        pillar.title,
        episodeCount(pillar.episodes.length),
        "pillar-node",
        pillar.id,
        node => forward(["pillars", pillar.id], node)
      );
      wrap.style.setProperty("--i", index + 1);
      level._nodeWraps.set(pillar.id, wrap);
      canvas.append(wrap);
      wireConnectorHover(level, wrap);
      return wrap;
    });

    level._redraw = () => {
      const width = level.clientWidth;
      const compact = width < 780;
      const w = canvas.clientWidth;
      const cx = w / 2;
      const contentHeight = 250 + Math.ceil(nodes.length / 2) * 200 + 40;
      canvas.style.height = compact ? `${Math.max(level.clientHeight, contentHeight)}px` : "100%";
      const h = canvas.clientHeight;
      const cy = compact ? 88 : h * .50;
      center.style.left = `${cx}px`;
      center.style.top = `${cy}px`;
      nodes.forEach((node, index) => {
        let x;
        let y;
        if (compact) {
          x = w * (index % 2 ? .73 : .27);
          y = 250 + Math.floor(index / 2) * 200;
        } else {
          const angle = (-90 + index * 360 / nodes.length) * Math.PI / 180;
          x = cx + Math.cos(angle) * Math.min(430, w * .36);
          y = cy + Math.sin(angle) * Math.min(210, h * .34);
        }
        node.style.left = `${x}px`;
        node.style.top = `${y}px`;
      });
      drawCracks(level, svg, canvas, nodes.map(node => ({
        from: center._mapNode,
        to: node._mapNode,
        key: node.dataset.nodeKey
      })));
    };
    return level;
  }

  function buildPillarEpisodes(pillar) {
    const level = createLevel("episodes-level range-level radial-level", pillar.title);
    const canvas = element("div", "radial-canvas");
    const svg = svgElement("svg", { class: "connections", "aria-hidden": "true" });
    canvas.append(svg);
    level.append(canvas);
    const center = createCircle(pillar.title, episodeCount(pillar.episodes.length), "parent-node pillar-center", "pillar-center");
    canvas.append(center);

    const nodes = pillar.episodes.map((episode, index) => {
      const wrap = element("div", "node-wrap");
      wrap.dataset.nodeKey = episode.slug;
      wrap.style.setProperty("--i", index + 1);
      const button = element("button", "map-node episode-pill");
      button.type = "button";
      button.setAttribute("aria-label", `${epCode(episode.num)} ${decodeEntities(episode.title)}, ${episode.date}`);
      const title = element("span", "pill-title");
      title.append(element("span", "ep-num", epCode(episode.num)), document.createTextNode(` ${decodeEntities(episode.title)}`));
      button.append(title);
      const meta = element("span", "pill-meta", episode.date);
      if (episode.duration) meta.append(element("span", "duration", episode.duration));
      button.append(meta);
      button.addEventListener("click", () => forward(["pillars", pillar.id, episode.slug], wrap));
      wrap.append(button);
      wrap._mapNode = button;
      level._nodeWraps.set(episode.slug, wrap);
      canvas.append(wrap);
      wireConnectorHover(level, wrap);
      return wrap;
    });

    level._redraw = () => {
      const width = level.clientWidth;
      const compact = width < 780;
      canvas.style.height = compact ? `${Math.max(level.clientHeight, 190 + nodes.length * 92)}px` : "100%";
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const cx = w / 2;
      const cy = compact ? 79 : h * .51;
      center.style.left = `${cx}px`;
      center.style.top = `${cy}px`;
      const total = Math.max(nodes.length, 1);
      const rx = Math.min(455, w * .375);
      const ry = Math.min(205, h * .335);
      nodes.forEach((node, index) => {
        let x;
        let y;
        if (compact) {
          x = cx;
          y = 190 + index * 92;
        } else {
          const angle = (-90 + index * 360 / total) * Math.PI / 180;
          x = cx + Math.cos(angle) * rx;
          y = cy + Math.sin(angle) * ry;
        }
        node.style.left = `${x}px`;
        node.style.top = `${y}px`;
      });
      if (!compact) separatePills(nodes, center, canvas);
      drawCracks(level, svg, canvas, nodes.map(node => ({
        from: center._mapNode,
        to: node._mapNode,
        key: node.dataset.nodeKey
      })));
    };
    return level;
  }

  function breadcrumbItems(path) {
    const items = [{ label: "Site", path: [] }];
    if (path[0] === "episodes") {
      items.push({ label: "Episodes", path: ["episodes"] });
      const range = rangeById.get(path[1]);
      if (range) {
        items.push({ label: range.label, path: ["episodes", range.id] });
        const episode = episodeBySlug.get(path[2]);
        if (episode) items.push({ label: `${epCode(episode.num)} ${episode.title}`, path: ["episodes", range.id, episode.slug] });
      }
    } else if (path[0] === "resources") {
      items.push({ label: "Resources", path: ["resources"] });
      if (path[1]) items.push({ label: groupById.get(path[1]).title, path: ["resources", path[1]] });
    } else if (path[0] === "pillars") {
      items.push({ label: "Pillars", path: ["pillars"] });
      const pillar = pillarById.get(path[1]);
      if (pillar) {
        items.push({ label: pillar.title, path: ["pillars", pillar.id] });
        const episode = episodeBySlug.get(path[2]);
        if (episode) items.push({ label: `${epCode(episode.num)} ${episode.title}`, path: ["pillars", pillar.id, episode.slug] });
      }
    }
    return items;
  }

  function updateChrome(path) {
    // On the top-level view there is nowhere to go back to, so hide the button instead of showing it greyed out.
    backButton.hidden = path.length === 0;
    backButton.disabled = path.length === 0;
    app.dataset.level = path[0] || "site";
    breadcrumbs.replaceChildren();
    const items = breadcrumbItems(path);
    items.forEach((item, index) => {
      const listItem = element("li");
      const current = index === items.length - 1;
      const crumb = element(current ? "span" : "button", "crumb", item.label);
      if (current) {
        crumb.setAttribute("aria-current", "page");
      } else {
        crumb.type = "button";
        crumb.addEventListener("click", () => backward(item.path));
      }
      listItem.append(crumb);
      if (!current) listItem.append(element("span", "crumb-separator", ">"));
      breadcrumbs.append(listItem);
    });
    episodeList.querySelectorAll(".episode-list-row").forEach(row => {
      const current = row.dataset.slug === path[2];
      row.classList.toggle("is-current", current);
      if (current) row.setAttribute("aria-current", "page");
      else row.removeAttribute("aria-current");
    });
  }

  function render(path, options = {}) {
    currentPath = path;
    clearEpisodeHighlight();
    let level;
    if ((path[0] === "episodes" || path[0] === "pillars") && path[2]) level = buildEpisode(episodeBySlug.get(path[2]));
    else if (path[0] === "episodes" && path[1]) level = buildRange(rangeById.get(path[1]));
    else if (path[0] === "episodes") level = buildEpisodes();
    else if (path[0] === "pillars" && path[1]) level = buildPillarEpisodes(pillarById.get(path[1]));
    else if (path[0] === "pillars") level = buildPillars();
    else if (path[0] === "resources" && path[1]) level = buildGroup(groupById.get(path[1]));
    else if (path[0] === "resources") level = buildResources();
    else level = buildRoot();

    if (options.enter) level.classList.add("level-enter");
    host.replaceChildren(level);
    currentLevel = level;
    updateChrome(path);
    level._redraw();
    requestAnimationFrame(() => { if (currentLevel === level) level._redraw(); });

    if (options.returnKey && level._nodeWraps.has(options.returnKey)) {
      level._nodeWraps.get(options.returnKey).classList.add("returning");
    }
    if (options.enter) {
      setTimeout(() => {
        level.classList.remove("level-enter");
        level.querySelectorAll(".returning").forEach(node => node.classList.remove("returning"));
      }, 1220);
    }
  }

  function burstAt(wrap) {
    const node = wrap._mapNode || wrap;
    const rect = node.getBoundingClientRect();
    const base = stage.getBoundingClientRect();
    const burst = element("div", "burst");
    burst.style.left = `${rect.left - base.left + rect.width / 2}px`;
    burst.style.top = `${rect.top - base.top + rect.height / 2}px`;
    burst.append(element("span", "burst-flash"), element("span", "shockwave"));
    for (let index = 0; index < 26; index++) {
      const shard = element("i", "shard");
      const angle = (Math.PI * 2 * index / 26) + (Math.random() - .5) * .24;
      const distance = 95 + Math.random() * 175;
      const size = 6 + Math.random() * 9;
      shard.style.width = `${size}px`;
      shard.style.height = `${size * (1.2 + Math.random())}px`;
      shard.style.background = index % 3 === 0 ? "#F2F4F7" : (index % 2 ? "#E89B2D" : "#F5A623");
      shard.style.setProperty("--dx", `${Math.cos(angle) * distance}px`);
      shard.style.setProperty("--dy", `${Math.sin(angle) * distance}px`);
      shard.style.setProperty("--rot", `${Math.round((Math.random() - .5) * 700)}deg`);
      shard.style.animationDelay = `${Math.random() * 60}ms`;
      burst.append(shard);
    }
    fxLayer.append(burst);
    setTimeout(() => burst.remove(), 2100);
  }

  async function forward(nextPath, wrap) {
    if (busy) return;
    nextPath = cleanPath(nextPath);
    if (reduceMotion) {
      jump(nextPath);
      return;
    }
    busy = true;
    const token = ++navigationToken;
    const oldLevel = currentLevel;
    const rect = wrap.getBoundingClientRect();
    const base = stage.getBoundingClientRect();
    origins.set(pathKey(nextPath), {
      x: rect.left - base.left + rect.width / 2,
      y: rect.top - base.top + rect.height / 2
    });
    oldLevel.classList.add("has-selection");
    wrap.classList.add("selected");
    setActiveConnector(oldLevel, wrap.dataset.nodeKey, true);

    await wait(810);
    if (token !== navigationToken) return;
    burstAt(wrap);
    oldLevel.classList.add("burst-leave");
    await wait(200);
    if (token !== navigationToken) return;
    render(nextPath, { enter: true });
    await wait(880);
    if (token !== navigationToken) return;
    busy = false;
  }

  async function backward(targetPath) {
    if (busy || currentPath.length === 0) return;
    targetPath = cleanPath(targetPath);
    if (targetPath.length >= currentPath.length) return;
    if (reduceMotion) {
      jump(targetPath);
      return;
    }
    busy = true;
    const token = ++navigationToken;
    const oldLevel = currentLevel;
    const returnKey = currentPath[currentPath.length - 1];
    const origin = origins.get(pathKey(currentPath)) || { x: stage.clientWidth / 2, y: stage.clientHeight / 2 };
    oldLevel.style.transformOrigin = `${origin.x}px ${origin.y}px`;
    oldLevel.classList.add("reverse-out");
    await wait(555);
    if (token !== navigationToken) return;
    render(targetPath, { enter: true, returnKey });
    await wait(675);
    if (token !== navigationToken) return;
    busy = false;
  }

  function jump(path) {
    ++navigationToken;
    busy = false;
    fxLayer.replaceChildren();
    closeSearchResults();
    render(cleanPath(path));
    return currentPath.slice();
  }

  function searchableText(episode) {
    return [
      episode.title,
      episode.summary,
      ...episode.chapters.map(chapter => chapter.title),
      ...episode.sources.map(source => source.label)
    ].map(decodeEntities).join(" ").toLowerCase();
  }

  const searchIndex = new Map(episodes.map(episode => [episode.slug, searchableText(episode)]));

  function matchingPillars(text) {
    const query = decodeEntities(text).trim().toLowerCase();
    if (!query) return [];
    if (query === "pillar" || query === "pillars" || query === "system" || query === "systems") return pillars.slice();
    const words = query.split(/\s+/);
    return pillars.filter(pillar => {
      const hay = `${pillar.title} ${pillar.summary || ""}`.toLowerCase();
      return words.every(word => hay.includes(word));
    });
  }

  function matchingEpisodes(text) {
    const query = decodeEntities(text).trim().toLowerCase();
    if (!query) return [];
    const numberMatch = query.match(/^e?(\d+)$/i);
    if (numberMatch) {
      const number = Number(numberMatch[1]);
      return newestEpisodes.filter(episode => Number(episode.num) === number);
    }
    const words = query.split(/\s+/);
    const matched = new Set();
    newestEpisodes.forEach(episode => {
      if (words.every(word => searchIndex.get(episode.slug).includes(word))) matched.add(episode.slug);
    });
    matchingPillars(query).forEach(pillar => {
      pillar.episodes.forEach(episode => matched.add(episode.slug));
    });
    return newestEpisodes.filter(episode => matched.has(episode.slug));
  }

  function selectSearchResult(index) {
    const options = searchDropdown.querySelectorAll(".map-search-result");
    if (!options.length) {
      selectedSearchIndex = -1;
      searchInput.removeAttribute("aria-activedescendant");
      return;
    }
    selectedSearchIndex = (index + options.length) % options.length;
    options.forEach((option, optionIndex) => {
      const selected = optionIndex === selectedSearchIndex;
      option.classList.toggle("is-active", selected);
      option.setAttribute("aria-selected", selected ? "true" : "false");
    });
    const selected = options[selectedSearchIndex];
    searchInput.setAttribute("aria-activedescendant", selected.id);
    if (selected.scrollIntoView) selected.scrollIntoView({ block: "nearest" });
  }

  function closeSearchResults() {
    if (!searchDropdown) return;
    searchDropdown.hidden = true;
    searchInput.setAttribute("aria-expanded", "false");
    selectedSearchIndex = -1;
    searchInput.removeAttribute("aria-activedescendant");
  }

  function clearSearch() {
    searchInput.value = "";
    searchResults = [];
    searchDropdown.replaceChildren();
    closeSearchResults();
  }

  function openSearchResult(result) {
    const path = result && result.kind === "pillar"
      ? ["pillars", result.pillar.id]
      : episodePath(result && result.episode ? result.episode : result);
    clearSearch();
    jump(path);
  }

  function updateSearch() {
    const query = searchInput.value;
    const pillarHits = matchingPillars(query).map(pillar => ({ kind: "pillar", pillar }));
    const episodeHits = matchingEpisodes(query).map(episode => ({ kind: "episode", episode }));
    searchResults = pillarHits.concat(episodeHits).slice(0, 8);
    searchDropdown.replaceChildren();
    selectedSearchIndex = -1;
    searchInput.removeAttribute("aria-activedescendant");

    searchResults.forEach((entry, index) => {
      if (entry.kind === "pillar") {
        const button = element("button", "map-search-result");
        button.type = "button";
        button.id = `mapSearchResult-${index}`;
        button.setAttribute("role", "option");
        button.setAttribute("aria-selected", "false");
        button.append(
          element("span", "ep-num search-result-num", "System"),
          element("span", "search-result-title", entry.pillar.title),
          element("span", "search-result-range", episodeCount(entry.pillar.episodes.length))
        );
        button.addEventListener("mousedown", event => event.preventDefault());
        button.addEventListener("mouseenter", () => selectSearchResult(index));
        button.addEventListener("click", () => openSearchResult(entry));
        searchDropdown.append(button);
        return;
      }
      const episode = entry.episode;
      const result = element("button", "map-search-result");
      result.type = "button";
      result.id = `mapSearchResult-${index}`;
      result.dataset.slug = episode.slug;
      result.setAttribute("role", "option");
      result.setAttribute("aria-selected", "false");
      const range = rangeByEpisode.get(episode.slug);
      result.append(
        element("span", "ep-num search-result-num", epCode(episode.num)),
        document.createTextNode(" "),
        element("span", "search-result-title", episode.title),
        document.createTextNode(" "),
        element("span", "search-result-range", range.label)
      );
      result.addEventListener("mousedown", event => event.preventDefault());
      result.addEventListener("mouseenter", () => selectSearchResult(index));
      result.addEventListener("click", () => openSearchResult(entry));
      searchDropdown.append(result);
    });

    const noResults = Boolean(query.trim()) && searchResults.length === 0;
    if (noResults) {
      const empty = element("p", "map-search-empty", "No results found for \u201c" + query.trim() + "\u201d. Try an episode number, title, place or topic.");
      empty.setAttribute("role", "status");
      searchDropdown.append(empty);
    }
    const show = Boolean(query.trim() && (searchResults.length || noResults));
    searchDropdown.hidden = !show;
    searchInput.setAttribute("aria-expanded", show ? "true" : "false");
    return searchResults.length;
  }

  function setupSearch() {
    const wrapper = element("div", "map-search");
    searchInput = element("input");
    searchInput.type = "search";
    searchInput.id = "mapSearch";
    searchInput.placeholder = "Search episodes or pillars";
    searchInput.autocomplete = "off";
    searchInput.setAttribute("aria-label", "Search episodes or pillars");
    searchInput.setAttribute("aria-autocomplete", "list");
    searchInput.setAttribute("aria-controls", "mapSearchResults");
    searchInput.setAttribute("aria-expanded", "false");
    searchDropdown = element("div", "map-search-results");
    searchDropdown.id = "mapSearchResults";
    searchDropdown.setAttribute("role", "listbox");
    searchDropdown.setAttribute("aria-label", "Episode search results");
    searchDropdown.hidden = true;
    wrapper.append(searchInput, searchDropdown);
    document.querySelector(".subheader").insertBefore(wrapper, backButton);

    searchInput.addEventListener("input", updateSearch);
    searchInput.addEventListener("search", updateSearch);
    searchInput.addEventListener("focus", () => {
      if (searchInput.value.trim()) updateSearch();
    });
    searchInput.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        clearSearch();
      } else if (event.key === "ArrowDown" && searchResults.length) {
        event.preventDefault();
        selectSearchResult(selectedSearchIndex + 1);
      } else if (event.key === "ArrowUp" && searchResults.length) {
        event.preventDefault();
        selectSearchResult(selectedSearchIndex < 0 ? searchResults.length - 1 : selectedSearchIndex - 1);
      } else if (event.key === "Enter" && searchResults.length) {
        event.preventDefault();
        openSearchResult(searchResults[selectedSearchIndex < 0 ? 0 : selectedSearchIndex]);
      }
    });
    document.addEventListener("mousedown", event => {
      if (!wrapper.contains(event.target)) closeSearchResults();
    });
  }

  function clearEpisodeHighlight() {
    stage.querySelectorAll(".node-wrap.is-highlight").forEach(node => node.classList.remove("is-highlight"));
  }

  function highlightEpisode(episode) {
    clearEpisodeHighlight();
    if (!currentLevel) return;
    let wrap = currentLevel._nodeWraps.get(episode.slug);
    if (!wrap && currentPath[0] === "episodes" && currentPath.length === 1) {
      const range = rangeByEpisode.get(episode.slug);
      if (range) wrap = currentLevel._nodeWraps.get(range.id);
    }
    if (!wrap && currentPath[0] === "pillars" && currentPath.length === 1) {
      const pillar = pillarByEpisode.get(episode.slug);
      if (pillar) wrap = currentLevel._nodeWraps.get(pillar.id);
    }
    if (wrap) wrap.classList.add("is-highlight");
  }

  function setupEpisodeList() {
    episodeList = element("aside", "episode-side-list");
    episodeList.id = "episodeList";
    episodeList.setAttribute("aria-label", "All episodes");
    const header = element("header", "episode-list-header");
    const heading = element("div", "episode-list-heading");
    heading.append(element("strong", "", "Episodes"), element("span", "", `${episodes.length} total · newest first`));
    const toggle = element("button", "episode-list-toggle", "−");
    toggle.type = "button";
    toggle.id = "episodeListToggle";
    toggle.setAttribute("aria-expanded", "true");
    toggle.setAttribute("aria-controls", "episodeListRows");
    toggle.setAttribute("aria-label", "Collapse episode list");
    toggle.title = "Collapse episode list";
    header.append(heading, toggle);

    const rows = element("div", "episode-list-rows");
    rows.id = "episodeListRows";
    newestEpisodes.forEach(episode => {
      const row = element("button", "episode-list-row");
      row.type = "button";
      row.dataset.slug = episode.slug;
      row.append(element("span", "ep-num", epCode(episode.num)), document.createTextNode(" "), element("span", "episode-list-title", episode.title));
      row.addEventListener("mouseenter", () => highlightEpisode(episode));
      row.addEventListener("mouseleave", clearEpisodeHighlight);
      row.addEventListener("focus", () => highlightEpisode(episode));
      row.addEventListener("blur", clearEpisodeHighlight);
      row.addEventListener("click", () => jump(episodePath(episode)));
      rows.append(row);
    });
    episodeList.append(header, rows);
    stage.append(episodeList);
    if (window.matchMedia("(max-width: 820px)").matches) {
      episodeList.classList.add("is-collapsed");
      toggle.textContent = "+";
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-label", "Expand episode list");
      toggle.title = "Expand episode list";
    } else {
      stage.classList.add("has-side-list");
    }

    toggle.addEventListener("click", () => {
      const collapsed = episodeList.classList.toggle("is-collapsed");
      stage.classList.toggle("has-side-list", !collapsed);
      if (currentLevel) requestAnimationFrame(() => currentLevel._redraw());
      toggle.textContent = collapsed ? "+" : "−";
      toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
      const label = collapsed ? "Expand episode list" : "Collapse episode list";
      toggle.setAttribute("aria-label", label);
      toggle.title = label;
      clearEpisodeHighlight();
    });
  }

  function injectStyles() {
    const style = element("style");
    style.id = "map-app-extra";
    style.textContent = `
      .ep-num { color: var(--amber); font-family: var(--condensed); font-weight: 800; letter-spacing: .045em; }
      .range-node { width: var(--range-size, 140px); height: var(--range-size, 140px); padding: 14px; }
      .range-node::after { content: ""; position: absolute; inset: 8px; border: 1px solid rgba(143,163,191,.09); border-radius: inherit; pointer-events: none; }
      .range-node .node-title { color: var(--amber-hover); font-size: 19px; white-space: nowrap; }
      .range-node .node-subtitle { margin-top: 7px; font-size: 10px; }
      .range-canvas.is-dense .range-node { padding: 8px; }
      .range-canvas.is-dense .range-node .node-title { font-size: 13px; letter-spacing: 0; }
      .range-canvas.is-dense .range-node .node-subtitle { font-size: 9px; letter-spacing: .04em; }
      .range-canvas.is-dense .crack { opacity: .25; }
      .range-canvas.is-dense .crack-group.is-active .crack { opacity: 1; }
      .range-level .parent-node .node-title { color: var(--amber-hover); font-size: 20px; white-space: nowrap; }
      .episode-pill .pill-title .ep-num { margin-right: 4px; }
      .episode-title-node.node-wrap { position: relative; z-index: 2; transform: none; }
      .level-enter .episode-title-node.node-wrap { animation: none; }
      .episode-title-node h1 .ep-num { display: block; margin-bottom: 6px; color: var(--amber); font-size: 16px; line-height: 1; }
      .episode-title-node h1 .episode-name { display: block; }

      .short-branches { width: 100%; max-height: 156px; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 10px; overflow-y: auto; padding: 4px; scrollbar-width: thin; scrollbar-color: rgba(232,155,45,.35) transparent; }
      .short-chip { position: relative; flex: 0 0 132px; width: 132px; min-height: 46px; display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 3px; padding: 7px 11px; border: 1px solid rgba(232,155,45,.42); border-radius: 14px; background: radial-gradient(circle at 30% 20%, #1B3456, var(--panel) 80%); color: var(--text); text-align: left; text-decoration: none; transition: border-color .2s, box-shadow .2s, transform .2s; }
      .short-chip:hover { border-color: var(--amber-hover); box-shadow: 0 0 16px rgba(232,155,45,.3); transform: translateY(-2px); }
      .short-label { color: var(--amber); font-family: var(--condensed); font-size: 9.5px; font-weight: 800; letter-spacing: .12em; line-height: 1; text-transform: uppercase; }
      .short-title { display: -webkit-box; max-width: 100%; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; font-family: var(--condensed); font-size: 11.5px; font-weight: 700; line-height: 1.08; }
      .short-crack-group.is-active .crack { stroke-width: .8; opacity: .65; }
      .short-crack-group .crack-shadow { stroke-width: 3; }
      .short-crack-group .crack-branch { stroke-width: .65; }

      .map-search { position: relative; z-index: 90; flex: 0 1 350px; width: min(350px, 32vw); }
      #mapSearch { appearance: none; width: 100%; height: 32px; border: 1px solid rgba(143,163,191,.28); border-radius: 5px; background: rgba(14,29,53,.9); color: var(--text); padding: 6px 30px 6px 11px; font-family: var(--body); font-size: 12px; line-height: 1.2; }
      #mapSearch::placeholder { color: var(--muted); opacity: .85; }
      #mapSearch:focus { border-color: var(--amber); }
      #mapSearch:focus-visible { outline: 2px solid var(--amber-hover); outline-offset: 3px; border-color: var(--amber-hover); }
      #mapSearch::-webkit-search-cancel-button { cursor: pointer; }
      .map-search-results { position: absolute; top: calc(100% + 7px); right: 0; width: min(440px, 88vw); max-height: 360px; overflow-y: auto; padding: 5px; border: 1px solid rgba(232,155,45,.38); border-radius: 7px; background: rgba(14,29,53,.985); box-shadow: 0 16px 38px rgba(0,0,0,.45); scrollbar-width: thin; scrollbar-color: rgba(232,155,45,.35) transparent; }
      .map-search-results[hidden] { display: none; }
      .map-search-result { appearance: none; width: 100%; display: grid; grid-template-columns: 38px minmax(0,1fr) auto; align-items: center; gap: 8px; border: 0; border-bottom: 1px solid rgba(143,163,191,.1); border-radius: 3px; background: transparent; color: var(--text); padding: 10px 8px; text-align: left; cursor: pointer; }
      .map-search-result:last-child { border-bottom-color: transparent; }
      .map-search-result:hover, .map-search-result.is-active { background: rgba(232,155,45,.1); }
      .search-result-num { font-size: 14px; }
      .search-result-title { overflow: hidden; font-family: var(--condensed); font-size: 14px; font-weight: 700; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; }
      .search-result-range { color: var(--muted); font-family: var(--condensed); font-size: 10px; white-space: nowrap; }

      .episode-side-list { position: absolute; z-index: 60; top: 14px; right: 14px; bottom: 14px; width: 248px; min-height: 0; display: flex; flex-direction: column; overflow: hidden; border: 1px solid rgba(143,163,191,.24); border-radius: 8px; background: rgba(10,22,40,.92); box-shadow: 0 12px 30px rgba(0,0,0,.26); backdrop-filter: blur(8px); }
      .episode-list-header { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 11px 10px 10px 13px; border-bottom: 1px solid rgba(143,163,191,.15); background: rgba(18,36,65,.72); }
      .episode-list-heading { min-width: 0; }
      .episode-list-heading strong { display: block; font-family: var(--condensed); font-size: 15px; letter-spacing: .12em; line-height: 1; text-transform: uppercase; }
      .episode-list-heading span { display: block; margin-top: 5px; color: var(--muted); font-size: 9px; letter-spacing: .035em; white-space: nowrap; }
      .episode-list-toggle { appearance: none; flex: 0 0 25px; width: 25px; height: 25px; border: 1px solid rgba(232,155,45,.35); border-radius: 4px; background: rgba(232,155,45,.05); color: var(--amber-hover); font-family: var(--body); font-size: 17px; line-height: 1; cursor: pointer; }
      .episode-list-toggle:hover { border-color: var(--amber); background: rgba(232,155,45,.13); }
      .episode-list-rows { min-height: 0; overflow-y: auto; padding: 5px; scrollbar-width: thin; scrollbar-color: rgba(232,155,45,.35) rgba(10,22,40,.3); }
      .episode-list-row { appearance: none; width: 100%; display: grid; grid-template-columns: 31px minmax(0,1fr); align-items: start; gap: 6px; border: 0; border-bottom: 1px solid rgba(143,163,191,.09); border-radius: 3px; background: transparent; color: var(--text); padding: 9px 7px; text-align: left; cursor: pointer; }
      .episode-list-row:hover, .episode-list-row:focus-visible, .episode-list-row.is-current { background: rgba(232,155,45,.08); }
      .episode-list-row { grid-template-columns: 46px minmax(0,1fr); }
      .episode-list-row .ep-num { padding-top: 1px; font-size: 12px; letter-spacing: .03em; }
      .map-search-result { grid-template-columns: 56px minmax(0,1fr) auto; }
      .search-result-num { letter-spacing: .03em; }
      .short-chip { flex-basis: 124px; width: 124px; }
      .short-chip .short-code { order: 2; margin-top: 2px; font-size: 10px; letter-spacing: .06em; }
      .range-node .node-title { font-size: 17px; letter-spacing: 0; }
      .range-canvas.is-dense .range-node .node-title { font-size: 11.5px; }
      .parent-node .node-title { letter-spacing: 0; }
      .episode-pill .pill-title .ep-num { letter-spacing: .03em; }
      .episode-list-title { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; font-family: var(--condensed); font-size: 12px; font-weight: 700; line-height: 1.2; letter-spacing: .02em; }
      .episode-side-list.is-collapsed { bottom: auto; width: 39px; height: 39px; border-radius: 6px; }
      .episode-side-list.is-collapsed .episode-list-header { padding: 6px; border: 0; background: transparent; }
      .episode-side-list.is-collapsed .episode-list-heading, .episode-side-list.is-collapsed .episode-list-rows { display: none; }

      .node-wrap.is-highlight { z-index: 12; }
      .node-wrap.is-highlight .map-node, .node-wrap.is-highlight.episode-title-node { border-color: var(--amber-hover); box-shadow: inset 0 0 0 5px rgba(232,155,45,.06), 0 0 12px rgba(232,155,45,.75), 0 0 32px rgba(232,155,45,.42); filter: brightness(1.16); }

      .map-stage.has-side-list .level-host { right: 276px; }
      @media (max-width: 1050px) { .map-stage.has-side-list .level-host { right: 246px; } }
      @media (max-width: 820px) { .map-stage.has-side-list .level-host { right: 0; } }
      @media (max-width: 1050px) {
        .map-search { flex-basis: 285px; width: min(285px, 30vw); }
        .episode-side-list { width: 218px; }
      }
      @media (max-width: 820px) {
        .episode-core { flex-wrap: wrap; }
        .short-branches { flex: 1 1 100%; max-height: 166px; }
        .episode-side-list { width: 200px; }
      }
      @media (max-width: 680px) {
        .map-search { order: 3; flex: 1 1 100%; width: 100%; }
        .map-search-results { left: 0; right: auto; width: 100%; }
        .episode-side-list { top: 10px; right: 10px; bottom: 10px; width: min(190px, 56vw); }
        .search-result-range { display: none; }
        .map-search-result { grid-template-columns: 34px minmax(0,1fr); }
      }
      @media (max-width: 640px) {
        .episode-title-node h1 .ep-num { font-size: 14px; }
        .short-branches { max-height: none; overflow: visible; }
      }
    `;
    document.head.append(style);
  }

  injectStyles();
  setupSearch();
  setupEpisodeList();

  const resourcesLink = document.getElementById("resourcesLink");
  resourcesLink.href = DATA.resourcesUrl;

  backButton.addEventListener("click", () => backward(currentPath.slice(0, -1)));
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && event.target.closest && event.target.closest(".map-search")) return;
    if (event.key === "Escape" && currentPath.length && !busy) {
      event.preventDefault();
      backward(currentPath.slice(0, -1));
    }
  });
  window.addEventListener("resize", () => { if (currentLevel) currentLevel._redraw(); });
  if (window.ResizeObserver) {
    new ResizeObserver(() => { if (currentLevel) currentLevel._redraw(); }).observe(stage);
  }

  window.ufGo = path => jump(path);
  window.ufSearch = text => {
    searchInput.value = String(text == null ? "" : text);
    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    return searchResults.length;
  };
  jump([]);
})();
