export interface PBRTextureSetManifest {
  id: string;
  polyHavenSlug: string;
  diffuse: string;
  normal: string;
  roughness: string;
  repeatMeters: number;
}

export interface HdriManifestEntry {
  id: 'golden_hour' | 'daylight' | 'night';
  polyHavenSlug: string;
  url: string;
}

export const ASSETS_MANIFEST = {
  data: {
    world: './data/magdeburg_world.json',
  },
  decoders: {
    draco: './assets/decoders/draco/',
    basis: './assets/decoders/basis/',
  },
  hdri: {
    golden_hour: {
      id: 'golden_hour',
      polyHavenSlug: 'kloppenheim_06_puresky',
      url: './assets/hdri/golden_hour.hdr',
    },
    daylight: {
      id: 'daylight',
      polyHavenSlug: 'kloofendal_48d_partly_cloudy_puresky',
      url: './assets/hdri/daylight.hdr',
    },
    night: {
      id: 'night',
      polyHavenSlug: 'dikhololo_night',
      url: './assets/hdri/night.hdr',
    },
  } satisfies Record<string, HdriManifestEntry>,
  textures: {
    asphalt: {
      id: 'asphalt',
      polyHavenSlug: 'asphalt_02',
      diffuse: './assets/textures/asphalt/diffuse.jpg',
      normal: './assets/textures/asphalt/normal.jpg',
      roughness: './assets/textures/asphalt/roughness.jpg',
      repeatMeters: 5.0,
    },
    pavement: {
      id: 'pavement',
      polyHavenSlug: 'cobblestone_floor_04',
      diffuse: './assets/textures/pavement/diffuse.jpg',
      normal: './assets/textures/pavement/normal.jpg',
      roughness: './assets/textures/pavement/roughness.jpg',
      repeatMeters: 4.0,
    },
    plaster: {
      id: 'plaster',
      polyHavenSlug: 'beige_wall_001',
      diffuse: './assets/textures/plaster/diffuse.jpg',
      normal: './assets/textures/plaster/normal.jpg',
      roughness: './assets/textures/plaster/roughness.jpg',
      repeatMeters: 4.5,
    },
    brick: {
      id: 'brick',
      polyHavenSlug: 'brick_4',
      diffuse: './assets/textures/brick/diffuse.jpg',
      normal: './assets/textures/brick/normal.jpg',
      roughness: './assets/textures/brick/roughness.jpg',
      repeatMeters: 3.6,
    },
    concrete: {
      id: 'concrete',
      polyHavenSlug: 'concrete_wall_007',
      diffuse: './assets/textures/concrete/diffuse.jpg',
      normal: './assets/textures/concrete/normal.jpg',
      roughness: './assets/textures/concrete/roughness.jpg',
      repeatMeters: 5.0,
    },
    roof_tiles: {
      id: 'roof_tiles',
      polyHavenSlug: 'clay_roof_tiles_02',
      diffuse: './assets/textures/roof_tiles/diffuse.jpg',
      normal: './assets/textures/roof_tiles/normal.jpg',
      roughness: './assets/textures/roof_tiles/roughness.jpg',
      repeatMeters: 3.5,
    },
    roof_slate: {
      id: 'roof_slate',
      polyHavenSlug: 'bitumen',
      diffuse: './assets/textures/roof_slate/diffuse.jpg',
      normal: './assets/textures/roof_slate/normal.jpg',
      roughness: './assets/textures/roof_slate/roughness.jpg',
      repeatMeters: 4.5,
    },
    grass: {
      id: 'grass',
      polyHavenSlug: 'aerial_grass_rock',
      diffuse: './assets/textures/grass/diffuse.jpg',
      normal: './assets/textures/grass/normal.jpg',
      roughness: './assets/textures/grass/roughness.jpg',
      repeatMeters: 16.0,
    },
  } satisfies Record<string, PBRTextureSetManifest>,
  // Reserved Phase 2-4 slots for GLB/Draco external or modular models
  models: {
    landmarks: {
      dom: './assets/models/landmarks/magdeburger_dom.glb',
      gruene_zitadelle: './assets/models/landmarks/gruene_zitadelle.glb',
      jahrtausendturm: './assets/models/landmarks/jahrtausendturm.glb',
    },
    vehicles: {
      compact: './assets/models/vehicles/compact.glb',
      sports: './assets/models/vehicles/sports.glb',
      suv: './assets/models/vehicles/suv.glb',
      van: './assets/models/vehicles/van.glb',
      police: './assets/models/vehicles/police.glb',
    },
    character: './assets/models/character/player.glb',
    weapons: {
      pistol: './assets/models/weapons/pistol.glb',
      smg: './assets/models/weapons/smg.glb',
      rifle: './assets/models/weapons/rifle.glb',
    },
  },
} as const;

export type TextureSetKey = keyof typeof ASSETS_MANIFEST.textures;
