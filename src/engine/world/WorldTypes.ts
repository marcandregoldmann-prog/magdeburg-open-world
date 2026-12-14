export interface DemGrid {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  cols: number;
  rows: number;
  values: number[];
}

export type XZPoint = [number, number];

export interface WorldWaterPolygon {
  p: XZPoint[];
  h?: XZPoint[][];
}

export interface WorldRiverLine {
  pts: XZPoint[];
  w: number;
}

export interface WorldRoad {
  pts: XZPoint[];
  /** 0=motorway/trunk, 1=primary, 2=secondary, 3=tertiary, 4=residential, 5=service, 6=pedestrian, 7=footway/cycle */
  c: number;
  w: number;
  br: number;
  ly: number;
  n?: string;
}

export interface WorldTram {
  pts: XZPoint[];
  br: number;
  ly: number;
}

/**
 * Roof shapes: 0=flat, 1=gabled, 2=hipped, 3=mansard, 4=pyramidal, 5=skillion
 * District style: 0=altstadt, 1=gruenderzeit, 2=buckau_brick, 3=elbufer_park, 4=modern_ring
 */
export interface WorldBuilding {
  id: number;
  p: XZPoint[];
  ho?: XZPoint[][];
  h: number;
  r: number;
  s: number;
  bc?: string;
  rc?: string;
  mh?: number;
  n?: string;
}

export interface MagdeburgWorldData {
  meta: {
    origin: { lat: number; lon: number };
    elbeDatumAsl: number;
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
    generatedAt: string;
  };
  dem: DemGrid;
  demDetail: DemGrid;
  waters: WorldWaterPolygon[];
  riverLines: WorldRiverLine[];
  parks: XZPoint[][];
  roads: WorldRoad[];
  trams: WorldTram[];
  buildings: WorldBuilding[];
  trees: number[];
  signals: number[];
}
