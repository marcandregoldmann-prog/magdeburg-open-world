#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_ASSETS = path.join(ROOT, 'public/assets');

const HDRIS = [
  { out: 'hdri/golden_hour.hdr', slug: 'kloppenheim_06_puresky' },
  { out: 'hdri/daylight.hdr', slug: 'kloofendal_48d_partly_cloudy_puresky' },
  { out: 'hdri/night.hdr', slug: 'dikhololo_night' },
];

const TEXTURES = [
  { id: 'asphalt', slug: 'asphalt_02' },
  { id: 'pavement', slug: 'cobblestone_floor_04' },
  { id: 'plaster', slug: 'beige_wall_001' },
  { id: 'brick', slug: 'brick_4' },
  { id: 'concrete', slug: 'concrete_wall_007' },
  { id: 'roof_tiles', slug: 'clay_roof_tiles_02' },
  { id: 'roof_slate', slug: 'bitumen' },
  { id: 'grass', slug: 'aerial_grass_rock' },
];

async function fileExistsValid(filePath, minBytes = 1024) {
  try {
    const stat = await fs.stat(filePath);
    return stat.size >= minBytes;
  } catch {
    return false;
  }
}

async function downloadFile(url, destPath) {
  if (await fileExistsValid(destPath)) {
    return 'skipped';
  }
  await fs.mkdir(path.dirname(destPath), { recursive: true });
  const res = await fetch(url, {
    headers: { 'User-Agent': 'MagdeburgOpenWorld/1.0' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(destPath, buf);
  return `downloaded (${(buf.length / 1024).toFixed(0)} KB)`;
}

function pickUrl(channelObj) {
  if (!channelObj || typeof channelObj !== 'object') return null;
  const resObj = channelObj['1k'] || channelObj['2k'] || Object.values(channelObj)[0];
  if (!resObj || typeof resObj !== 'object') return null;
  const fmtObj = resObj.jpg || resObj.png || resObj.hdr || Object.values(resObj)[0];
  return fmtObj?.url || null;
}

async function fetchHdri(entry) {
  const dest = path.join(PUBLIC_ASSETS, entry.out);
  if (await fileExistsValid(dest, 10000)) {
    console.log(`  [HDRI] ${entry.out}: cached`);
    return;
  }
  try {
    const metaRes = await fetch(`https://api.polyhaven.com/files/${entry.slug}`);
    if (!metaRes.ok) throw new Error(`API HTTP ${metaRes.status}`);
    const meta = await metaRes.json();
    const url = meta?.hdri?.['1k']?.hdr?.url || meta?.hdri?.['2k']?.hdr?.url;
    if (!url) throw new Error('No 1k/2k HDR URL found');
    const status = await downloadFile(url, dest);
    console.log(`  [HDRI] ${entry.out}: ${status}`);
  } catch (err) {
    console.warn(`  [HDRI] WARN ${entry.out} failed (${err.message}) — runtime fallback will handle.`);
  }
}

async function fetchTextureSet(tex) {
  const baseDir = path.join(PUBLIC_ASSETS, 'textures', tex.id);
  const diffPath = path.join(baseDir, 'diffuse.jpg');
  const norPath = path.join(baseDir, 'normal.jpg');
  const roughPath = path.join(baseDir, 'roughness.jpg');

  if (
    (await fileExistsValid(diffPath)) &&
    (await fileExistsValid(norPath)) &&
    (await fileExistsValid(roughPath))
  ) {
    console.log(`  [TEX] ${tex.id}: cached`);
    return;
  }

  try {
    const metaRes = await fetch(`https://api.polyhaven.com/files/${tex.slug}`);
    if (!metaRes.ok) throw new Error(`API HTTP ${metaRes.status}`);
    const meta = await metaRes.json();

    const diffUrl = pickUrl(meta.Diffuse || meta.diffuse || meta.albedo);
    const norUrl = pickUrl(meta.nor_gl || meta.Normal || meta.nor_dx);
    const roughUrl = pickUrl(meta.Rough || meta.rough || meta.roughness);

    const results = await Promise.all([
      diffUrl ? downloadFile(diffUrl, diffPath) : Promise.resolve('missing'),
      norUrl ? downloadFile(norUrl, norPath) : Promise.resolve('missing'),
      roughUrl ? downloadFile(roughUrl, roughPath) : Promise.resolve('missing'),
    ]);
    console.log(`  [TEX] ${tex.id}: diff=${results[0]}, nor=${results[1]}, rough=${results[2]}`);
  } catch (err) {
    console.warn(`  [TEX] WARN ${tex.id} failed (${err.message}) — procedural PBR fallback available.`);
  }
}

async function copyDirFiles(srcDir, dstDir) {
  await fs.mkdir(dstDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  let count = 0;
  for (const e of entries) {
    if (e.isFile() && e.name !== 'draco_encoder.js') {
      await fs.copyFile(path.join(srcDir, e.name), path.join(dstDir, e.name));
      count++;
    }
  }
  return count;
}

async function main() {
  console.log('=== Fetching CC0 Poly Haven HDRIs & PBR Textures + Local Decoders ===');

  await Promise.all(HDRIS.map(fetchHdri));
  for (const tex of TEXTURES) {
    await fetchTextureSet(tex);
  }

  // Copy Three.js bundled Draco & Basis decoders locally for zero-CDN offline loading
  const threeLibs = path.join(ROOT, 'node_modules/three/examples/jsm/libs');
  const dracoCount = await copyDirFiles(
    path.join(threeLibs, 'draco/gltf'),
    path.join(PUBLIC_ASSETS, 'decoders/draco')
  );
  const basisCount = await copyDirFiles(
    path.join(threeLibs, 'basis'),
    path.join(PUBLIC_ASSETS, 'decoders/basis')
  );
  console.log(`  [DECODERS] Copied ${dracoCount} Draco files and ${basisCount} Basis/KTX2 files.`);
  console.log('=== Asset pipeline complete ===');
}

main().catch((err) => {
  console.error('Asset fetch failed:', err);
  process.exit(1);
});
