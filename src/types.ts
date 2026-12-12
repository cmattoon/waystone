export interface DimensionSummary {
  id: string;
  name: string;
  regionDir: string;
  regionCount: number;
  minRegionX: number;
  maxRegionX: number;
  minRegionZ: number;
  maxRegionZ: number;
  regions: [number, number][];
  defaultMinY: number;
  defaultMaxY: number;
}

export interface PlayerPosition {
  x: number;
  y: number;
  z: number;
  dimension: string;
  yaw?: number | null;
}

export interface WorldSummary {
  path: string;
  folderName: string;
  levelName: string;
  versionName: string | null;
  dataVersion: number | null;
  seed: string | null;
  spawnX: number;
  spawnY: number;
  spawnZ: number;
  player?: PlayerPosition | null;
  lastPlayed: number | null;
  gameType: number | null;
  iconDataUrl: string | null;
  dimensions: DimensionSummary[];
}

export interface DiscoveredWorld {
  path: string;
  folderName: string;
  levelName: string;
  versionName: string | null;
  lastPlayed: number | null;
  iconDataUrl: string | null;
  sourceLabel: string;
}

export interface AppSettings {
  customSearchPaths: string[];
}

export interface DiscoveryBundle {
  settings: AppSettings;
  worlds: DiscoveredWorld[];
}

export type StructureCategoryId =
  | "village"
  | "treasure"
  | "shipwreck"
  | "outpost"
  | "ruined_portal"
  | "temple"
  | "ocean"
  | "mansion"
  | "ancient_city"
  | "trial_chambers"
  | "stronghold"
  | "mineshaft"
  | "spawner"
  | "nether"
  | "end_city"
  | "modded";

export interface DetectedStructure {
  id: string;
  structureId: string;
  category: StructureCategoryId | string;
  label: string;
  x: number;
  y: number;
  z: number;
}

export interface RenderSettings {
  maxY: number;
  caveMode: boolean;
  hillshade: boolean;
  waterDepth: boolean;
  biomeShading: boolean;
}

export interface RenderedRegionTile {
  regionX: number;
  regionZ: number;
  imageDataUrl: string;
  nonEmptyChunks: number;
}

export interface BlockInspectInfo {
  x: number;
  y: number | null;
  z: number;
  chunkX: number;
  chunkZ: number;
  regionX: number;
  regionZ: number;
  block: string | null;
  biome: string | null;
  waterDepth: number;
}

export interface Coord2D {
  x: number;
  z: number;
}

export type LandmarkIconId =
  | "pin"
  | "castle"
  | "home"
  | "portal"
  | "pickaxe"
  | "gem"
  | "village"
  | "chest"
  | "skull"
  | "mountain"
  | "tree"
  | "star";

export interface StructureUserState {
  completed: boolean;
  rating?: number | null;
}

export interface Landmark {
  id: string;
  title: string;
  dimension: string;
  x: number;
  y: number;
  z: number;
  icon: LandmarkIconId | string;
  color: string;
  category: string;
  tags: string[];
  notes: string;
  visible: boolean;
  pinned: boolean;
  linkedLandmarkId?: string | null;
  completed?: boolean;
  rating?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface MapShape {
  id: string;
  kind: "route" | "region";
  title: string;
  dimension: string;
  points: Coord2D[];
  color: string;
  dashed: boolean;
  category: string;
  tags: string[];
  notes: string;
  visible: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorldAtlasData {
  schemaVersion: number;
  worldName: string;
  worldNotes: string;
  landmarks: Landmark[];
  shapes: MapShape[];
  structureStates?: Record<string, StructureUserState>;
  storageLocation?: string | null;
}

export interface OpenWorldResponse {
  world: WorldSummary;
  atlas: WorldAtlasData;
}

export type ToolMode = "pan" | "pin" | "route" | "region" | "measure";

export interface CameraState {
  /** World X at viewport center */
  x: number;
  /** World Z at viewport center */
  z: number;
  /** Screen CSS pixels per 1 Minecraft block */
  zoom: number;
}
