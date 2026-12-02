/*
 * Word order in the world's languages: linked D3 views.
 *
 * Data: data/project_table.csv (built by clean_merge.py), one row per
 * language with five WALS word-order features and optional speaker counts.
 *
 * All views read from one shared state object. Every user action updates the
 * state and calls render(), which redraws each view from the filtered data.
 */

"use strict";

/* ------------------------------------------------------------------------
 * Configuration
 * --------------------------------------------------------------------- */

const FEATURES = {
  word_order: { id: "81A", label: "Subject, object and verb (81A)" },
  object_verb: { id: "83A", label: "Object and verb (83A)" },
  adposition: { id: "85A", label: "Prepositions vs. postpositions (85A)" },
  genitive_noun: { id: "86A", label: "Genitive and noun (86A)" },
  adjective_noun: { id: "87A", label: "Adjective and noun (87A)" },
};

// Display order for the six orders plus "No dominant order".
const WORD_ORDERS = ["SOV", "SVO", "VSO", "VOS", "OVS", "OSV", "No dominant order"];

// English example words for the detail card's sentence pattern.
const PATTERN_WORDS = {
  S: { word: "the dog", role: "subject" },
  V: { word: "chased", role: "verb" },
  O: { word: "the cat", role: "object" },
};

const NO_DOMINANT = "No dominant order";
const ALL = "All";

const css = getComputedStyle(document.documentElement);
const cssVar = (name) => css.getPropertyValue(name).trim();

const COLORS = {
  series: [cssVar("--series-1"), cssVar("--series-2"), cssVar("--series-3")],
  other: cssVar("--series-other"),
  surface: cssVar("--surface-panel"),
  land: cssVar("--land"),
  text: cssVar("--text-primary"),
  seq: [cssVar("--seq-low"), cssVar("--seq-mid"), cssVar("--seq-high")],
};

/* ------------------------------------------------------------------------
 * State
 * --------------------------------------------------------------------- */

const state = {
  mapFeature: "word_order",
  heatFeature: "adposition",
  macroarea: ALL,
  family: ALL,
  highlightOrder: null, // set by clicking a bar
  brushedIds: null,     // Set of ids inside the map brush, or null
  selectedId: null,     // language shown in the detail card
};

let languages = [];
let colorScales = {}; // one ordinal scale per feature, fixed for the session

/* ------------------------------------------------------------------------
 * Helpers
 * --------------------------------------------------------------------- */

const tooltip = d3.select("#tooltip");

function showTooltip(event, html) {
  tooltip.html(html).attr("hidden", null);
  const box = tooltip.node().getBoundingClientRect();
  const x = Math.min(event.clientX + 14, window.innerWidth - box.width - 8);
  const y = Math.max(8, event.clientY - box.height - 10);
  tooltip.style("left", `${x}px`).style("top", `${y}px`);
}

function hideTooltip() {
  tooltip.attr("hidden", true);
}

const formatPercent = d3.format(".0%");
const formatCount = d3.format(",");

function formatMillions(value) {
  if (value >= 1000) return `${d3.format(".2~f")(value / 1000)} billion`;
  return `${d3.format(",.0f")(value)} million`;
}

/*
 * Color follows the value, not its rank in the current filter: the three most
 * common values of each feature (over the full dataset) get the three
 * validated series colors, and everything else is gray.
 */
function buildColorScales(rows) {
  const scales = {};
  for (const feature of Object.keys(FEATURES)) {
    const counts = d3.rollups(
      rows.filter((d) => d[feature] && d[feature] !== NO_DOMINANT),
      (group) => group.length,
      (d) => d[feature],
    ).sort((a, b) => b[1] - a[1]);

    const top = counts.slice(0, COLORS.series.length).map(([value]) => value);
    const all = counts.map(([value]) => value);
    if (rows.some((d) => d[feature] === NO_DOMINANT)) all.push(NO_DOMINANT);

    scales[feature] = {
      values: all,
      top,
      color: (value) => {
        const index = top.indexOf(value);
        return index === -1 ? COLORS.other : COLORS.series[index];
      },
    };
  }
  return scales;
}

/* Languages that pass the region and family filters. */
function baseFilter() {
  return languages.filter((d) =>
    (state.macroarea === ALL || d.macroarea === state.macroarea) &&
    (state.family === ALL || d.family === state.family));
}

/* Base filter plus the map brush. Used by the bar, heatmap and slope charts. */
function selectionFilter() {
  const rows = baseFilter();
  return state.brushedIds ? rows.filter((d) => state.brushedIds.has(d.id)) : rows;
}

/* Natural Earth outlines can use the opposite ring winding from D3; flip
 * any polygon that D3 would otherwise draw as covering the whole globe. */
function rewind(geojson) {
  for (const feature of geojson.features) {
    if (d3.geoArea(feature) > 2 * Math.PI) {
      const geometry = feature.geometry;
      const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
      polygons.forEach((polygon) => polygon.forEach((ring) => ring.reverse()));
    }
  }
  return geojson;
}

/* ------------------------------------------------------------------------
 * Map
 * --------------------------------------------------------------------- */

const map = {
  width: 960,
  height: 480,
};

function initMap(land) {
  map.svg = d3.select("#map").append("svg")
    .attr("viewBox", `0 0 ${map.width} ${map.height}`)
    .attr("role", "img")
    .attr("aria-label", "World map with one dot per language");

  map.projection = d3.geoNaturalEarth1()
    .fitExtent([[4, 4], [map.width - 4, map.height - 4]], { type: "Sphere" });
  const path = d3.geoPath(map.projection);

  map.svg.append("path")
    .datum({ type: "Sphere" })
    .attr("d", path)
    .attr("fill", COLORS.surface)
    .attr("stroke", COLORS.land);

  map.svg.append("path")
    .datum(d3.geoGraticule10())
    .attr("d", path)
    .attr("fill", "none")
    .attr("stroke", COLORS.land)
    .attr("stroke-width", 0.5);

  if (land) {
    map.svg.append("g")
      .selectAll("path")
      .data(land.features)
      .join("path")
      .attr("d", path)
      .attr("fill", COLORS.land);
  }

  // The brush sits under the dots so dots stay clickable.
  map.brush = d3.brush()
    .extent([[0, 0], [map.width, map.height]])
    .on("end", onBrush);
  map.brushLayer = map.svg.append("g").attr("class", "brush").call(map.brush);

  map.dotLayer = map.svg.append("g");

  for (const d of languages) {
    [d.x, d.y] = map.projection([d.longitude, d.latitude]);
  }
}

function onBrush(event) {
  if (!event.sourceEvent) return; // ignore programmatic clears
  if (!event.selection) {
    state.brushedIds = null;
  } else {
    const [[x0, y0], [x1, y1]] = event.selection;
    state.brushedIds = new Set(
      languages
        .filter((d) => d.x >= x0 && d.x <= x1 && d.y >= y0 && d.y <= y1)
        .map((d) => d.id),
    );
  }
  render();
}

function renderMap() {
  const feature = state.mapFeature;
  const scale = colorScales[feature];
  const rows = baseFilter().filter((d) => d[feature]);

  const isDimmed = (d) =>
    (state.highlightOrder && d.word_order !== state.highlightOrder) ||
    (state.brushedIds && !state.brushedIds.has(d.id));

  map.dotLayer.selectAll("circle")
    .data(rows, (d) => d.id)
    .join("circle")
    .attr("class", "map-dot")
    .attr("cx", (d) => d.x)
    .attr("cy", (d) => d.y)
    .attr("r", (d) => (d.id === state.selectedId ? 6 : 3.2))
    .attr("fill", (d) => scale.color(d[feature]))
    .attr("stroke", (d) => (d.id === state.selectedId ? COLORS.text : COLORS.surface))
    .attr("stroke-width", (d) => (d.id === state.selectedId ? 1.5 : 0.6))
    .attr("opacity", (d) => (isDimmed(d) ? 0.12 : 0.9))
    .on("mousemove", (event, d) => showTooltip(event,
      `<strong>${d.name}</strong>${d.family} &middot; ${d.macroarea}<br>` +
      `${FEATURES[feature].label}: ${d[feature]}`))
    .on("mouseleave", hideTooltip)
    .on("click", (event, d) => {
      state.selectedId = d.id;
      render();
    });

  // Draw the selected dot last so it sits on top.
  map.dotLayer.selectAll("circle")
    .filter((d) => d.id === state.selectedId)
    .raise();

  // Legend with counts, in the same order as the color scale.
  const counts = d3.rollup(rows, (group) => group.length, (d) => d[feature]);
  const legendValues = orderedValues(feature).filter((value) => counts.has(value));
  d3.select("#map-legend")
    .selectAll(".legend-item")
    .data(legendValues, (value) => value)
    .join((enter) => {
      const item = enter.append("span").attr("class", "legend-item");
      item.append("span").attr("class", "legend-swatch");
      item.append("span").attr("class", "legend-text");
      return item;
    })
    .call((item) => {
      item.select(".legend-swatch").style("background", (value) => scale.color(value));
      item.select(".legend-text").text((value) => `${value} (${formatCount(counts.get(value))})`);
    });
}

/* Values of a feature in display order: word orders use the fixed order,
 * other features use their overall frequency, with "No dominant order" last. */
function orderedValues(feature) {
  return feature === "word_order" ? WORD_ORDERS : colorScales[feature].values;
}

/* ------------------------------------------------------------------------
 * Bar chart: languages per word order
 * --------------------------------------------------------------------- */

const bar = {
  width: 480,
  height: 300,
  margin: { top: 8, right: 56, bottom: 8, left: 132 },
};

function initBar() {
  bar.svg = d3.select("#bar-chart").append("svg")
    .attr("viewBox", `0 0 ${bar.width} ${bar.height}`)
    .attr("role", "img")
    .attr("aria-label", "Bar chart of languages per word order");
  bar.plot = bar.svg.append("g")
    .attr("transform", `translate(${bar.margin.left},${bar.margin.top})`);
}

function renderBar() {
  const rows = selectionFilter().filter((d) => d.word_order);
  const counts = d3.rollup(rows, (group) => group.length, (d) => d.word_order);
  const data = WORD_ORDERS.map((order) => ({ order, count: counts.get(order) || 0 }));
  const total = d3.sum(data, (d) => d.count);

  const innerWidth = bar.width - bar.margin.left - bar.margin.right;
  const innerHeight = bar.height - bar.margin.top - bar.margin.bottom;
  const x = d3.scaleLinear().domain([0, d3.max(data, (d) => d.count) || 1]).range([0, innerWidth]);
  const y = d3.scaleBand().domain(WORD_ORDERS).range([0, innerHeight]).padding(0.28);
  const color = colorScales.word_order.color;

  const rowsSelection = bar.plot.selectAll(".bar-row")
    .data(data, (d) => d.order)
    .join((enter) => {
      const g = enter.append("g").attr("class", "bar-row");
      g.append("rect").attr("class", "hit-area").attr("fill", "transparent");
      g.append("rect").attr("class", "bar").attr("rx", 4);
      g.append("text").attr("class", "category-label").attr("text-anchor", "end");
      g.append("text").attr("class", "value-label");
      return g;
    })
    .attr("transform", (d) => `translate(0,${y(d.order)})`)
    .style("cursor", "pointer")
    .on("click", (event, d) => {
      state.highlightOrder = state.highlightOrder === d.order ? null : d.order;
      render();
    })
    .on("mousemove", (event, d) => showTooltip(event,
      `<strong>${d.order}</strong>${formatCount(d.count)} languages` +
      (total ? ` (${formatPercent(d.count / total)})` : "")))
    .on("mouseleave", hideTooltip);

  rowsSelection.select(".hit-area")
    .attr("x", -bar.margin.left)
    .attr("width", bar.width)
    .attr("height", y.bandwidth());

  rowsSelection.select(".bar")
    .attr("height", y.bandwidth())
    .attr("fill", (d) => color(d.order))
    .attr("opacity", (d) => (state.highlightOrder && state.highlightOrder !== d.order ? 0.3 : 1))
    .attr("stroke", (d) => (state.highlightOrder === d.order ? COLORS.text : "none"))
    .attr("stroke-width", 1.5)
    .transition().duration(300)
    .attr("width", (d) => Math.max(d.count ? 2 : 0, x(d.count)));

  rowsSelection.select(".category-label")
    .attr("x", -10)
    .attr("y", y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .text((d) => d.order);

  rowsSelection.select(".value-label")
    .attr("y", y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .text((d) => formatCount(d.count))
    .transition().duration(300)
    .attr("x", (d) => x(d.count) + 6);

  // Table view of the same numbers.
  const table = d3.select("#bar-table");
  table.selectAll("thead").data([null]).join("thead")
    .html("<tr><th>Word order</th><th>Languages</th><th>Share</th></tr>");
  table.selectAll("tbody").data([null]).join("tbody")
    .selectAll("tr")
    .data(data, (d) => d.order)
    .join("tr")
    .html((d) => `<td>${d.order}</td><td>${formatCount(d.count)}</td>` +
      `<td>${total ? formatPercent(d.count / total) : "-"}</td>`);
}

/* ------------------------------------------------------------------------
 * Heatmap: word order crossed with a second feature
 * --------------------------------------------------------------------- */

const heat = {
  width: 480,
  height: 330,
  margin: { top: 80, right: 56, bottom: 8, left: 132 },
};

function initHeatmap() {
  heat.svg = d3.select("#heatmap").append("svg")
    .attr("viewBox", `0 0 ${heat.width} ${heat.height}`)
    .attr("role", "img")
    .attr("aria-label", "Heatmap of word order against a second feature");
  heat.plot = heat.svg.append("g")
    .attr("transform", `translate(${heat.margin.left},${heat.margin.top})`);
  heat.columnLabels = heat.svg.append("g")
    .attr("transform", `translate(${heat.margin.left},${heat.margin.top - 8})`);
}

function renderHeatmap() {
  const second = state.heatFeature;
  const rows = selectionFilter().filter((d) => d.word_order && d[second]);
  const columns = orderedValues(second);

  const counts = d3.rollup(rows, (group) => group.length, (d) => d.word_order, (d) => d[second]);
  const rowTotals = d3.rollup(rows, (group) => group.length, (d) => d.word_order);
  const cells = WORD_ORDERS.flatMap((order) => columns.map((value) => ({
    order,
    value,
    count: counts.get(order)?.get(value) || 0,
    rowTotal: rowTotals.get(order) || 0,
  })));

  const innerWidth = heat.width - heat.margin.left - heat.margin.right;
  const innerHeight = heat.height - heat.margin.top - heat.margin.bottom;
  const x = d3.scaleBand().domain(columns).range([0, innerWidth]).paddingInner(0.06);
  const y = d3.scaleBand().domain(WORD_ORDERS).range([0, innerHeight]).paddingInner(0.06);
  const maxCount = d3.max(cells, (d) => d.count) || 1;
  const fill = d3.scaleSequential(d3.interpolateRgbBasis(COLORS.seq)).domain([0, maxCount]);

  const cell = heat.plot.selectAll(".cell")
    .data(cells, (d) => `${d.order}|${d.value}`)
    .join((enter) => {
      const g = enter.append("g").attr("class", "cell");
      g.append("rect").attr("rx", 3);
      g.append("text").attr("text-anchor", "middle").attr("dy", "0.35em");
      return g;
    })
    .attr("transform", (d) => `translate(${x(d.value)},${y(d.order)})`)
    .on("mousemove", (event, d) => showTooltip(event,
      `<strong>${d.order} + ${d.value}</strong>${formatCount(d.count)} languages` +
      (d.rowTotal ? ` (${formatPercent(d.count / d.rowTotal)} of ${d.order} languages with data)` : "")))
    .on("mouseleave", hideTooltip);

  cell.select("rect")
    .attr("width", x.bandwidth())
    .attr("height", y.bandwidth())
    .transition().duration(300)
    .attr("fill", (d) => (d.count ? fill(d.count) : COLORS.surface))
    .attr("stroke", (d) => (d.count ? "none" : COLORS.land));

  cell.select("text")
    .attr("x", x.bandwidth() / 2)
    .attr("y", y.bandwidth() / 2)
    .style("fill", (d) => (d.count > maxCount * 0.55 ? "#ffffff" : COLORS.text))
    .text((d) => (d.count ? formatCount(d.count) : ""));

  heat.plot.selectAll(".row-label")
    .data(WORD_ORDERS)
    .join("text")
    .attr("class", "row-label")
    .attr("x", -10)
    .attr("y", (d) => y(d) + y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", "end")
    .text((d) => d);

  // Column labels are rotated so long values fit.
  const columnLabel = heat.columnLabels.selectAll("text")
    .data(columns, (d) => d)
    .join((enter) => {
      const text = enter.append("text").attr("text-anchor", "start");
      text.append("tspan");
      text.append("title"); // full value on hover when the label is shortened
      return text;
    })
    .attr("transform", (d) => `translate(${x(d) + x.bandwidth() / 2},0) rotate(-40)`);
  columnLabel.select("tspan").text((d) => shorten(d, 18));
  columnLabel.select("title").text((d) => d);
}

function shorten(text, length) {
  return text.length > length ? `${text.slice(0, length - 1)}\u2026` : text;
}

/* ------------------------------------------------------------------------
 * Slope chart: share of languages vs. share of speakers
 * --------------------------------------------------------------------- */

const slope = {
  width: 480,
  height: 320,
  margin: { top: 32, right: 150, bottom: 16, left: 150 },
};

function initSlope() {
  slope.svg = d3.select("#slope-chart").append("svg")
    .attr("viewBox", `0 0 ${slope.width} ${slope.height}`)
    .attr("role", "img")
    .attr("aria-label", "Slope chart comparing share of languages and share of speakers");
  slope.plot = slope.svg.append("g")
    .attr("transform", `translate(${slope.margin.left},${slope.margin.top})`);
  slope.message = slope.svg.append("text")
    .attr("x", slope.width / 2)
    .attr("y", slope.height / 2)
    .attr("text-anchor", "middle");
}

function renderSlope() {
  const rows = selectionFilter().filter((d) => d.word_order);
  const withSpeakers = rows.filter((d) => Number.isFinite(d.total_speakers));
  const languageTotal = rows.length;
  const speakerTotal = d3.sum(withSpeakers, (d) => d.total_speakers);

  const data = WORD_ORDERS.map((order) => ({
    order,
    languageShare: languageTotal
      ? rows.filter((d) => d.word_order === order).length / languageTotal : 0,
    speakerShare: speakerTotal
      ? d3.sum(withSpeakers.filter((d) => d.word_order === order), (d) => d.total_speakers) / speakerTotal
      : 0,
    speakers: d3.sum(withSpeakers.filter((d) => d.word_order === order), (d) => d.total_speakers),
  })).filter((d) => d.languageShare > 0 || d.speakerShare > 0);

  const empty = !withSpeakers.length;
  slope.message.text(empty ? "No languages with speaker counts in this selection." : "");
  slope.plot.attr("display", empty ? "none" : null);
  if (empty) return;

  const innerWidth = slope.width - slope.margin.left - slope.margin.right;
  const innerHeight = slope.height - slope.margin.top - slope.margin.bottom;
  const maxShare = d3.max(data, (d) => Math.max(d.languageShare, d.speakerShare));
  const y = d3.scaleLinear().domain([0, maxShare]).nice().range([innerHeight, 0]);
  const color = colorScales.word_order.color;

  slope.plot.selectAll(".axis-title")
    .data([
      { x: 0, text: `Languages (n = ${formatCount(languageTotal)})` },
      { x: innerWidth, text: `Speakers (n = ${withSpeakers.length} languages)` },
    ])
    .join("text")
    .attr("class", "axis-title")
    .attr("x", (d) => d.x)
    .attr("y", -16)
    .attr("text-anchor", "middle")
    .style("font-weight", 600)
    .text((d) => d.text);

  slope.plot.selectAll(".axis-line")
    .data([0, innerWidth])
    .join("line")
    .attr("class", "axis-line")
    .attr("x1", (d) => d).attr("x2", (d) => d)
    .attr("y1", 0).attr("y2", innerHeight)
    .attr("stroke", COLORS.land);

  const leftLabels = spreadLabels(data.map((d) => ({ d, y: y(d.languageShare) })), 13, innerHeight);
  const rightLabels = spreadLabels(data.map((d) => ({ d, y: y(d.speakerShare) })), 13, innerHeight);

  const line = slope.plot.selectAll(".slope-line")
    .data(data, (d) => d.order)
    .join((enter) => {
      const g = enter.append("g").attr("class", "slope-line");
      g.append("line").attr("stroke-width", 2);
      g.append("circle").attr("class", "left").attr("r", 4);
      g.append("circle").attr("class", "right").attr("r", 4);
      g.append("text").attr("class", "left-label value-label").attr("text-anchor", "end");
      g.append("text").attr("class", "right-label value-label");
      return g;
    })
    .attr("opacity", (d) => (state.highlightOrder && state.highlightOrder !== d.order ? 0.25 : 1))
    .on("mousemove", (event, d) => showTooltip(event,
      `<strong>${d.order}</strong>${formatPercent(d.languageShare)} of languages<br>` +
      `${formatPercent(d.speakerShare)} of speakers (${formatMillions(d.speakers)})`))
    .on("mouseleave", hideTooltip);

  line.select("line")
    .attr("stroke", (d) => color(d.order))
    .transition().duration(300)
    .attr("x1", 0).attr("x2", innerWidth)
    .attr("y1", (d) => y(d.languageShare))
    .attr("y2", (d) => y(d.speakerShare));

  line.select("circle.left")
    .attr("fill", (d) => color(d.order)).attr("stroke", COLORS.surface).attr("stroke-width", 2)
    .transition().duration(300)
    .attr("cy", (d) => y(d.languageShare));

  line.select("circle.right")
    .attr("fill", (d) => color(d.order)).attr("stroke", COLORS.surface).attr("stroke-width", 2)
    .attr("cx", innerWidth)
    .transition().duration(300)
    .attr("cy", (d) => y(d.speakerShare));

  line.select(".left-label")
    .attr("x", -10)
    .attr("dy", "0.35em")
    .text((d) => (showLabel(d, d.languageShare) ? `${d.order} ${formatPercent(d.languageShare)}` : ""))
    .transition().duration(300)
    .attr("y", (d) => leftLabels.get(d));

  line.select(".right-label")
    .attr("x", innerWidth + 10)
    .attr("dy", "0.35em")
    .text((d) => (showLabel(d, d.speakerShare) ? `${formatPercent(d.speakerShare)} ${d.order}` : ""))
    .transition().duration(300)
    .attr("y", (d) => rightLabels.get(d));
}

/* Label a slope end only when the share is at least 1% or the order is highlighted;
 * every value is still available in the tooltip. */
function showLabel(d, share) {
  return share >= 0.01 || d.order === state.highlightOrder;
}

/*
 * Nudge label positions apart so they never overlap, keeping them above
 * maxY. Returns Map(datum -> y).
 */
function spreadLabels(items, gap, maxY) {
  const sorted = [...items].sort((a, b) => a.y - b.y);
  for (let i = 1; i < sorted.length; i += 1) {
    sorted[i].y = Math.max(sorted[i].y, sorted[i - 1].y + gap);
  }
  // If the lowest label overflows, push the stack back up from the bottom.
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const limit = i === sorted.length - 1 ? maxY : sorted[i + 1].y - gap;
    sorted[i].y = Math.min(sorted[i].y, limit);
  }
  return new Map(sorted.map((item) => [item.d, item.y]));
}

/* ------------------------------------------------------------------------
 * Detail card
 * --------------------------------------------------------------------- */

function renderDetail() {
  const card = d3.select("#detail-card");
  const language = languages.find((d) => d.id === state.selectedId);
  if (!language) return;

  const featureRows = Object.entries(FEATURES)
    .map(([key, feature]) => `<dt>${feature.label}</dt><dd>${language[key] || "Not coded"}</dd>`)
    .join("");

  const speakers = Number.isFinite(language.total_speakers)
    ? `<dt>Speakers (L1 + L2)</dt><dd>${formatMillions(language.total_speakers)}</dd>`
    : "";

  card.html(`
    <h4>${language.name}</h4>
    <p class="meta">${language.family} &middot; ${language.genus || "genus not listed"}
      &middot; ${language.macroarea}</p>
    <dl>${featureRows}${speakers}</dl>
    ${patternHtml(language.word_order)}
  `);
}

/* Show "the dog chased the cat" rearranged into the language's basic order. */
function patternHtml(order) {
  if (!order) return "";
  if (order === NO_DOMINANT) {
    return "<p class=\"panel-note\">No single order is basic; several orders are common.</p>";
  }
  const parts = order.split("").map((letter) => PATTERN_WORDS[letter]);
  const chips = parts
    .map((part) => `<span>${part.word}<small>${part.role}</small></span>`)
    .join("");
  return `<p class="panel-note">Basic pattern (${order}), using English words:</p>
    <div class="pattern">${chips}</div>`;
}

/* ------------------------------------------------------------------------
 * Summary and status text
 * --------------------------------------------------------------------- */

function renderSummary() {
  const coded = languages.filter((d) => d.word_order);
  const share = (order) => coded.filter((d) => d.word_order === order).length / coded.length;
  const objectFirst = share("OVS") + share("OSV");

  const sovWithAdposition = languages.filter((d) => d.word_order === "SOV" && d.adposition);
  const sovPostpositions = sovWithAdposition.filter((d) => d.adposition === "Postpositions").length;

  const withSpeakers = coded.filter((d) => Number.isFinite(d.total_speakers));
  const speakerTotal = d3.sum(withSpeakers, (d) => d.total_speakers);
  const svoSpeakers = d3.sum(withSpeakers.filter((d) => d.word_order === "SVO"), (d) => d.total_speakers);

  const points = [
    `WALS codes the basic word order of ${formatCount(coded.length)} languages. ` +
      `SOV (${formatPercent(share("SOV"))}) and SVO (${formatPercent(share("SVO"))}) are by far ` +
      `the most common; object-first orders make up ${d3.format(".1%")(objectFirst)}.`,
    `Word order predicts the rest of the grammar: ` +
      `${formatPercent(sovPostpositions / (sovWithAdposition.length || 1))} of SOV languages ` +
      `with data use postpositions ("the house in") rather than prepositions ("in the house").`,
  ];
  if (speakerTotal) {
    points.push(
      `Counting people changes the picture: among the ${withSpeakers.length} large languages ` +
      `with speaker counts, SVO languages account for ${formatPercent(svoSpeakers / speakerTotal)} ` +
      `of speakers, compared with ${formatPercent(share("SVO"))} of languages overall.`,
    );
  }

  d3.select("#summary-points").selectAll("li").data(points).join("li").text((d) => d);
}

function renderStatus() {
  const parts = [];
  if (state.macroarea !== ALL) parts.push(state.macroarea);
  if (state.family !== ALL) parts.push(state.family);
  if (state.brushedIds) parts.push(`${formatCount(state.brushedIds.size)} languages in the map selection`);
  if (state.highlightOrder) parts.push(`highlighting ${state.highlightOrder}`);
  d3.select("#selection-status").text(parts.length ? `Showing: ${parts.join(" \u00b7 ")}` : "");
}

/* ------------------------------------------------------------------------
 * Controls
 * --------------------------------------------------------------------- */

function fillSelect(selector, options, selected) {
  d3.select(selector)
    .selectAll("option")
    .data(options)
    .join("option")
    .attr("value", (d) => d.value)
    .property("selected", (d) => d.value === selected)
    .text((d) => d.label);
}

function initControls() {
  const featureOptions = Object.entries(FEATURES).map(([value, f]) => ({ value, label: f.label }));
  fillSelect("#map-feature", featureOptions, state.mapFeature);
  fillSelect("#heat-feature", featureOptions.filter((d) => d.value !== "word_order"), state.heatFeature);

  const macroareas = [...new Set(languages.map((d) => d.macroarea))].sort();
  fillSelect("#macroarea-filter",
    [{ value: ALL, label: "All regions" }, ...macroareas.map((m) => ({ value: m, label: m }))],
    state.macroarea);

  // Families with at least 10 languages keep the list short enough to scan.
  const families = d3.rollups(languages, (group) => group.length, (d) => d.family)
    .filter(([, count]) => count >= 10)
    .sort((a, b) => d3.ascending(a[0], b[0]));
  fillSelect("#family-filter",
    [{ value: ALL, label: "All families" },
      ...families.map(([family, count]) => ({ value: family, label: `${family} (${count})` }))],
    state.family);

  const bind = (selector, key) => d3.select(selector).on("change", (event) => {
    state[key] = event.target.value;
    render();
  });
  bind("#map-feature", "mapFeature");
  bind("#heat-feature", "heatFeature");
  bind("#macroarea-filter", "macroarea");
  bind("#family-filter", "family");

  d3.select("#reset-button").on("click", () => {
    Object.assign(state, {
      mapFeature: "word_order",
      heatFeature: "adposition",
      macroarea: ALL,
      family: ALL,
      highlightOrder: null,
      brushedIds: null,
    });
    map.brushLayer.call(map.brush.move, null);
    initControls();
    render();
  });
}

/* ------------------------------------------------------------------------
 * Startup
 * --------------------------------------------------------------------- */

function render() {
  renderMap();
  renderBar();
  renderHeatmap();
  renderSlope();
  renderDetail();
  renderStatus();
}

function parseRow(d) {
  const number = (value) => (value === "" || value == null ? NaN : +value);
  return {
    ...d,
    latitude: +d.latitude,
    longitude: +d.longitude,
    l1_speakers: number(d.l1_speakers),
    l2_speakers: number(d.l2_speakers),
    total_speakers: number(d.total_speakers),
  };
}

async function main() {
  const [rows, land] = await Promise.all([
    d3.csv("data/project_table.csv", parseRow),
    d3.json("data/land.geojson").catch(() => null), // map still works without it
  ]);

  languages = rows;
  colorScales = buildColorScales(languages);

  initMap(land ? rewind(land) : null);
  initBar();
  initHeatmap();
  initSlope();
  initControls();
  renderSummary();
  render();
}

main().catch((error) => {
  d3.select("#summary-points").html("");
  d3.select("#summary-points").append("li")
    .text(`Could not load the data (${error.message}). Run the three Python scripts first, ` +
      "and open the page through a web server, not as a local file.");
});
