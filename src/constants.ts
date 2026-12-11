import type { Coord2D, LandmarkIconId, StructureCategoryId } from "./types";

export const LANDMARK_ICONS: { id: LandmarkIconId; label: string; glyph: string }[] = [
  { id: "pin", label: "Pin", glyph: "📍" },
  { id: "castle", label: "Citadel / Base", glyph: "🏰" },
  { id: "home", label: "House / Outpost", glyph: "🏠" },
  { id: "portal", label: "Portal", glyph: "🌀" },
  { id: "pickaxe", label: "Mine / Quarry", glyph: "⛏" },
  { id: "gem", label: "Geode / Rare", glyph: "💎" },
  { id: "village", label: "Village / Trading", glyph: "🏘" },
  { id: "chest", label: "Vault / Stash", glyph: "📦" },
  { id: "skull", label: "Structure / Boss", glyph: "💀" },
  { id: "mountain", label: "Peak / Vista", glyph: "⛰" },
  { id: "tree", label: "Biome / Grove", glyph: "🌲" },
  { id: "star", label: "Point of Interest", glyph: "★" },
];

export interface StructureCategoryMeta {
  id: StructureCategoryId;
  label: string;
  shortLabel: string;
  glyph: string;
  color: string;
  bgColor: string;
  defaultEnabled: boolean;
  landmarkIcon: LandmarkIconId;
}

export const STRUCTURE_CATEGORIES: StructureCategoryMeta[] = [
  {
    id: "village",
    label: "Villages",
    shortLabel: "Villages",
    glyph: "🏘️",
    color: "#fb923c",
    bgColor: "#431407",
    defaultEnabled: true,
    landmarkIcon: "village",
  },
  {
    id: "treasure",
    label: "Buried Treasure",
    shortLabel: "Treasure",
    glyph: "📦",
    color: "#facc15",
    bgColor: "#422006",
    defaultEnabled: true,
    landmarkIcon: "chest",
  },
  {
    id: "shipwreck",
    label: "Shipwrecks",
    shortLabel: "Shipwrecks",
    glyph: "⚓",
    color: "#38bdf8",
    bgColor: "#0c4a6e",
    defaultEnabled: true,
    landmarkIcon: "chest",
  },
  {
    id: "outpost",
    label: "Pillager Outposts",
    shortLabel: "Outposts",
    glyph: "🏹",
    color: "#cbd5e1",
    bgColor: "#1e293b",
    defaultEnabled: true,
    landmarkIcon: "skull",
  },
  {
    id: "ruined_portal",
    label: "Ruined Portals",
    shortLabel: "Portals",
    glyph: "🌀",
    color: "#c084fc",
    bgColor: "#3b0764",
    defaultEnabled: true,
    landmarkIcon: "portal",
  },
  {
    id: "temple",
    label: "Temples, Huts & Igloos",
    shortLabel: "Temples",
    glyph: "🏛️",
    color: "#eab308",
    bgColor: "#3f2e05",
    defaultEnabled: true,
    landmarkIcon: "star",
  },
  {
    id: "ocean",
    label: "Ocean Monuments & Ruins",
    shortLabel: "Ocean",
    glyph: "🔱",
    color: "#2dd4bf",
    bgColor: "#042f2e",
    defaultEnabled: true,
    landmarkIcon: "gem",
  },
  {
    id: "mansion",
    label: "Woodland Mansions",
    shortLabel: "Mansions",
    glyph: "🏰",
    color: "#f59e0b",
    bgColor: "#451a03",
    defaultEnabled: true,
    landmarkIcon: "castle",
  },
  {
    id: "ancient_city",
    label: "Ancient Cities",
    shortLabel: "Ancient",
    glyph: "🕯️",
    color: "#22d3ee",
    bgColor: "#083344",
    defaultEnabled: true,
    landmarkIcon: "skull",
  },
  {
    id: "trial_chambers",
    label: "Trial Chambers",
    shortLabel: "Trials",
    glyph: "🗝️",
    color: "#fb923c",
    bgColor: "#431407",
    defaultEnabled: true,
    landmarkIcon: "skull",
  },
  {
    id: "stronghold",
    label: "Strongholds",
    shortLabel: "Stronghold",
    glyph: "👁️",
    color: "#34d399",
    bgColor: "#064e3b",
    defaultEnabled: true,
    landmarkIcon: "portal",
  },
  {
    id: "mineshaft",
    label: "Mineshafts",
    shortLabel: "Mineshafts",
    glyph: "🛤️",
    color: "#a8a29e",
    bgColor: "#1c1917",
    defaultEnabled: false,
    landmarkIcon: "pickaxe",
  },
  {
    id: "spawner",
    label: "Mob Spawners & Dungeons",
    shortLabel: "Spawners",
    glyph: "🦴",
    color: "#fde047",
    bgColor: "#292524",
    defaultEnabled: false,
    landmarkIcon: "skull",
  },
  {
    id: "nether",
    label: "Fortresses & Bastions",
    shortLabel: "Nether",
    glyph: "🔥",
    color: "#f87171",
    bgColor: "#450a0a",
    defaultEnabled: true,
    landmarkIcon: "castle",
  },
  {
    id: "end_city",
    label: "End Cities",
    shortLabel: "End Cities",
    glyph: "🔮",
    color: "#e879f9",
    bgColor: "#4a044e",
    defaultEnabled: true,
    landmarkIcon: "gem",
  },
  {
    id: "modded",
    label: "Modded & Custom Structures",
    shortLabel: "Modded",
    glyph: "✨",
    color: "#f472b6",
    bgColor: "#500724",
    defaultEnabled: true,
    landmarkIcon: "star",
  },
];

export const STRUCTURE_META_BY_ID: Record<string, StructureCategoryMeta> =
  Object.fromEntries(STRUCTURE_CATEGORIES.map((c) => [c.id, c]));

export function getStructureMeta(category: string): StructureCategoryMeta {
  return (
    STRUCTURE_META_BY_ID[category] ??
    STRUCTURE_META_BY_ID["modded"]
  );
}

export const DEFAULT_ENABLED_STRUCTURE_CATEGORIES: Set<string> = new Set(
  STRUCTURE_CATEGORIES.filter((c) => c.defaultEnabled).map((c) => c.id),
);

export const COLOR_PALETTE = [
  "#f59e0b", // Amber
  "#ef4444", // Crimson
  "#ec4899", // Pink
  "#c084fc", // Portal Purple
  "#6366f1", // Indigo
  "#38bdf8", // Sky
  "#2dd4bf", // Teal
  "#34d399", // Emerald
  "#84cc16", // Lime
  "#eab308", // Gold
  "#fb923c", // Orange
  "#f8fafc", // White
];

export const DEFAULT_CATEGORIES = [
  "Base",
  "Portal",
  "Exploration",
  "Farm / Mine",
  "Outpost",
  "Village",
  "Danger / Loot",
  "Infrastructure",
  "District",
];

export function iconGlyph(icon: string): string {
  return LANDMARK_ICONS.find((i) => i.id === icon)?.glyph ?? "📍";
}

export function cleanMcName(raw: string | null | undefined): string {
  if (!raw) return "—";
  const stripped = raw.replace(/^minecraft:/, "");
  return stripped
    .split(/[/_]/g)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function routeLengthBlocks(points: Coord2D[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i++) {
    sum += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  }
  return Math.round(sum);
}

export function polygonAreaBlocks(points: Coord2D[]): number {
  if (points.length < 3) return 0;
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    area += points[i].x * points[j].z;
    area -= points[j].x * points[i].z;
  }
  return Math.round(Math.abs(area) / 2);
}

export function polygonCentroid(points: Coord2D[]): Coord2D {
  if (points.length === 0) return { x: 0, z: 0 };
  const sum = points.reduce(
    (acc, p) => ({ x: acc.x + p.x, z: acc.z + p.z }),
    { x: 0, z: 0 },
  );
  return { x: sum.x / points.length, z: sum.z / points.length };
}

export function convertPortalCoords(
  x: number,
  z: number,
  fromDimension: string,
): { targetDimension: string; targetLabel: string; x: number; z: number } | null {
  if (fromDimension === "minecraft:overworld") {
    return {
      targetDimension: "minecraft:the_nether",
      targetLabel: "The Nether",
      x: Math.round(x / 8),
      z: Math.round(z / 8),
    };
  }
  if (fromDimension === "minecraft:the_nether") {
    return {
      targetDimension: "minecraft:overworld",
      targetLabel: "Overworld",
      x: Math.round(x * 8),
      z: Math.round(z * 8),
    };
  }
  return null;
}

export function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
