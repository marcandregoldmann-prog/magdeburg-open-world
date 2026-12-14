import type { DemGrid, MagdeburgWorldData, WorldRiverLine, WorldWaterPolygon, XZPoint } from './WorldTypes';

interface BBox2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface IndexedWaterPoly extends BBox2D {
  poly: WorldWaterPolygon;
}

interface IndexedParkPoly extends BBox2D {
  ring: XZPoint[];
}

interface IndexedRiverSeg extends BBox2D {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfWidth: number;
}

function computeBBox(ring: XZPoint[]): BBox2D {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const x = ring[i][0];
    const z = ring[i][1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ };
}

export function pointInRing(x: number, z: number, ring: XZPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const zi = ring[i][1];
    const xj = ring[j][0];
    const zj = ring[j][1];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function distPointToSegmentSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-8) {
    const dx = px - ax;
    const dz = pz - az;
    return dx * dx + dz * dz;
  }
  let t = ((px - ax) * vx + (pz - az) * vz) / lenSq;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + t * vx;
  const cz = az + t * vz;
  const dx = px - cx;
  const dz = pz - cz;
  return dx * dx + dz * dz;
}

function minDistToRing(x: number, z: number, ring: XZPoint[]): number {
  let minSq = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const dSq = distPointToSegmentSq(x, z, ring[j][0], ring[j][1], ring[i][0], ring[i][1]);
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

function sampleDemGrid(grid: DemGrid, x: number, z: number): number {
  const u = Math.max(0, Math.min(1, (x - grid.minX) / (grid.maxX - grid.minX)));
  const v = Math.max(0, Math.min(1, (z - grid.minZ) / (grid.maxZ - grid.minZ)));
  const fx = u * (grid.cols - 1);
  const fz = v * (grid.rows - 1);
  const c0 = Math.min(grid.cols - 2, Math.floor(fx));
  const r0 = Math.min(grid.rows - 2, Math.floor(fz));
  const tx = fx - c0;
  const tz = fz - r0;

  const idx00 = r0 * grid.cols + c0;
  const idx10 = idx00 + 1;
  const idx01 = idx00 + grid.cols;
  const idx11 = idx01 + 1;

  const v00 = grid.values[idx00];
  const v10 = grid.values[idx10];
  const v01 = grid.values[idx01];
  const v11 = grid.values[idx11];

  const a = v00 + (v10 - v00) * tx;
  const b = v01 + (v11 - v01) * tx;
  return a + (b - a) * tz;
}

export class TerrainSampler {
  private readonly dem: DemGrid;
  private readonly demDetail: DemGrid;
  private readonly waterPolys: IndexedWaterPoly[];
  private readonly riverSegs: IndexedRiverSeg[];
  private readonly parkPolys: IndexedParkPoly[];

  private readonly cellSize = 120;
  private readonly waterGrid = new Map<string, IndexedWaterPoly[]>();
  private readonly riverGrid = new Map<string, IndexedRiverSeg[]>();
  private readonly parkGrid = new Map<string, IndexedParkPoly[]>();

  constructor(world: MagdeburgWorldData) {
    this.dem = world.dem;
    this.demDetail = world.demDetail;

    this.waterPolys = world.waters.map((poly) => ({
      poly,
      ...computeBBox(poly.p),
    }));
    for (const wp of this.waterPolys) {
      this.insertIntoGrid(this.waterGrid, wp, 24);
    }

    this.riverSegs = [];
    for (const rl of world.riverLines as WorldRiverLine[]) {
      const halfWidth = rl.w * 0.5;
      for (let i = 1; i < rl.pts.length; i++) {
        const [ax, az] = rl.pts[i - 1];
        const [bx, bz] = rl.pts[i];
        const seg: IndexedRiverSeg = {
          ax,
          az,
          bx,
          bz,
          halfWidth,
          minX: Math.min(ax, bx) - halfWidth,
          maxX: Math.max(ax, bx) + halfWidth,
          minZ: Math.min(az, bz) - halfWidth,
          maxZ: Math.max(az, bz) + halfWidth,
        };
        this.riverSegs.push(seg);
        this.insertIntoGrid(this.riverGrid, seg, 24);
      }
    }

    this.parkPolys = world.parks.map((ring) => ({
      ring,
      ...computeBBox(ring),
    }));
    for (const pp of this.parkPolys) {
      this.insertIntoGrid(this.parkGrid, pp, 0);
    }
  }

  private insertIntoGrid<T extends BBox2D>(grid: Map<string, T[]>, item: T, pad: number): void {
    const cMinX = Math.floor((item.minX - pad) / this.cellSize);
    const cMaxX = Math.floor((item.maxX + pad) / this.cellSize);
    const cMinZ = Math.floor((item.minZ - pad) / this.cellSize);
    const cMaxZ = Math.floor((item.maxZ + pad) / this.cellSize);
    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const key = `${cx},${cz}`;
        let arr = grid.get(key);
        if (!arr) {
          arr = [];
          grid.set(key, arr);
        }
        arr.push(item);
      }
    }
  }

  private cellKey(x: number, z: number): string {
    return `${Math.floor(x / this.cellSize)},${Math.floor(z / this.cellSize)}`;
  }

  sampleRawDem(x: number, z: number): number {
    const coarse = sampleDemGrid(this.dem, x, z);
    const d = this.demDetail;
    if (x <= d.minX || x >= d.maxX || z <= d.minZ || z >= d.maxZ) {
      return coarse;
    }
    const detail = sampleDemGrid(d, x, z);
    const feather = 110;
    const edgeDist = Math.min(x - d.minX, d.maxX - x, z - d.minZ, d.maxZ - z);
    const blend = Math.max(0, Math.min(1, edgeDist / feather));
    return coarse + (detail - coarse) * blend;
  }

  /**
   * Returns signed water distance: negative inside water, positive outside.
   */
  getSignedWaterDistance(x: number, z: number): number {
    const key = this.cellKey(x, z);
    let minSigned = 999;

    const polys = this.waterGrid.get(key);
    if (polys) {
      for (let i = 0; i < polys.length; i++) {
        const wp = polys[i];
        if (x < wp.minX - 24 || x > wp.maxX + 24 || z < wp.minZ - 24 || z > wp.maxZ + 24) {
          continue;
        }
        let inside = pointInRing(x, z, wp.poly.p);
        let edgeDist = minDistToRing(x, z, wp.poly.p);
        if (inside && wp.poly.h) {
          for (let k = 0; k < wp.poly.h.length; k++) {
            const hole = wp.poly.h[k];
            if (pointInRing(x, z, hole)) {
              inside = false;
              edgeDist = Math.min(edgeDist, minDistToRing(x, z, hole));
              break;
            }
            edgeDist = Math.min(edgeDist, minDistToRing(x, z, hole));
          }
        }
        const signed = inside ? -edgeDist : edgeDist;
        if (signed < minSigned) minSigned = signed;
      }
    }

    const segs = this.riverGrid.get(key);
    if (segs) {
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (x < s.minX - 24 || x > s.maxX + 24 || z < s.minZ - 24 || z > s.maxZ + 24) {
          continue;
        }
        const d = Math.sqrt(distPointToSegmentSq(x, z, s.ax, s.az, s.bx, s.bz)) - s.halfWidth;
        if (d < minSigned) minSigned = d;
      }
    }

    return minSigned;
  }

  isPointInWater(x: number, z: number): boolean {
    return this.getSignedWaterDistance(x, z) < 0;
  }

  isPointInPark(x: number, z: number): boolean {
    const parks = this.parkGrid.get(this.cellKey(x, z));
    if (!parks) return false;
    for (let i = 0; i < parks.length; i++) {
      const p = parks[i];
      if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
      if (pointInRing(x, z, p.ring)) return true;
    }
    return false;
  }

  /**
   * Returns physical terrain height in meters relative to Elbe water surface (y = 0.0).
   * Riverbeds carve smoothly to -2.4m; dry land stays >= +0.3m so islands/banks remain above water.
   */
  getTerrainHeight(x: number, z: number): number {
    const raw = this.sampleRawDem(x, z);
    const landH = Math.max(0.35, raw);
    const waterDist = this.getSignedWaterDistance(x, z);

    if (waterDist < 0) {
      // Inside Elbe / water polygon: carve smoothly to -2.5m riverbed
      const t = Math.min(1, -waterDist / 10);
      const bankH = Math.min(landH, 0.35);
      return bankH - t * (2.5 + bankH);
    }

    if (waterDist < 16) {
      // Smooth shoreline bank transition from water edge (0.35m) up to DEM elevation
      const t = waterDist / 16;
      const smoothT = t * t * (3 - 2 * t);
      return 0.35 + (landH - 0.35) * smoothT;
    }

    return landH;
  }

  getSurfaceHeight(x: number, z: number): number {
    return Math.max(0, this.getTerrainHeight(x, z));
  }
}
