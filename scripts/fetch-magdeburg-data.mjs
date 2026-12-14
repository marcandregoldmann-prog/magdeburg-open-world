#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(ROOT, 'public/data/magdeburg_world.json');
const CACHE_DIR = path.join(ROOT, 'scripts/.cache');

const ORIGIN = { lat: 52.1246, lon: 11.6345 };
const ELBE_DATUM_ASL = 41.0;
const WORLD_BOUNDS = {
  minLat: 52.1085,
  maxLat: 52.1420,
  minLon: 11.6080,
  maxLon: 11.6710,
};

const METERS_PER_DEG_LAT = 111260.0;
const METERS_PER_DEG_LON = 111320.0 * Math.cos((ORIGIN.lat * Math.PI) / 180);

function latLonToLocal(lat, lon) {
  return [
    Math.round((lon - ORIGIN.lon) * METERS_PER_DEG_LON * 10) / 10,
    Math.round(-(lat - ORIGIN.lat) * METERS_PER_DEG_LAT * 10) / 10,
  ];
}

const WORLD_MIN = latLonToLocal(WORLD_BOUNDS.maxLat, WORLD_BOUNDS.minLon);
const WORLD_MAX = latLonToLocal(WORLD_BOUNDS.minLat, WORLD_BOUNDS.maxLon);
const CLIP_RECT = {
  minX: Math.min(WORLD_MIN[0], WORLD_MAX[0]),
  maxX: Math.max(WORLD_MIN[0], WORLD_MAX[0]),
  minZ: Math.min(WORLD_MIN[1], WORLD_MAX[1]),
  maxZ: Math.max(WORLD_MIN[1], WORLD_MAX[1]),
};

const OVERPASS_URL = 'https://overpass.openstreetmap.fr/api/interpreter';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withCache(name, fn) {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  const cachePath = path.join(CACHE_DIR, `${name}.json`);
  try {
    const raw = await fs.readFile(cachePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) ? parsed.length > 0 : parsed && Object.keys(parsed).length > 0) {
      console.log(`  [Cache] Loaded ${name}`);
      return parsed;
    }
  } catch {
    // cache miss
  }
  const data = await fn();
  await fs.writeFile(cachePath, JSON.stringify(data), 'utf8');
  return data;
}

async function queryOverpassCached(cacheKey, ql) {
  return withCache(cacheKey, async () => {
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        console.log(`  [Overpass] Querying ${cacheKey} (attempt ${attempt + 1})...`);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 75000);
        const res = await fetch(OVERPASS_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'User-Agent': 'MagdeburgOpenWorld/1.0 (3D WebGL City Engine)',
          },
          body: new URLSearchParams({ data: ql }).toString(),
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (res.status === 429 || res.status === 504 || res.status === 503) {
          throw new Error(`HTTP ${res.status}`);
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const text = await res.text();
        if (!text.trim().startsWith('{')) {
          throw new Error(`Non-JSON response: ${text.slice(0, 120)}`);
        }
        const json = JSON.parse(text);
        if (Array.isArray(json.elements)) {
          return json.elements;
        }
        throw new Error('Missing elements array');
      } catch (err) {
        const waitMs = err.message.includes('429') ? 14000 : 5000 * (attempt + 1);
        console.warn(`  [Overpass] ${cacheKey} failed: ${err.message}; waiting ${waitMs}ms...`);
        await sleep(waitMs);
      }
    }
    throw new Error(`All Overpass attempts failed for ${cacheKey}`);
  });
}

function coordsEqual(a, b, eps = 0.05) {
  return Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps;
}

function signedArea(ring) {
  let area = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const [x1, z1] = ring[i];
    const [x2, z2] = ring[(i + 1) % n];
    area += x1 * z2 - x2 * z1;
  }
  return area * 0.5;
}

function cleanRing(pts, desiredCCW = true) {
  if (!pts || pts.length < 3) return null;
  const out = [];
  for (const p of pts) {
    if (out.length === 0 || !coordsEqual(out[out.length - 1], p)) {
      out.push(p);
    }
  }
  if (out.length > 2 && coordsEqual(out[0], out[out.length - 1])) {
    out.pop();
  }
  if (out.length < 3) return null;
  const area = signedArea(out);
  if (Math.abs(area) < 4) return null;
  const isCCW = area < 0;
  if (desiredCCW !== isCCW) {
    out.reverse();
  }
  return out;
}

function stitchWayGeometries(ways) {
  const chains = ways
    .map((w) => (w.geometry || []).map((g) => latLonToLocal(g.lat, g.lon)))
    .filter((pts) => pts.length >= 2);
  const rings = [];
  while (chains.length > 0) {
    let current = chains.shift().slice();
    let changed = true;
    while (changed && !coordsEqual(current[0], current[current.length - 1], 0.25)) {
      changed = false;
      const tail = current[current.length - 1];
      for (let i = 0; i < chains.length; i++) {
        const cand = chains[i];
        if (coordsEqual(tail, cand[0], 0.25)) {
          current = current.concat(cand.slice(1));
          chains.splice(i, 1);
          changed = true;
          break;
        } else if (coordsEqual(tail, cand[cand.length - 1], 0.25)) {
          const rev = cand.slice().reverse();
          current = current.concat(rev.slice(1));
          chains.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
    const cleaned = cleanRing(current, true);
    if (cleaned) rings.push(cleaned);
  }
  return rings;
}

function clipPolygonToRect(ring, rect) {
  const edges = [
    { inside: (p) => p[0] >= rect.minX, intersect: (a, b) => [rect.minX, a[1] + ((b[1] - a[1]) * (rect.minX - a[0])) / (b[0] - a[0])] },
    { inside: (p) => p[0] <= rect.maxX, intersect: (a, b) => [rect.maxX, a[1] + ((b[1] - a[1]) * (rect.maxX - a[0])) / (b[0] - a[0])] },
    { inside: (p) => p[1] >= rect.minZ, intersect: (a, b) => [a[0] + ((b[0] - a[0]) * (rect.minZ - a[1])) / (b[1] - a[1]), rect.minZ] },
    { inside: (p) => p[1] <= rect.maxZ, intersect: (a, b) => [a[0] + ((b[0] - a[0]) * (rect.maxZ - a[1])) / (b[1] - a[1]), rect.maxZ] },
  ];
  let output = ring;
  for (const edge of edges) {
    if (output.length < 3) return null;
    const input = output;
    output = [];
    let s = input[input.length - 1];
    for (const e of input) {
      const eIn = edge.inside(e);
      const sIn = edge.inside(s);
      if (eIn) {
        if (!sIn) {
          const inter = edge.intersect(s, e);
          output.push([Math.round(inter[0] * 10) / 10, Math.round(inter[1] * 10) / 10]);
        }
        output.push(e);
      } else if (sIn) {
        const inter = edge.intersect(s, e);
        output.push([Math.round(inter[0] * 10) / 10, Math.round(inter[1] * 10) / 10]);
      }
      s = e;
    }
  }
  return cleanRing(output, true);
}

function polygonCentroid(ring) {
  let sx = 0;
  let sz = 0;
  for (const p of ring) {
    sx += p[0];
    sz += p[1];
  }
  return [sx / ring.length, sz / ring.length];
}

function classifyDistrictStyle(x, z, tags) {
  const lon = ORIGIN.lon + x / METERS_PER_DEG_LON;
  const lat = ORIGIN.lat - z / METERS_PER_DEG_LAT;
  const bType = (tags.building || '').toLowerCase();
  if (bType === 'industrial' || bType === 'warehouse' || bType === 'factory') {
    return 2;
  }
  if (lon >= 11.617 && lon <= 11.6215) return 4;
  if (lat < 52.1168 && lon <= 11.638) return 2;
  if (lon > 11.638 && lat < 52.135) return 3;
  const dxH = x + 438;
  const dzH = z - 395;
  if (dxH * dxH + dzH * dzH < 520 * 520 || lon < 11.6225) {
    return 1;
  }
  if (lat >= 52.120 && lat <= 52.126 && lon >= 11.629 && lon <= 11.639) {
    return 1;
  }
  return 0;
}

const ROOF_MAP = {
  flat: 0,
  gabled: 1,
  hipped: 2,
  half_hipped: 2,
  'half-hipped': 2,
  mansard: 3,
  gambrel: 3,
  pyramidal: 4,
  skillion: 5,
  round: 1,
};

function parseNumber(val) {
  if (!val) return NaN;
  const m = String(val).replace(',', '.').match(/[\d.]+/);
  return m ? parseFloat(m[0]) : NaN;
}

function estimateBuildingHeight(tags, style, area, id) {
  const explicitH = parseNumber(tags.height);
  if (!Number.isNaN(explicitH) && explicitH >= 2.4 && explicitH <= 180) {
    return Math.round(explicitH * 10) / 10;
  }
  const levels = parseNumber(tags['building:levels']);
  const roofLevels = parseNumber(tags['roof:levels']);
  if (!Number.isNaN(levels) && levels >= 1 && levels <= 45) {
    const rH = !Number.isNaN(roofLevels) ? roofLevels * 2.2 : 1.8;
    const floorH = style === 1 ? 3.55 : style === 2 ? 3.8 : 3.25;
    return Math.round((levels * floorH + rH) * 10) / 10;
  }
  const b = (tags.building || '').toLowerCase();
  const hRand = ((id * 2654435761) >>> 0) / 4294967296;
  if (b === 'cathedral') return 44;
  if (b === 'church' || b === 'chapel') return 26;
  if (b === 'garage' || b === 'garages' || b === 'shed' || b === 'hut' || b === 'kiosk') return 3.3;
  if (b === 'industrial' || b === 'warehouse') return 9.5 + Math.round(hRand * 5);
  if (b === 'commercial' || b === 'retail' || b === 'office' || b === 'public') return 14 + Math.round(hRand * 8);
  if (b === 'apartments' || b === 'residential') {
    if (style === 1) return 16.5 + Math.round(hRand * 4);
    return 13.5 + Math.round(hRand * 7);
  }
  if (b === 'house' || b === 'detached' || b === 'semidetached_house') {
    return 8.5 + Math.round(hRand * 3.5);
  }
  if (area < 45) return 3.8;
  if (style === 1) return 15.5 + Math.round(hRand * 4);
  if (style === 2) return 11.0 + Math.round(hRand * 4.5);
  if (style === 0) return 13.5 + Math.round(hRand * 7.5);
  return 10.5 + Math.round(hRand * 4.5);
}

function inferRoofShape(tags, style, height, area, id) {
  const raw = (tags['roof:shape'] || '').toLowerCase().trim();
  if (raw && raw in ROOF_MAP) return ROOF_MAP[raw];
  const b = (tags.building || '').toLowerCase();
  if (height < 4.5 || b === 'garage' || b === 'garages') return 0;
  if (b === 'cathedral' || b === 'church') return 1;
  const r = ((id * 1103515245 + 12345) >>> 16) & 0xff;
  if (style === 1) return r < 110 ? 3 : r < 195 ? 2 : 1;
  if (style === 2) return r < 130 ? 1 : 0;
  if (style === 0) {
    if (area > 900) return r < 150 ? 0 : 1;
    return r < 110 ? 0 : r < 200 ? 1 : 2;
  }
  return r < 120 ? 0 : 1;
}

function parseHexColor(col) {
  if (!col) return undefined;
  const s = String(col).trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) {
    return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  }
  const NAMED = {
    white: '#eae6de',
    beige: '#dfd1b6',
    yellow: '#e3c77c',
    ochre: '#d4a65a',
    brown: '#8b684e',
    red: '#a34a3a',
    brick: '#94483a',
    pink: '#e5958e',
    grey: '#a2a4a6',
    gray: '#a2a4a6',
    lightgrey: '#c6c6c4',
    darkgrey: '#67696c',
    sandstone: '#d3be94',
  };
  return NAMED[s];
}

const HIGHWAY_CLASSES = {
  motorway: { c: 0, w: 12.5 },
  motorway_link: { c: 0, w: 7.5 },
  trunk: { c: 0, w: 11.5 },
  trunk_link: { c: 0, w: 7.0 },
  primary: { c: 1, w: 10.5 },
  primary_link: { c: 1, w: 7.0 },
  secondary: { c: 2, w: 8.6 },
  secondary_link: { c: 2, w: 6.5 },
  tertiary: { c: 3, w: 7.4 },
  tertiary_link: { c: 3, w: 6.0 },
  residential: { c: 4, w: 6.0 },
  living_street: { c: 4, w: 5.2 },
  unclassified: { c: 4, w: 5.6 },
  service: { c: 5, w: 4.2 },
  pedestrian: { c: 6, w: 6.5 },
  footway: { c: 7, w: 2.6 },
  cycleway: { c: 7, w: 2.4 },
  path: { c: 7, w: 2.2 },
};

function lineLength(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  return len;
}

function simplifyPolyline(pts, tolerance = 0.6) {
  if (pts.length <= 2) return pts;
  const out = [pts[0]];
  let last = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= tolerance) {
      out.push(p);
      last = p;
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

async function fetchElevationGrid(cacheKey, bounds, cols, rows) {
  return withCache(cacheKey, async () => {
    console.log(`Fetching EU-DEM 25m elevation grid ${cacheKey} (${cols}x${rows})...`);
    const lats = [];
    const lons = [];
    for (let r = 0; r < rows; r++) {
      const tLat = r / (rows - 1);
      const lat = bounds.maxLat - tLat * (bounds.maxLat - bounds.minLat);
      for (let c = 0; c < cols; c++) {
        const tLon = c / (cols - 1);
        const lon = bounds.minLon + tLon * (bounds.maxLon - bounds.minLon);
        lats.push(lat.toFixed(5));
        lons.push(lon.toFixed(5));
      }
    }
    const elevations = new Array(lats.length).fill(52 - ELBE_DATUM_ASL);
    const batchSize = 95;
    for (let i = 0; i < lats.length; i += batchSize) {
      const latBatch = lats.slice(i, i + batchSize);
      const lonBatch = lons.slice(i, i + batchSize);
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          if (attempt < 2) {
            const locs = latBatch.map((la, k) => `${la},${lonBatch[k]}`).join('|');
            const res = await fetch(`https://api.opentopodata.org/v1/eudem25m?locations=${locs}`);
            if (!res.ok) throw new Error(`EU-DEM HTTP ${res.status}`);
            const data = await res.json();
            if (!Array.isArray(data.results) || data.results.length !== latBatch.length) {
              throw new Error('Invalid EU-DEM payload');
            }
            for (let k = 0; k < data.results.length; k++) {
              const val = Number(data.results[k]?.elevation);
              elevations[i + k] = Number.isFinite(val)
                ? Math.round((val - ELBE_DATUM_ASL) * 10) / 10
                : 11.0;
            }
            break;
          } else {
            const res = await fetch(
              `https://api.open-meteo.com/v1/elevation?latitude=${latBatch.join(',')}&longitude=${lonBatch.join(',')}`
            );
            if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
            const data = await res.json();
            if (!Array.isArray(data.elevation)) throw new Error('Invalid Open-Meteo payload');
            for (let k = 0; k < data.elevation.length; k++) {
              const val = Number(data.elevation[k]);
              elevations[i + k] = Number.isFinite(val)
                ? Math.round((val - ELBE_DATUM_ASL) * 10) / 10
                : 11.0;
            }
            break;
          }
        } catch (err) {
          console.warn(`  [DEM] ${cacheKey} batch ${i} attempt ${attempt + 1} failed: ${err.message}`);
          await sleep(1800 * (attempt + 1));
        }
      }
      await sleep(1150);
    }
    const tl = latLonToLocal(bounds.maxLat, bounds.minLon);
    const br = latLonToLocal(bounds.minLat, bounds.maxLat);
    return {
      minX: tl[0],
      maxX: br[0],
      minZ: tl[1],
      maxZ: br[1],
      cols,
      rows,
      values: elevations,
    };
  });
}

async function main() {
  console.log('=== Fetching 1:1 Magdeburg OSM + EU-DEM World Data (4 batched Overpass queries) ===');
  const midLon = +((WORLD_BOUNDS.minLon + WORLD_BOUNDS.maxLon) / 2).toFixed(5);
  const bboxWest = `${WORLD_BOUNDS.minLat},${WORLD_BOUNDS.minLon},${WORLD_BOUNDS.maxLat},${midLon}`;
  const bboxEast = `${WORLD_BOUNDS.minLat},${midLon},${WORLD_BOUNDS.maxLat},${WORLD_BOUNDS.maxLon}`;
  const fullBbox = `${WORLD_BOUNDS.minLat},${WORLD_BOUNDS.minLon},${WORLD_BOUNDS.maxLat},${WORLD_BOUNDS.maxLon}`;

  // 1. Buildings (2 halves)
  const bElsWest = await queryOverpassCached(
    'raw_buildings_west',
    `[out:json][timeout:60];(way["building"](${bboxWest});relation["building"](${bboxWest}););out geom;`
  );
  await sleep(3000);
  const bElsEast = await queryOverpassCached(
    'raw_buildings_east',
    `[out:json][timeout:60];(way["building"](${bboxEast});relation["building"](${bboxEast}););out geom;`
  );
  await sleep(3000);

  // 2. Roads + MVB Trams (single combined query)
  const rtEls = await queryOverpassCached(
    'raw_roads_trams',
    `[out:json][timeout:60];(way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|residential|living_street|unclassified|service|pedestrian|footway|cycleway|path)$"](${fullBbox});way["railway"="tram"](${fullBbox}););out geom;`
  );
  await sleep(3000);

  // 3. Waters + Parks + Trees + Traffic Signals (single combined query)
  const envEls = await queryOverpassCached(
    'raw_env_features',
    `[out:json][timeout:60];(
      way["natural"="water"](${fullBbox});
      relation["natural"="water"](${fullBbox});
      way["waterway"~"^(riverbank|river|canal)$"](${fullBbox});
      relation["waterway"="riverbank"](${fullBbox});
      way["leisure"="park"](${fullBbox});
      way["landuse"~"^(forest|grass|meadow|recreation_ground)$"](${fullBbox});
      node["natural"="tree"](${fullBbox});
      node["highway"="traffic_signals"](${fullBbox});
    );out geom;`
  );

  // Parse Buildings
  const buildingMap = new Map();
  for (const el of [...bElsWest, ...bElsEast]) {
    buildingMap.set(`${el.type}_${el.id}`, el);
  }
  const buildings = [];
  for (const el of buildingMap.values()) {
    const tags = el.tags || {};
    let outerRings = [];
    let holeRings = [];
    if (el.type === 'way' && Array.isArray(el.geometry)) {
      const r = cleanRing(el.geometry.map((g) => latLonToLocal(g.lat, g.lon)), true);
      if (r) outerRings.push(r);
    } else if (el.type === 'relation' && Array.isArray(el.members)) {
      const outerWays = el.members.filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry);
      const innerWays = el.members.filter((m) => m.type === 'way' && m.role === 'inner' && m.geometry);
      outerRings = stitchWayGeometries(outerWays);
      holeRings = stitchWayGeometries(innerWays);
    }
    for (const ring of outerRings) {
      const area = Math.abs(signedArea(ring));
      if (area < 6 || area > 120000) continue;
      const [cx, cz] = polygonCentroid(ring);
      if (cx < CLIP_RECT.minX - 60 || cx > CLIP_RECT.maxX + 60 || cz < CLIP_RECT.minZ - 60 || cz > CLIP_RECT.maxZ + 60) {
        continue;
      }
      const style = classifyDistrictStyle(cx, cz, tags);
      const height = estimateBuildingHeight(tags, style, area, el.id);
      const roof = inferRoofShape(tags, style, height, area, el.id);
      const minH = parseNumber(tags.min_height);
      const entry = { id: el.id, p: ring, h: height, r: roof, s: style };
      if (holeRings.length > 0 && outerRings.length === 1) {
        entry.ho = holeRings.map((hr) => hr.slice().reverse());
      }
      const bCol = parseHexColor(tags['building:colour']);
      const rCol = parseHexColor(tags['roof:colour']);
      if (bCol) entry.bc = bCol;
      if (rCol) entry.rc = rCol;
      if (!Number.isNaN(minH) && minH > 0.5 && minH < height - 1) entry.mh = Math.round(minH * 10) / 10;
      if (tags.name && (height >= 16 || tags.tourism || tags.amenity === 'place_of_worship')) entry.n = tags.name;
      buildings.push(entry);
    }
  }

  // Parse Roads & Trams
  const roads = [];
  const trams = [];
  for (const el of rtEls) {
    const tags = el.tags || {};
    if (tags.railway === 'tram' && Array.isArray(el.geometry) && el.geometry.length >= 2) {
      trams.push({
        pts: simplifyPolyline(el.geometry.map((g) => latLonToLocal(g.lat, g.lon)), 0.6),
        br: tags.bridge && tags.bridge !== 'no' ? 1 : 0,
        ly: parseInt(tags.layer || '0', 10) || 0,
      });
      continue;
    }
    const hw = tags.highway;
    const spec = HIGHWAY_CLASSES[hw];
    if (!spec || !Array.isArray(el.geometry)) continue;
    if (hw === 'service' && (tags.service === 'parking_aisle' || tags.service === 'driveway')) continue;
    const pts = simplifyPolyline(el.geometry.map((g) => latLonToLocal(g.lat, g.lon)), 0.7);
    if (pts.length < 2) continue;
    if (spec.c === 7 && lineLength(pts) < 18 && !tags.name) continue;
    const lanes = parseNumber(tags.lanes);
    const explicitW = parseNumber(tags.width);
    let w = spec.w;
    if (!Number.isNaN(explicitW) && explicitW >= 1.5 && explicitW <= 30) w = explicitW;
    else if (!Number.isNaN(lanes) && lanes >= 1 && lanes <= 6) w = Math.max(spec.w, lanes * 3.3 + 0.8);
    const isBridge = tags.bridge && tags.bridge !== 'no' ? 1 : 0;
    const layer = parseInt(tags.layer || '0', 10) || (isBridge ? 1 : 0);
    if (tags.tunnel && tags.tunnel !== 'no' && layer < 0) continue;
    const roadObj = { pts, c: spec.c, w: Math.round(w * 10) / 10, br: isBridge, ly: layer };
    if (tags.name && spec.c <= 4) roadObj.n = tags.name;
    roads.push(roadObj);
  }

  // Parse Waters, Parks, Trees & Signals
  const waters = [];
  const riverLines = [];
  const parks = [];
  const treeGrid = new Set();
  const trees = [];
  const signals = [];

  for (const el of envEls) {
    const tags = el.tags || {};
    if (el.type === 'node') {
      const [x, z] = latLonToLocal(el.lat, el.lon);
      if (x < CLIP_RECT.minX || x > CLIP_RECT.maxX || z < CLIP_RECT.minZ || z > CLIP_RECT.maxZ) continue;
      if (tags.natural === 'tree') {
        const key = `${Math.round(x / 4.5)}_${Math.round(z / 4.5)}`;
        if (!treeGrid.has(key)) {
          treeGrid.add(key);
          trees.push(x, z);
        }
      } else if (tags.highway === 'traffic_signals') {
        signals.push(x, z);
      }
      continue;
    }

    if (tags.waterway === 'river' || tags.waterway === 'canal') {
      if (Array.isArray(el.geometry) && el.geometry.length >= 2) {
        const name = (tags.name || '').toLowerCase();
        const width = name.includes('alte elbe') ? 74 : name.includes('elbe') ? 142 : 42;
        riverLines.push({
          pts: simplifyPolyline(el.geometry.map((g) => latLonToLocal(g.lat, g.lon)), 2.0),
          w: width,
        });
      }
      continue;
    }

    if (tags.natural === 'water' || tags.waterway === 'riverbank') {
      let outers = [];
      let inners = [];
      if (el.type === 'way' && Array.isArray(el.geometry)) {
        const r = cleanRing(el.geometry.map((g) => latLonToLocal(g.lat, g.lon)), true);
        if (r) outers.push(r);
      } else if (el.type === 'relation' && Array.isArray(el.members)) {
        outers = stitchWayGeometries(el.members.filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry));
        inners = stitchWayGeometries(el.members.filter((m) => m.type === 'way' && m.role === 'inner' && m.geometry));
      }
      for (const ring of outers) {
        const clipped = clipPolygonToRect(ring, CLIP_RECT);
        if (!clipped) continue;
        const holes = [];
        for (const h of inners) {
          const ch = clipPolygonToRect(h, CLIP_RECT);
          if (ch && Math.abs(signedArea(ch)) > 150) holes.push(ch.slice().reverse());
        }
        waters.push({ p: clipped, h: holes.length ? holes : undefined });
      }
      continue;
    }

    if (tags.leisure === 'park' || tags.landuse) {
      if (!Array.isArray(el.geometry)) continue;
      const r = cleanRing(el.geometry.map((g) => latLonToLocal(g.lat, g.lon)), true);
      if (!r) continue;
      const clipped = clipPolygonToRect(r, CLIP_RECT);
      if (clipped && Math.abs(signedArea(clipped)) >= 400) parks.push(clipped);
    }
  }

  console.log(`-> Buildings: ${buildings.length}, Roads: ${roads.length}, Trams: ${trams.length}`);
  console.log(`-> Waters: ${waters.length}, RiverLines: ${riverLines.length}, Parks: ${parks.length}`);
  console.log(`-> Trees: ${trees.length / 2}, Signals: ${signals.length / 2}`);

  // 4. EU-DEM 25m Elevation Grids
  const dem = await fetchElevationGrid('dem_coarse', WORLD_BOUNDS, 36, 32);
  const demDetail = await fetchElevationGrid(
    'dem_detail',
    { minLat: 52.1145, maxLat: 52.1335, minLon: 11.6225, maxLon: 11.6465 },
    32,
    28
  );

  const minElev = Math.min(...demDetail.values);
  const maxElev = Math.max(...demDetail.values);
  console.log(`-> EU-DEM ready. Detail range relative to Elbe datum: ${minElev}m .. +${maxElev}m.`);

  const world = {
    meta: {
      origin: ORIGIN,
      elbeDatumAsl: ELBE_DATUM_ASL,
      bounds: CLIP_RECT,
      generatedAt: new Date().toISOString(),
    },
    dem,
    demDetail,
    waters,
    riverLines,
    parks,
    roads,
    trams,
    buildings,
    trees,
    signals,
  };

  await fs.mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  const jsonStr = JSON.stringify(world);
  await fs.writeFile(OUTPUT_PATH, jsonStr, 'utf8');
  const mb = (Buffer.byteLength(jsonStr, 'utf8') / (1024 * 1024)).toFixed(2);
  console.log(`=== Saved ${OUTPUT_PATH} (${mb} MB) ===`);
}

main().catch((err) => {
  console.error('Fatal fetch-magdeburg-data error:', err);
  process.exit(1);
});
