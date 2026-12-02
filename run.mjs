import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { AVA } from "@antv/ava";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const DATASET = {
  name: "CO₂ and greenhouse gas emissions dataset",
  publisher: "Our World in Data",
  version: "2026-11-10",
  catalogUrl: "https://catalog.ourworldindata.org/emissions/owid_co2/",
  downloadUrl:
    "https://catalog.ourworldindata.org/garden/emissions/2026-11-10/owid_co2/owid_co2.csv",
  bytes: 21119886,
  sha256: "17b29f71b22bceff11989d86b89e77e33cf3034e7ed2a2a8a168436e4a99d302",
  expectedRows: 56269,
};

// Display rules only. The SQL still returns every opposite-sign row that meets the query filters.
const DISPLAY = {
  extremePct: 50,
  materialBothPct: 3,
  emphasize: ["Hong Kong", "Thailand"],
};

const PORT = Number(process.env.PORT || 8787);
const csvPath = path.join(__dirname, "data", "owid_co2.csv");
const siteDir = path.join(__dirname, "site");
const sqlDir = path.join(__dirname, "sql");

function num(value) {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function formatMt(value) {
  const n = num(value);
  if (n == null) return "—";
  return n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatPct(value) {
  const n = num(value);
  if (n == null) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}%`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function sqlStringLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function classifyOpposite(row) {
  const territorial = Math.abs(num(row.territorial_change_pct));
  const consumption = Math.abs(num(row.consumption_change_pct));
  if (territorial > DISPLAY.extremePct || consumption > DISPLAY.extremePct) {
    return "extreme";
  }
  if (territorial >= DISPLAY.materialBothPct && consumption >= DISPLAY.materialBothPct) {
    return "material";
  }
  return "modest";
}

function groupOpposite(rows) {
  const groups = { extreme: [], material: [], modest: [] };
  for (const row of rows) groups[classifyOpposite(row)].push(row);
  return groups;
}

function rowByCountry(rows, country) {
  return rows.find((row) => row.country === country);
}

function seriesByCountry(rows, country) {
  return rows.filter((row) => row.country === country).sort((a, b) => num(a.year) - num(b.year));
}

function yearlySqlFor(countries) {
  const list = countries.map(sqlStringLiteral).join(", ");
  return `SELECT
  country,
  iso_code,
  year,
  co2 AS territorial_mt,
  consumption_co2 AS consumption_mt
FROM data
WHERE country IN (${list})
  AND year BETWEEN 2015 AND 2024
ORDER BY country, year;`;
}

async function ensureDataset() {
  await mkdir(path.dirname(csvPath), { recursive: true });
  if (existsSync(csvPath)) {
    const current = await readFile(csvPath);
    const digest = createHash("sha256").update(current).digest("hex");
    if (current.length === DATASET.bytes && digest === DATASET.sha256) {
      console.log(`Using cached dataset (${current.length} bytes, SHA-256 matches).`);
      return;
    }
    console.log("Cached file does not match the pinned digest; downloading again.");
  }
  console.log(`Downloading ${DATASET.downloadUrl}`);
  const response = await fetch(DATASET.downloadUrl);
  if (!response.ok) {
    throw new Error(`Download failed: HTTP ${response.status}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  const digest = createHash("sha256").update(buffer).digest("hex");
  if (buffer.length !== DATASET.bytes || digest !== DATASET.sha256) {
    throw new Error(
      `Downloaded file did not match the pinned digest or size (got ${buffer.length} bytes, sha256 ${digest}).`
    );
  }
  await writeFile(csvPath, buffer);
  console.log(`Wrote ${csvPath} (${buffer.length} bytes).`);
}

async function loadSql(name) {
  return (await readFile(path.join(sqlDir, name), "utf8")).trim();
}

function assertClose(label, actual, expected, tolerance) {
  const a = num(actual);
  if (a == null || Math.abs(a - expected) > tolerance) {
    throw new Error(
      `Check failed for ${label}: expected ${expected} ± ${tolerance}, got ${actual}`
    );
  }
}

function svgDualLine(series, title, options = {}) {
  const width = options.width ?? 720;
  const height = options.height ?? 280;
  const margin = { top: 28, right: 16, bottom: 36, left: 58 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;
  if (series.length === 0) {
    return `<figure><figcaption>${escapeHtml(title)}</figcaption><p class="note">No yearly rows.</p></figure>`;
  }
  const years = series.map((row) => num(row.year));
  const values = series.flatMap((row) => [num(row.territorial_mt), num(row.consumption_mt)]);
  const minX = Math.min(...years);
  const maxX = Math.max(...years);
  const minY = 0;
  const maxY = Math.max(...values) * 1.12;
  const x = (year) => margin.left + ((year - minX) / (maxX - minX || 1)) * innerW;
  const y = (value) => margin.top + innerH - ((value - minY) / (maxY - minY || 1)) * innerH;
  const pathFor = (key) =>
    series
      .map((row, i) => {
        const cmd = i === 0 ? "M" : "L";
        return `${cmd}${x(num(row.year)).toFixed(1)} ${y(num(row[key])).toFixed(1)}`;
      })
      .join(" ");
  const dots = (key, color) =>
    series
      .map((row) => {
        const year = num(row.year);
        const value = num(row[key]);
        const showLabel = year === minX || year === maxX;
        const label =
          showLabel
            ? `<text x="${x(year) + (year === maxX ? -6 : 6)}" y="${y(value) - 8}" text-anchor="${year === maxX ? "end" : "start"}" font-size="10" fill="${color}">${formatMt(value)}</text>`
            : "";
        return `<circle cx="${x(year)}" cy="${y(value)}" r="3" fill="${color}"><title>${escapeHtml(String(year))}: ${formatMt(value)} Mt</title></circle>${label}`;
      })
      .join("");
  const yTicks = 4;
  const grid = Array.from({ length: yTicks + 1 }, (_, i) => {
    const value = (maxY / yTicks) * i;
    const yy = y(value);
    return `<line x1="${margin.left}" x2="${width - margin.right}" y1="${yy}" y2="${yy}" stroke="#e6e2da" />
      <text x="${margin.left - 8}" y="${yy + 4}" text-anchor="end" fill="#5c574e" font-size="11">${formatMt(value)}</text>`;
  }).join("");
  const xLabels = years
    .map(
      (year) =>
        `<text x="${x(year)}" y="${height - 12}" text-anchor="middle" fill="#5c574e" font-size="11">${year}</text>`
    )
    .join("");
  return `<figure>
    <figcaption>${escapeHtml(title)}</figcaption>
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(title)}">
      ${grid}
      <path d="${pathFor("territorial_mt")}" fill="none" stroke="#1f4e79" stroke-width="2.5" />
      <path d="${pathFor("consumption_mt")}" fill="none" stroke="#c2410c" stroke-width="2.5" />
      ${dots("territorial_mt", "#1f4e79")}
      ${dots("consumption_mt", "#c2410c")}
      ${xLabels}
      <text x="${margin.left}" y="16" fill="#1f4e79" font-size="12" font-weight="600">Territorial</text>
      <text x="${margin.left + 110}" y="16" fill="#c2410c" font-size="12" font-weight="600">Consumption-based</text>
    </svg>
  </figure>`;
}

function svgLevelBars(row, title) {
  const width = 720;
  const height = 220;
  const margin = { top: 28, right: 16, bottom: 36, left: 58 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;
  const groups = [
    { label: "2015", terr: num(row.territorial_2015), cons: num(row.consumption_2015) },
    { label: "2024", terr: num(row.territorial_2024), cons: num(row.consumption_2024) },
  ];
  const maxY = Math.max(...groups.flatMap((g) => [g.terr, g.cons])) * 1.15;
  const groupW = innerW / 2;
  const barW = 36;
  const y = (value) => margin.top + innerH - (value / (maxY || 1)) * innerH;
  const grid = Array.from({ length: 5 }, (_, i) => {
    const value = (maxY / 4) * i;
    const yy = y(value);
    return `<line x1="${margin.left}" x2="${width - margin.right}" y1="${yy}" y2="${yy}" stroke="#e6e2da" />
      <text x="${margin.left - 8}" y="${yy + 4}" text-anchor="end" fill="#5c574e" font-size="11">${formatMt(value)}</text>`;
  }).join("");
  const bars = groups
    .map((g, i) => {
      const cx = margin.left + groupW * i + groupW / 2;
      const terrX = cx - barW - 4;
      const consX = cx + 4;
      const terrH = innerH - (y(g.terr) - margin.top);
      const consH = innerH - (y(g.cons) - margin.top);
      return `<rect x="${terrX}" y="${y(g.terr)}" width="${barW}" height="${terrH}" fill="#1f4e79"><title>Territorial ${g.label}: ${formatMt(g.terr)} Mt</title></rect>
        <text x="${terrX + barW / 2}" y="${y(g.terr) - 6}" text-anchor="middle" font-size="10" fill="#1f4e79">${formatMt(g.terr)}</text>
        <rect x="${consX}" y="${y(g.cons)}" width="${barW}" height="${consH}" fill="#c2410c"><title>Consumption-based ${g.label}: ${formatMt(g.cons)} Mt</title></rect>
        <text x="${consX + barW / 2}" y="${y(g.cons) - 6}" text-anchor="middle" font-size="10" fill="#c2410c">${formatMt(g.cons)}</text>
        <text x="${cx}" y="${height - 12}" text-anchor="middle" fill="#5c574e" font-size="12">${g.label}</text>`;
    })
    .join("");
  return `<figure>
    <figcaption>${escapeHtml(title)}</figcaption>
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(title)}">
      ${grid}
      ${bars}
      <text x="${margin.left}" y="16" fill="#1f4e79" font-size="12" font-weight="600">Territorial, Mt</text>
      <text x="${margin.left + 130}" y="16" fill="#c2410c" font-size="12" font-weight="600">Consumption-based, Mt</text>
    </svg>
  </figure>`;
}

function svgPairedBars(rows, caption) {
  const width = 800;
  const rowH = 36;
  const margin = { top: 32, right: 64, bottom: 28, left: 168 };
  const height = margin.top + margin.bottom + rows.length * rowH;
  const innerW = width - margin.left - margin.right;
  const maxAbs = Math.max(
    ...rows.flatMap((row) => [
      Math.abs(num(row.territorial_change_pct)),
      Math.abs(num(row.consumption_change_pct)),
    ])
  );
  const mid = margin.left + innerW / 2;
  const scale = (pct) => (Math.abs(pct) / (maxAbs || 1)) * (innerW / 2 - 8);
  const ticks = [-1, -0.5, 0, 0.5, 1]
    .map((f) => {
      const value = f * maxAbs;
      const xx = mid + (f >= 0 ? 1 : -1) * scale(value);
      return `<line x1="${xx}" x2="${xx}" y1="${margin.top - 4}" y2="${height - margin.bottom + 4}" stroke="#eeeae3" />
        <text x="${xx}" y="${height - 8}" text-anchor="middle" font-size="10" fill="#5c574e">${formatPct(value)}</text>`;
    })
    .join("");
  const bars = rows
    .map((row, i) => {
      const yy = margin.top + i * rowH + 4;
      const t = num(row.territorial_change_pct);
      const c = num(row.consumption_change_pct);
      const emphasized = DISPLAY.emphasize.includes(row.country);
      const tX = t >= 0 ? mid : mid - scale(t);
      const cX = c >= 0 ? mid : mid - scale(c);
      const tW = scale(t);
      const cW = scale(c);
      // If a bar is long, put the percentage inside it (white) so it cannot
      // collide with the place name in the left margin — Romania's -12.05% did.
      const labelFor = (value, barX, barWidth, outsideColor) => {
        const inside = barWidth >= 52;
        if (inside) {
          const x = value >= 0 ? barX + barWidth - 4 : barX + 4;
          const anchor = value >= 0 ? "end" : "start";
          return { x, anchor, fill: "#fff" };
        }
        const x = value >= 0 ? barX + barWidth + 4 : barX - 4;
        const anchor = value >= 0 ? "start" : "end";
        return { x, anchor, fill: outsideColor };
      };
      const tLabel = labelFor(t, tX, tW, "#1f4e79");
      const cLabel = labelFor(c, cX, cW, "#c2410c");
      const weight = emphasized ? "700" : "500";
      const stripe = emphasized
        ? `<rect x="0" y="${yy - 3}" width="${width}" height="${rowH - 2}" fill="#f3efe7" />`
        : "";
      return `<g data-place="${escapeHtml(row.country)}" class="chart-row">
        ${stripe}
        <text x="${margin.left - 10}" y="${yy + 16}" text-anchor="end" font-size="12" font-weight="${weight}" fill="#1c1917">${escapeHtml(row.country)}</text>
        <rect x="${tX}" y="${yy + 2}" width="${tW}" height="10" fill="#1f4e79"><title>Territorial: ${formatPct(t)}</title></rect>
        <text x="${tLabel.x}" y="${yy + 11}" text-anchor="${tLabel.anchor}" font-size="10" fill="${tLabel.fill}">${formatPct(t)}</text>
        <rect x="${cX}" y="${yy + 15}" width="${cW}" height="10" fill="#c2410c"><title>Consumption-based: ${formatPct(c)}</title></rect>
        <text x="${cLabel.x}" y="${yy + 24}" text-anchor="${cLabel.anchor}" font-size="10" fill="${cLabel.fill}">${formatPct(c)}</text>
      </g>`;
    })
    .join("");
  return `<figure>
    <figcaption>${escapeHtml(caption)}</figcaption>
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(caption)}">
      ${ticks}
      <line x1="${mid}" x2="${mid}" y1="${margin.top - 6}" y2="${height - margin.bottom}" stroke="#78716c" stroke-width="1.25" />
      <text x="${margin.left}" y="16" fill="#1f4e79" font-size="12" font-weight="600">Territorial % (top bar)</text>
      <text x="${margin.left + 200}" y="16" fill="#c2410c" font-size="12" font-weight="600">Consumption-based % (bottom bar)</text>
      ${bars}
    </svg>
  </figure>`;
}

function svgScatter(rows, laos, caption) {
  const width = 760;
  const height = 460;
  const margin = { top: 28, right: 128, bottom: 52, left: 58 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;
  const xs = rows.map((row) => num(row.territorial_change_pct));
  const ys = rows.map((row) => num(row.consumption_change_pct));
  const pad = 4;
  const minX = Math.min(0, ...xs) - pad;
  const maxX = Math.max(0, ...xs) + pad;
  const minY = Math.min(0, ...ys) - pad;
  const maxY = Math.max(0, ...ys) + pad;
  const x = (value) => margin.left + ((value - minX) / (maxX - minX || 1)) * innerW;
  const y = (value) => margin.top + innerH - ((value - minY) / (maxY - minY || 1)) * innerH;
  const zeroX = x(0);
  const zeroY = y(0);
  const oppositeFill = `<path d="M ${margin.left} ${margin.top} H ${zeroX} V ${zeroY} H ${margin.left} Z" fill="#f6f0ea" />
    <path d="M ${zeroX} ${zeroY} H ${width - margin.right} V ${margin.top + innerH} H ${zeroX} Z" fill="#f6f0ea" />`;
  const ticks = [];
  const xStep = 10;
  for (let v = Math.ceil(minX / xStep) * xStep; v <= maxX; v += xStep) {
    ticks.push(`<line x1="${x(v)}" x2="${x(v)}" y1="${margin.top}" y2="${margin.top + innerH}" stroke="#eeeae3" />
      <text x="${x(v)}" y="${height - 28}" text-anchor="middle" font-size="10" fill="#5c574e">${formatPct(v)}</text>`);
  }
  for (let v = Math.ceil(minY / xStep) * xStep; v <= maxY; v += xStep) {
    ticks.push(`<line x1="${margin.left}" x2="${width - margin.right}" y1="${y(v)}" y2="${y(v)}" stroke="#eeeae3" />
      <text x="${margin.left - 8}" y="${y(v) + 4}" text-anchor="end" font-size="10" fill="#5c574e">${formatPct(v)}</text>`);
  }
  const labelOffset = {
    "Hong Kong": { dx: 8, dy: 16, anchor: "start" },
    "Thailand": { dx: 8, dy: -8, anchor: "start" },
    "South Korea": { dx: 8, dy: -8, anchor: "start" },
    "Mozambique": { dx: -8, dy: 16, anchor: "end" },
    "Bahrain": { dx: 8, dy: -10, anchor: "start" },
  };
  const points = rows
    .map((row) => {
      const px = x(num(row.territorial_change_pct));
      const py = y(num(row.consumption_change_pct));
      const emphasized = DISPLAY.emphasize.includes(row.country);
      const r = emphasized ? 6 : 4.5;
      const offset = labelOffset[row.country];
      const label = offset
        ? `<text x="${px + offset.dx}" y="${py + offset.dy}" text-anchor="${offset.anchor}" font-size="11" font-weight="${emphasized ? 700 : 500}" fill="#1c1917">${escapeHtml(row.country)}</text>`
        : "";
      return `<g data-place="${escapeHtml(row.country)}">
        <circle cx="${px}" cy="${py}" r="${r}" fill="${emphasized ? "#1c1917" : "#57534e"}" fill-opacity="${emphasized ? 0.9 : 0.7}">
          <title>${escapeHtml(row.country)}: territorial ${formatPct(row.territorial_change_pct)}, consumption-based ${formatPct(row.consumption_change_pct)}</title>
        </circle>
        ${label}
      </g>`;
    })
    .join("");
  const laosNote = laos
    ? `<text x="${width - margin.right + 8}" y="${margin.top + 14}" font-size="11" fill="#57534e">Laos is off this scale</text>
       <text x="${width - margin.right + 8}" y="${margin.top + 30}" font-size="11" fill="#1f4e79">Territorial ${formatPct(laos.territorial_change_pct)}</text>
       <text x="${width - margin.right + 8}" y="${margin.top + 46}" font-size="11" fill="#c2410c">Consumption ${formatPct(laos.consumption_change_pct)}</text>`
    : "";
  return `<figure>
    <figcaption>${escapeHtml(caption)}</figcaption>
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(caption)}">
      ${oppositeFill}
      ${ticks}
      <line x1="${zeroX}" x2="${zeroX}" y1="${margin.top}" y2="${margin.top + innerH}" stroke="#78716c" />
      <line x1="${margin.left}" x2="${width - margin.right}" y1="${zeroY}" y2="${zeroY}" stroke="#78716c" />
      <text x="${margin.left + innerW / 2}" y="${height - 10}" text-anchor="middle" font-size="12" fill="#44403c">Territorial change, 2015–2024</text>
      <text x="16" y="${margin.top + innerH / 2}" text-anchor="middle" font-size="12" fill="#44403c" transform="rotate(-90 16 ${margin.top + innerH / 2})">Consumption-based change, 2015–2024</text>
      ${points}
      ${laosNote}
    </svg>
  </figure>`;
}

function table(headers, rows, cells, rowClass) {
  const head = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
  const body = rows
    .map((row) => {
      const cls = rowClass ? rowClass(row) : "";
      return `<tr${cls ? ` class="${cls}"` : ""}>${cells(row).map((c) => `<td>${c}</td>`).join("")}</tr>`;
    })
    .join("\n");
  return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function changeTable(rows) {
  return table(
    [
      "Place",
      "ISO",
      "Terr. 2015",
      "Terr. 2024",
      "Terr. %",
      "Cons. 2015",
      "Cons. 2024",
      "Cons. %",
    ],
    rows,
    (row) => [
      escapeHtml(row.country),
      escapeHtml(row.iso_code),
      formatMt(row.territorial_2015),
      formatMt(row.territorial_2024),
      formatPct(row.territorial_change_pct),
      formatMt(row.consumption_2015),
      formatMt(row.consumption_2024),
      formatPct(row.consumption_change_pct),
    ],
    (row) => (DISPLAY.emphasize.includes(row.country) ? "is-emphasis" : "")
  );
}

function placeButtons(rows, selected) {
  return rows
    .map((row) => {
      const active = row.country === selected ? " is-selected" : "";
      return `<button type="button" class="place-btn${active}" data-place="${escapeHtml(row.country)}" aria-pressed="${row.country === selected}">${escapeHtml(row.country)}</button>`;
    })
    .join("");
}

function buildReport({ coverage, opposite, yearly, sameDirection, sql, groups }) {
  const hk = rowByCountry(opposite, "Hong Kong");
  const th = rowByCountry(opposite, "Thailand");
  const kr = rowByCountry(opposite, "South Korea");
  const laos = groups.extreme[0];
  const coverageRow = coverage[0];
  const generatedAt = new Date().toLocaleString("en-US", {
    timeZone: "Asia/Shanghai",
    dateStyle: "medium",
    timeStyle: "short",
  });
  const selectable = [
    ...DISPLAY.emphasize.map((name) => rowByCountry(opposite, name)),
    ...groups.material.filter((row) => !DISPLAY.emphasize.includes(row.country)),
    ...groups.extreme,
    ...groups.modest,
  ].filter(Boolean);
  const pathPanels = selectable
    .map((row, i) => {
      const hidden = i === 0 ? "" : " hidden";
      const series = seriesByCountry(yearly, row.country);
      return `<div class="path-panel" data-path="${escapeHtml(row.country)}"${hidden}>
        ${svgDualLine(series, `${row.country}, 2015–2024, million tonnes`)}
        ${svgLevelBars(row, `${row.country}, 2015 and 2024 levels, million tonnes`)}
      </div>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>The same CO₂ table, two definitions, opposite trends</title>
  <style>
    :root { color-scheme: light; }
    body { font: 16px/1.5 "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif; color: #1c1917; background: #f7f4ef; margin: 0; }
    main { max-width: 920px; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
    h1, h2, h3 { font-weight: 650; letter-spacing: -0.02em; line-height: 1.2; }
    h1 { font-size: 2rem; margin-bottom: 0.5rem; }
    h2 { font-size: 1.35rem; margin-top: 2.25rem; }
    h3 { font-size: 1.08rem; margin-top: 1.5rem; }
    .lede { font-size: 1.05rem; color: #44403c; }
    .meta, figcaption, .note { color: #57534e; font-size: 0.92rem; }
    a { color: #1f4e79; }
    figure { margin: 1rem 0 1.25rem; background: #fff; border: 1px solid #e7e0d6; padding: 0.75rem 0.75rem 0.5rem; }
    figcaption { margin-bottom: 0.5rem; }
    svg { width: 100%; height: auto; display: block; background: #fff; }
    .table-wrap { overflow-x: auto; background: #fff; border: 1px solid #e7e0d6; }
    table { border-collapse: collapse; width: 100%; font-size: 0.92rem; font-family: "Source Sans 3", "Helvetica Neue", sans-serif; }
    th, td { text-align: left; padding: 0.45rem 0.6rem; border-bottom: 1px solid #efe8de; vertical-align: top; }
    th { background: #efe8de; font-weight: 650; }
    td:nth-child(n+3), th:nth-child(n+3) { text-align: right; font-variant-numeric: tabular-nums; }
    tr.is-emphasis { background: #f3efe7; }
    pre { background: #1c1917; color: #f5f0e8; padding: 1rem; overflow-x: auto; font-size: 0.8rem; line-height: 1.4; }
    .pill { display: inline-block; background: #e8efe6; color: #1f3d2b; padding: 0.1rem 0.45rem; border-radius: 999px; font-family: "Source Sans 3", "Helvetica Neue", sans-serif; font-size: 0.8rem; }
    ul { padding-left: 1.2rem; }
    .pair { display: grid; grid-template-columns: 1fr; gap: 1rem; }
    @media (min-width: 800px) { .pair { grid-template-columns: 1fr 1fr; } }
    .callout { background: #fff; border: 1px solid #e7e0d6; padding: 0.9rem 1rem; }
    .place-btns { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0.75rem 0; }
    .place-btn { font: 600 0.85rem/1.2 "Source Sans 3", "Helvetica Neue", sans-serif; background: #fff; border: 1px solid #d6cec2; color: #1c1917; padding: 0.35rem 0.6rem; cursor: pointer; }
    .place-btn.is-selected, .place-btn[aria-pressed="true"] { background: #1c1917; color: #f7f4ef; border-color: #1c1917; }
    .place-btn:focus-visible { outline: 2px solid #1f4e79; outline-offset: 2px; }
    .chart-row { cursor: pointer; }
  </style>
</head>
<body>
<main>
  <p class="pill">Local AVA demo · no sign-up · no model key</p>
  <h1>The same CO₂ table, two definitions, opposite trends</h1>
  <p class="lede">This page was generated locally by AVA’s Node.js DuckDB engine from a public Our World in Data file. It does not call a language model. The numbers were queried from the file, not typed in by hand.</p>
  <p class="meta">Generated ${escapeHtml(generatedAt)} (Asia/Shanghai). Dataset version ${escapeHtml(DATASET.version)} · ${Number(DATASET.expectedRows).toLocaleString("en-US")} rows checked.</p>

  <h2>What the file is</h2>
  <p>The dataset is Our World in Data’s <a href="${escapeHtml(DATASET.catalogUrl)}">${escapeHtml(DATASET.name)}</a>, catalog version ${escapeHtml(DATASET.version)}. The pinned download used for this run is:</p>
  <p><a href="${escapeHtml(DATASET.downloadUrl)}">${escapeHtml(DATASET.downloadUrl)}</a></p>
  <p>This run loaded <strong>${Number(coverageRow.row_count).toLocaleString("en-US")}</strong> rows and <strong>${Number(coverageRow.entity_count).toLocaleString("en-US")}</strong> named entities, years ${coverageRow.year_min}–${coverageRow.year_max}. ${Number(coverageRow.rows_with_both_metrics).toLocaleString("en-US")} rows have both of the two CO₂ metrics used here. Among places with a three-letter <code>iso_code</code>, ${coverageRow.countries_with_both_metrics_2015} have both metrics in 2015 and ${coverageRow.countries_with_both_metrics_2024} have both in 2024. Rows without a three-letter ISO code (world and regional aggregates) are excluded from the comparison queries.</p>

  <h2>Two official definitions</h2>
  <p>Both series come from the Global Carbon Budget (2026), as published in this file. The wording follows the dataset codebook, not a third definition.</p>
  <ul>
    <li><strong>Territorial / production-based</strong> (<code>co2</code>): annual CO₂ from fossil fuels and industry produced within a place’s borders, in million tonnes, excluding land-use change. Emissions from imported goods are counted where the goods were produced. International aviation and shipping are not included in individual country rows.</li>
    <li><strong>Consumption-based</strong> (<code>consumption_co2</code>): the territorial figure minus emissions embedded in exports plus emissions embedded in imports. This series starts later and is missing for some places that lack sufficient trade data.</li>
  </ul>
  <p>The comparison is the 2015 value versus the 2024 value — the latest year in this file that has both metrics for those places. That is an endpoint comparison. It is not a claim that every year in between moved in the same direction. The yearly charts show the path.</p>

  <h2>Two places where the disagreement is easy to see</h2>
  <p>Hong Kong and Thailand both have a territorial decline and a consumption-based increase between 2015 and 2024. The yearly path matters: these are not claims about every intervening year, and a percentage change is not the same as a change in tonnes.</p>
  <div class="pair">
    <div>
      ${svgDualLine(seriesByCountry(yearly, "Hong Kong"), "Hong Kong, 2015–2024, million tonnes", { width: 440, height: 260 })}
      <p class="note">Territorial ${formatMt(hk.territorial_2015)} → ${formatMt(hk.territorial_2024)} Mt (${formatPct(hk.territorial_change_pct)}). Consumption-based ${formatMt(hk.consumption_2015)} → ${formatMt(hk.consumption_2024)} Mt (${formatPct(hk.consumption_change_pct)}).</p>
    </div>
    <div>
      ${svgDualLine(seriesByCountry(yearly, "Thailand"), "Thailand, 2015–2024, million tonnes", { width: 440, height: 260 })}
      <p class="note">Territorial ${formatMt(th.territorial_2015)} → ${formatMt(th.territorial_2024)} Mt (${formatPct(th.territorial_change_pct)}). Consumption-based ${formatMt(th.consumption_2015)} → ${formatMt(th.consumption_2024)} Mt (${formatPct(th.consumption_change_pct)}). Thailand’s consumption-based rise is larger in tonnes than Hong Kong’s, even though the percentage is smaller.</p>
    </div>
  </div>
  <div class="pair">
    ${svgLevelBars(hk, "Hong Kong, 2015 and 2024 levels, million tonnes")}
    ${svgLevelBars(th, "Thailand, 2015 and 2024 levels, million tonnes")}
  </div>

  <h2>Where the two definitions disagree on direction</h2>
  <p>For places with a three-letter ISO code, both metrics in 2015 and 2024, and at least 5 Mt of territorial emissions in 2015, the query returns <strong>${opposite.length}</strong> places whose territorial and consumption-based changes have opposite signs. The charts do not put all ${opposite.length} on one scale.</p>
  <ul>
    <li><strong>Laos is shown on its own.</strong> Its territorial change is ${formatPct(laos.territorial_change_pct)} and its consumption-based change is ${formatPct(laos.consumption_change_pct)}. If that territorial figure set the scale, every other bar would be flattened.</li>
    <li><strong>The main bar chart includes ${groups.material.length} places</strong> where both percentages move by at least ${DISPLAY.materialBothPct} points, and neither exceeds ${DISPLAY.extremePct} points. Hong Kong and Thailand are in this group, and they are highlighted.</li>
    <li><strong>The remaining ${groups.modest.length} places</strong> also have opposite signs, but at least one of the two percentages is smaller than ${DISPLAY.materialBothPct} points. Mexico, Lithuania, and South Africa are in this group: the sign flips, but both series are almost unchanged. They have a separate chart, on its own scale.</li>
  </ul>
  <p class="note">The ${DISPLAY.materialBothPct}-point cutoff is a display rule so the clearer cases stay readable. It is not a test of statistical significance. Every one of the ${opposite.length} rows remains in a table below.</p>

  ${svgScatter(
    [...groups.material, ...groups.modest],
    laos,
    "2015–2024 percent change for every opposite-sign place except Laos, which is off this scale"
  )}

  <h3>Clearer opposite trends</h3>
  <p>These ${groups.material.length} places are the ones in which both definitions move by at least ${DISPLAY.materialBothPct} percent. The scale is set by this group alone.</p>
  ${svgPairedBars(
    groups.material,
    "2015–2024 percent change, places where both definitions move by at least 3 points"
  )}
  ${changeTable(groups.material)}

  <h3>Laos, shown separately</h3>
  <div class="callout">
    <p>Laos (LAO): territorial ${formatMt(laos.territorial_2015)} → ${formatMt(laos.territorial_2024)} Mt (${formatPct(laos.territorial_change_pct)}); consumption-based ${formatMt(laos.consumption_2015)} → ${formatMt(laos.consumption_2024)} Mt (${formatPct(laos.consumption_change_pct)}). The yearly path is in the selector below. This page does not explain why the series moved.</p>
  </div>

  <h3>Smaller or one-sided sign flips</h3>
  <p>These ${groups.modest.length} places meet the opposite-sign query, but at least one percentage is under ${DISPLAY.materialBothPct} points. South Korea is the largest territorial emitter in the full opposite-sign list; its consumption-based series ends only ${formatPct(kr.consumption_change_pct)} above 2015 after a mid-period peak, so the yearly path is the fairer reading. Mexico, Lithuania, and South Africa are almost unchanged on both series.</p>
  ${svgPairedBars(
    groups.modest,
    "2015–2024 percent change, opposite-sign places where at least one definition moves by less than 3 points (own scale)"
  )}
  ${changeTable(groups.modest)}

  <h2>Yearly path for any place in the list</h2>
  <p>Choose a place to see the 2015–2024 path and the 2015 vs 2024 levels in million tonnes. The default is Hong Kong. This uses the same queried yearly rows as the charts above.</p>
  <div class="place-btns" role="group" aria-label="Choose a place">${placeButtons(selectable, "Hong Kong")}</div>
  <div id="path-panels">${pathPanels}</div>

  <h2>This does not happen everywhere</h2>
  <p>Many large emitters move in the same direction under both definitions in this window. The next table lists the twelve largest 2015 territorial emitters (at least 50 Mt) whose 2015–2024 changes have the same sign. China, the United States, India, Japan, Germany, and the United Kingdom are in this group.</p>
  ${changeTable(sameDirection)}

  <h2>SQL that produced these tables</h2>
  <p>AVA <code>query</code> runs this SQL as written on the DuckDB table <code>data</code>. It does not rewrite the statement from a semantic file. The ${DISPLAY.materialBothPct}-point and ${DISPLAY.extremePct}-point grouping is applied after the opposite-sign query, in the page generator, so you can still inspect every returned row.</p>
  <h3>Coverage</h3>
  <pre>${escapeHtml(sql.coverage)}</pre>
  <h3>Opposite-sign endpoint changes</h3>
  <pre>${escapeHtml(sql.opposite)}</pre>
  <h3>Yearly series for those places</h3>
  <pre>${escapeHtml(sql.yearly)}</pre>
  <h3>Large same-direction emitters</h3>
  <pre>${escapeHtml(sql.sameDirection)}</pre>

  <h2>License and citation</h2>
  <p>Our World in Data collects and republishes this dataset; it is not the original producer. OWID’s own processing is available under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. The licenses of the original sources still apply.</p>
  <p>The <code>co2</code> and <code>consumption_co2</code> series used here come from the Global Carbon Budget (2026) of the Global Carbon Project. The underlying fossil CO₂ dataset, <em>The Global Carbon Project’s fossil CO2 emissions dataset (2026v11)</em> by Andrew, R. M., &amp; Peters, G. P. (2026), is published on Zenodo under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> at <a href="https://doi.org/10.5281/zenodo.23667912">doi:10.5281/zenodo.23667912</a>.</p>
  <p>Cite both Our World in Data and the Global Carbon Project, as OWID requests. OWID’s catalog citation line is: “Global Carbon Budget (2026) and other sources – with major processing by Our World in Data.”</p>

  <h2>What this is not</h2>
  <ul>
    <li>It is not a forecast, and it is not an attribution of policy, trade, or energy-mix causes.</li>
    <li>It does not use land-use change emissions, and it does not include international aviation or shipping in country rows.</li>
    <li>Natural-language commands such as <code>analyze</code> still need a model key; this demo does not run them.</li>
  </ul>
</main>
<script>
(() => {
  const buttons = [...document.querySelectorAll(".place-btn")];
  const panels = [...document.querySelectorAll(".path-panel")];
  const selectPlace = (name) => {
    for (const button of buttons) {
      const on = button.dataset.place === name;
      button.classList.toggle("is-selected", on);
      button.setAttribute("aria-pressed", on ? "true" : "false");
    }
    for (const panel of panels) {
      panel.hidden = panel.dataset.path !== name;
    }
    const active = document.querySelector(".path-panel:not([hidden])");
    if (active) active.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  for (const button of buttons) {
    button.addEventListener("click", () => selectPlace(button.dataset.place));
  }
  for (const row of document.querySelectorAll("[data-place]")) {
    row.addEventListener("click", () => {
      const name = row.dataset.place;
      if (buttons.some((button) => button.dataset.place === name)) {
        selectPlace(name);
      }
    });
  }
})();
</script>
</body>
</html>
`;
}

async function serveSite() {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const requested = url.pathname === "/" ? "/index.html" : url.pathname;
    const filePath = path.join(siteDir, path.normalize(requested).replace(/^[/\\]+/, ""));
    if (!filePath.startsWith(siteDir)) {
      res.writeHead(403).end("Forbidden");
      return;
    }
    try {
      const body = await readFile(filePath);
      const type = filePath.endsWith(".html")
        ? "text/html; charset=utf-8"
        : filePath.endsWith(".json")
          ? "application/json; charset=utf-8"
          : "application/octet-stream";
      res.writeHead(200, { "Content-Type": type }).end(body);
    } catch {
      res.writeHead(404).end("Not found");
    }
  });
  await new Promise((resolve, reject) => {
    server.listen(PORT, "127.0.0.1", (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  console.log(`Serving the report at http://127.0.0.1:${PORT}/`);
  console.log("Press Ctrl+C to stop.");
}

async function main() {
  const noServe = process.argv.includes("--no-serve");
  await ensureDataset();

  const sql = {
    coverage: await loadSql("query-coverage.sql"),
    opposite: await loadSql("query-opposite-trends.sql"),
    sameDirection: await loadSql("query-large-same-direction.sql"),
  };

  const ava = new AVA({ llm: { model: "unused-local-query-only" } });
  try {
    await ava.source({ type: "csv-file", options: { path: csvPath } });
    const coverage = (await ava.query(sql.coverage)).data;
    const opposite = (await ava.query(sql.opposite, { maxRows: 1000 })).data;
    const sameDirection = (await ava.query(sql.sameDirection, { maxRows: 1000 })).data;
    sql.yearly = yearlySqlFor(opposite.map((row) => row.country));
    const yearly = (await ava.query(sql.yearly, { maxRows: 1000 })).data;

    const coverageRow = coverage[0];
    if (num(coverageRow.row_count) !== DATASET.expectedRows) {
      throw new Error(
        `Row count was ${coverageRow.row_count}, expected ${DATASET.expectedRows}`
      );
    }

    const groups = groupOpposite(opposite);
    const hk = rowByCountry(opposite, "Hong Kong");
    const th = rowByCountry(opposite, "Thailand");
    const kr = rowByCountry(opposite, "South Korea");
    if (!hk || !th || !kr) {
      throw new Error("Expected Hong Kong, Thailand, and South Korea in the opposite-sign list.");
    }
    assertClose("Hong Kong territorial 2015", hk.territorial_2015, 42.40352, 0.02);
    assertClose("Hong Kong territorial 2024", hk.territorial_2024, 32.249245, 0.02);
    assertClose("Hong Kong consumption 2015", hk.consumption_2015, 111.47263, 0.05);
    assertClose("Hong Kong consumption 2024", hk.consumption_2024, 147.77808, 0.05);
    assertClose("Thailand territorial 2015", th.territorial_2015, 273.0055, 0.05);
    assertClose("Thailand territorial 2024", th.territorial_2024, 264.19852, 0.05);
    assertClose("Thailand consumption 2015", th.consumption_2015, 271.40903, 0.05);
    assertClose("Thailand consumption 2024", th.consumption_2024, 308.19357, 0.05);
    if (!(num(hk.territorial_change_pct) < 0 && num(hk.consumption_change_pct) > 0)) {
      throw new Error("Hong Kong did not show opposite signs.");
    }
    if (!(num(th.territorial_change_pct) < 0 && num(th.consumption_change_pct) > 0)) {
      throw new Error("Thailand did not show opposite signs.");
    }
    if (opposite.length !== 19) {
      throw new Error(`Expected 19 opposite-sign places, got ${opposite.length}`);
    }
    if (groups.extreme.length !== 1 || groups.extreme[0].country !== "Laos") {
      throw new Error(`Expected Laos as the only extreme row, got ${groups.extreme.map((r) => r.country).join(", ")}`);
    }
    if (!rowByCountry(groups.material, "Hong Kong") || !rowByCountry(groups.material, "Thailand")) {
      throw new Error("Hong Kong and Thailand must appear on the main material chart.");
    }
    for (const name of ["Mexico", "Lithuania", "South Africa", "Laos"]) {
      if (rowByCountry(groups.material, name)) {
        throw new Error(`${name} should not be on the main material chart.`);
      }
    }
    for (const name of ["Mexico", "Lithuania", "South Africa"]) {
      if (!rowByCountry(groups.modest, name)) {
        throw new Error(`${name} should be in the modest/one-sided group.`);
      }
    }
    if (groups.extreme.length + groups.material.length + groups.modest.length !== opposite.length) {
      throw new Error("Display groups do not partition the opposite-sign list.");
    }
    if (yearly.length !== opposite.length * 10) {
      throw new Error(`Expected ${opposite.length * 10} yearly rows, got ${yearly.length}`);
    }

    await mkdir(siteDir, { recursive: true });
    const html = buildReport({ coverage, opposite, yearly, sameDirection, sql, groups });
    const reportPath = path.join(siteDir, "index.html");
    await writeFile(reportPath, html);
    await writeFile(
      path.join(siteDir, "results.json"),
      JSON.stringify(
        {
          coverage,
          opposite,
          groups: {
            extreme: groups.extreme.map((row) => row.country),
            material: groups.material.map((row) => row.country),
            modest: groups.modest.map((row) => row.country),
          },
          displayRules: DISPLAY,
          yearly,
          sameDirection,
        },
        null,
        2
      )
    );

    console.log(`Verified ${DATASET.expectedRows} rows.`);
    console.log(`Opposite-sign places: ${opposite.length} (extreme ${groups.extreme.length}, material ${groups.material.length}, modest ${groups.modest.length}).`);
    console.log(
      `Hong Kong: territorial ${formatMt(hk.territorial_2015)} → ${formatMt(hk.territorial_2024)} Mt (${formatPct(hk.territorial_change_pct)}); consumption ${formatMt(hk.consumption_2015)} → ${formatMt(hk.consumption_2024)} Mt (${formatPct(hk.consumption_change_pct)})`
    );
    console.log(
      `Thailand: territorial ${formatMt(th.territorial_2015)} → ${formatMt(th.territorial_2024)} Mt (${formatPct(th.territorial_change_pct)}); consumption ${formatMt(th.consumption_2015)} → ${formatMt(th.consumption_2024)} Mt (${formatPct(th.consumption_change_pct)})`
    );
    console.log(`Wrote ${reportPath}`);

    if (noServe) return;
    await serveSite();
  } finally {
    await ava.dispose();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
