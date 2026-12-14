export interface GeoCoord {
  lat: number;
  lon: number;
}

export interface LocalXZ {
  x: number;
  z: number;
}

export type DistrictId =
  | 'altstadt'
  | 'hasselbachplatz'
  | 'stadtfeld'
  | 'fuerstenwall'
  | 'rotehorn'
  | 'buckau'
  | 'elbauenpark'
  | 'b71_ring';

export interface DistrictInfo {
  id: DistrictId;
  label: string;
  shortLabel: string;
}

export const DISTRICTS: Record<DistrictId, DistrictInfo> = {
  altstadt: { id: 'altstadt', label: 'Altstadt / Breiter Weg', shortLabel: 'Altstadt' },
  hasselbachplatz: { id: 'hasselbachplatz', label: 'Hasselbachplatz', shortLabel: 'Hasselbachplatz' },
  stadtfeld: { id: 'stadtfeld', label: 'Stadtfeld Ost', shortLabel: 'Stadtfeld' },
  fuerstenwall: { id: 'fuerstenwall', label: 'Fürstenwall & Elbufer', shortLabel: 'Fürstenwall' },
  rotehorn: { id: 'rotehorn', label: 'Rotehorninsel', shortLabel: 'Rotehorn' },
  buckau: { id: 'buckau', label: 'Buckau', shortLabel: 'Buckau' },
  elbauenpark: { id: 'elbauenpark', label: 'Cracau / Elbauenpark', shortLabel: 'Elbauenpark' },
  b71_ring: { id: 'b71_ring', label: 'Magdeburger Ring (B71)', shortLabel: 'B71 Ring' },
};

/**
 * Local world origin at Magdeburger Domplatz:
 * +X = East, -Z = North, +Z = South, +Y = Up (meters)
 */
export const ORIGIN: GeoCoord = {
  lat: 52.1246,
  lon: 11.6345,
};

/** Mean Elbe water surface elevation in meters above sea level (NHN). */
export const ELBE_DATUM_ASL = 41.0;

/** Streaming world chunk size in meters. */
export const CHUNK_SIZE = 250;

/** Full Magdeburg core bounding box fetched into magdeburg_world.json. */
export const WORLD_BOUNDS = {
  minLat: 52.1085,
  maxLat: 52.1420,
  minLon: 11.6080,
  maxLon: 11.6710,
} as const;

const METERS_PER_DEG_LAT = 111260.0;
const METERS_PER_DEG_LON = 111320.0 * Math.cos((ORIGIN.lat * Math.PI) / 180);

export function latLonToLocal(lat: number, lon: number): LocalXZ {
  return {
    x: (lon - ORIGIN.lon) * METERS_PER_DEG_LON,
    z: -(lat - ORIGIN.lat) * METERS_PER_DEG_LAT,
  };
}

export function localToLatLon(x: number, z: number): GeoCoord {
  return {
    lat: ORIGIN.lat - z / METERS_PER_DEG_LAT,
    lon: ORIGIN.lon + x / METERS_PER_DEG_LON,
  };
}

export interface MagdeburgPOI {
  id: string;
  name: string;
  subtitle: string;
  lat: number;
  lon: number;
  /** Camera vantage offset relative to POI [dx, heightAboveGround, dz]. */
  cameraOffset: [number, number, number];
  /** Look target offset relative to POI [dx, heightOffset, dz]. */
  lookOffset: [number, number, number];
  district: DistrictId;
}

export const MAGDEBURG_POIS: MagdeburgPOI[] = [
  {
    id: 'dom',
    name: 'Magdeburger Dom',
    subtitle: 'Domplatz & Elbufer',
    lat: 52.12465,
    lon: 11.63472,
    cameraOffset: [-110, 46, -80],
    lookOffset: [26, 14, 12],
    district: 'altstadt',
  },
  {
    id: 'gruene_zitadelle',
    name: 'Grüne Zitadelle',
    subtitle: 'Breiter Weg / Hundertwasser',
    lat: 52.12625,
    lon: 11.63400,
    cameraOffset: [-68, 28, 60],
    lookOffset: [0, 10, 0],
    district: 'altstadt',
  },
  {
    id: 'hasselbachplatz',
    name: 'Hasselbachplatz',
    subtitle: 'Gründerzeit & MVB-Knoten',
    lat: 52.12105,
    lon: 11.62810,
    cameraOffset: [-52, 32, 58],
    lookOffset: [0, 8, -4],
    district: 'hasselbachplatz',
  },
  {
    id: 'sternbruecke',
    name: 'Sternbrücke & Elbe',
    subtitle: 'Stromelbe & Rotehorninsel',
    lat: 52.11655,
    lon: 11.63580,
    cameraOffset: [-48, 30, 68],
    lookOffset: [28, 3, -16],
    district: 'fuerstenwall',
  },
  {
    id: 'jahrtausendturm',
    name: 'Jahrtausendturm',
    subtitle: 'Elbauenpark / Cracau',
    lat: 52.13882,
    lon: 11.66642,
    cameraOffset: [-110, 45, 95],
    lookOffset: [0, 18, 0],
    district: 'elbauenpark',
  },
  {
    id: 'b71_ring',
    name: 'Magdeburger Ring',
    subtitle: 'B71 Stadtautobahn',
    lat: 52.12650,
    lon: 11.61950,
    cameraOffset: [-48, 30, 96],
    lookOffset: [0, 4, -40],
    district: 'b71_ring',
  },
];

/**
 * Classifies a local (x, z) coordinate into its Magdeburg city district.
 */
export function classifyDistrict(x: number, z: number): DistrictInfo {
  const { lat, lon } = localToLatLon(x, z);

  // Magdeburger Ring (B71) corridor
  if (lon >= 11.6175 && lon <= 11.6212 && lat >= 52.114 && lat <= 52.142) {
    return DISTRICTS.b71_ring;
  }
  // Stadtfeld Ost (west of railway/B71)
  if (lon < 11.6215) {
    return DISTRICTS.stadtfeld;
  }
  // Cracau / Elbauenpark (east of Alte Elbe)
  if (lon > 11.6515 || (lon > 11.646 && lat > 52.131)) {
    return DISTRICTS.elbauenpark;
  }
  // Rotehorninsel (island between Stromelbe and Alte Elbe)
  if (lon > 11.6375 && lon <= 11.6515 && lat < 52.132) {
    return DISTRICTS.rotehorn;
  }
  // Buckau (south of Hasselbachplatz / Sternstraße)
  if (lat < 52.1165 && lon <= 11.638) {
    return DISTRICTS.buckau;
  }
  // Hasselbachplatz quarter
  const dxHassel = x - -438;
  const dzHassel = z - 395;
  if (dxHassel * dxHassel + dzHassel * dzHassel < 390 * 390) {
    return DISTRICTS.hasselbachplatz;
  }
  // Fürstenwall & Elbufer bluff strip
  if (lon >= 11.6352 && lon <= 11.641 && lat >= 52.1165 && lat <= 52.133) {
    return DISTRICTS.fuerstenwall;
  }
  return DISTRICTS.altstadt;
}
