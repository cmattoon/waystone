import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  AppSettings,
  BlockInspectInfo,
  DetectedStructure,
  DiscoveredWorld,
  DiscoveryBundle,
  OpenWorldResponse,
  PlayerPosition,
  RenderedRegionTile,
  RenderSettings,
  WorldAtlasData,
} from "./types";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

// Fast direct Uint8ClampedArray generator for browser-preview mode (zero PNG encode/decode!)
function generateBrowserMockRgba(
  regionDir: string,
  rx: number,
  rz: number,
  settings: RenderSettings,
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(512 * 512 * 4);
  const isNether = regionDir.includes("DIM-1");
  const isEnd = regionDir.includes("DIM1");

  for (let lz = 0; lz < 512; lz++) {
    const wz = rz * 512 + lz;
    for (let lx = 0; lx < 512; lx++) {
      const wx = rx * 512 + lx;
      const idx = (lz * 512 + lx) * 4;
      if (Math.abs(wx) > 256 || Math.abs(wz) > 256) {
        data[idx + 3] = 0;
        continue;
      }
      if (isNether) {
        if (!settings.caveMode && settings.maxY >= 127) {
          const n = ((wx * 31 + wz * 17) & 15) - 7;
          data[idx] = 83 + n;
          data[idx + 1] = 83 + n;
          data[idx + 2] = 83 + n;
          data[idx + 3] = 255;
          continue;
        }
        const h = 34 + Math.sin(wx * 0.05) * Math.cos(wz * 0.05) * 14;
        if (wx >= 56 && wx <= 68 && wz >= 56 && wz <= 68) {
          data[idx] = 44;
          data[idx + 1] = 37;
          data[idx + 2] = 42;
        } else if (h <= 31) {
          data[idx] = 234;
          data[idx + 1] = 92;
          data[idx + 2] = 15;
        } else if (wx + wz > 110) {
          data[idx] = 22;
          data[idx + 1] = 126;
          data[idx + 2] = 134;
        } else {
          data[idx] = 130;
          data[idx + 1] = 31;
          data[idx + 2] = 31;
        }
        data[idx + 3] = 255;
        continue;
      }
      if (isEnd) {
        const dist = Math.hypot(wx - 48, wz - 48);
        if (dist > 44) {
          data[idx + 3] = 0;
        } else {
          data[idx] = dist < 7 ? 28 : 219;
          data[idx + 1] = dist < 7 ? 18 : 222;
          data[idx + 2] = dist < 7 ? 43 : 158;
          data[idx + 3] = 255;
        }
        continue;
      }

      // Overworld procedural relief
      const fx = wx * 0.022;
      const fz = wz * 0.022;
      const peakDist = Math.hypot(wx - 110, wz + 95) / 72;
      const basinDist = Math.hypot(wx + 95, wz - 80) / 85;
      const h = Math.round(
        66 +
          Math.sin(fx * 1.1) * Math.cos(fz * 0.9) * 18 +
          Math.cos(fx * 2.7 + 1.2) * Math.sin(fz * 2.4 - 0.6) * 7.5 +
          (peakDist < 1.3 ? Math.pow(1.3 - peakDist, 2) * 34 : 0) -
          (basinDist < 1.2 ? Math.pow(1.2 - basinDist, 2) * 20 : 0),
      );
      const caveDist = Math.hypot(wx - 24, wz - 24);
      if (settings.caveMode && settings.maxY <= 42 && caveDist < 42) {
        if (caveDist < 14) {
          data[idx] = 133;
          data[idx + 1] = 97;
          data[idx + 2] = 191;
        } else if (caveDist > 28 && caveDist < 36) {
          data[idx] = 234;
          data[idx + 1] = 92;
          data[idx + 2] = 15;
        } else {
          data[idx] = 89;
          data[idx + 1] = 109;
          data[idx + 2] = 45;
        }
        data[idx + 3] = 255;
        continue;
      }

      let r = 124;
      let g = 189;
      let b = 89;
      if (settings.maxY < h) {
        r = settings.maxY < 32 ? 80 : 125;
        g = settings.maxY < 32 ? 80 : 125;
        b = settings.maxY < 32 ? 84 : 125;
      } else if (wx >= 4 && wx <= 28 && wz >= 4 && wz <= 28) {
        if (wx === 4 || wx === 28 || wz === 4 || wz === 28) {
          r = 122;
          g = 121;
          b = 122;
        } else if (wx >= 14 && wx <= 18 && wz >= 14 && wz <= 18) {
          r = 225;
          g = 191;
          b = 61;
        } else {
          r = 162;
          g = 130;
          b = 78;
        }
      } else if (h <= 62) {
        const depth = Math.min(24, 63 - h);
        const t = settings.waterDepth ? depth / 24 : 0.5;
        r = Math.round(145 * (1 - t) + 42 * t);
        g = Math.round(182 * (1 - t) + 96 * t);
        b = Math.round(218 * (1 - t) + 214 * t);
      } else if (h <= 64) {
        r = 219;
        g = 207;
        b = 163;
      } else if (h > 94) {
        r = 246;
        g = 251;
        b = 252;
      } else if (h > 84) {
        r = 132;
        g = 132;
        b = 134;
      } else if (wx > 70 && wz > 60 && ((wx * 13 + wz * 7) % 19 + 19) % 19 < 4) {
        r = 236;
        g = 167;
        b = 195;
      } else if (wx < -80 && wz < -40) {
        r = 219;
        g = 207;
        b = 163;
      }

      if (settings.hillshade && h > 62) {
        const hW = Math.round(
          66 +
            Math.sin((wx - 1) * 0.022 * 1.1) * Math.cos(fz * 0.9) * 18 +
            Math.cos((wx - 1) * 0.022 * 2.7 + 1.2) * Math.sin(fz * 2.4 - 0.6) * 7.5,
        );
        const shade = 1 + Math.max(-0.22, Math.min(0.22, (h - hW) * 0.08));
        r = Math.min(255, Math.max(0, Math.round(r * shade)));
        g = Math.min(255, Math.max(0, Math.round(g * shade)));
        b = Math.min(255, Math.max(0, Math.round(b * shade)));
      }

      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  return data;
}

const BROWSER_STORAGE_KEY = "waystone-browser-demo-atlas";
const BROWSER_SETTINGS_KEY = "waystone-browser-settings";

function getBrowserDemoPayload(): OpenWorldResponse {
  const now = new Date().toISOString();
  const saved = localStorage.getItem(BROWSER_STORAGE_KEY);
  const defaultAtlas: WorldAtlasData = saved
    ? JSON.parse(saved)
    : {
        schemaVersion: 1,
        worldName: "Waystone Citadel (Demo)",
        worldNotes:
          "# Waystone Citadel Field Journal\n\nWelcome to **Waystone**! Try:\n- Dropping pins with **Pin Tool (`P`)** or right-clicking any block\n- Drawing roads & perimeters with **Route (`R`)** and **Region (`G`)**\n- Switching to **The Nether** or slicing underground with **Max Y**!",
        landmarks: [
          {
            id: "lm-citadel-spawn",
            title: "Citadel Keep (Main Base)",
            dimension: "minecraft:overworld",
            x: 16,
            y: 72,
            z: 16,
            icon: "castle",
            color: "#f59e0b",
            category: "Base",
            tags: ["spawn", "storage", "portal"],
            notes:
              "## Citadel Keep\n- **Main storage** on level B1\n- Linked `8:1` to **Crimson Portal Hub** in The Nether\n- Lower **Max Y** to `38` + enable **Cave Cutaway** to inspect the Amethyst Cavern underneath!",
            visible: true,
            pinned: true,
            linkedLandmarkId: "lm-nether-hub",
            createdAt: now,
            updatedAt: now,
          },
          {
            id: "lm-frost-peak",
            title: "Frostcrown Lookout",
            dimension: "minecraft:overworld",
            x: 110,
            y: 112,
            z: -95,
            icon: "mountain",
            color: "#38bdf8",
            category: "Exploration",
            tags: ["peaks", "elytra"],
            notes: "Highest summit (`Y = 112`). Ideal for Elytra tower.",
            visible: true,
            pinned: true,
            linkedLandmarkId: null,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: "lm-amethyst-cave",
            title: "Deep Amethyst Cavern",
            dimension: "minecraft:overworld",
            x: 24,
            y: 27,
            z: 24,
            icon: "gem",
            color: "#a855f7",
            category: "Farm / Mine",
            tags: ["amethyst", "diamonds"],
            notes: "Slice below `Y = 40` with **Cave Cutaway** enabled!",
            visible: true,
            pinned: false,
            linkedLandmarkId: null,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: "lm-nether-hub",
            title: "Crimson Portal Hub",
            dimension: "minecraft:the_nether",
            x: 2,
            y: 42,
            z: 2,
            icon: "portal",
            color: "#c084fc",
            category: "Portal",
            tags: ["nether-hub", "ice-boat"],
            notes: "Paired `1:8` with **Citadel Keep** `(16, 16)` in Overworld.",
            visible: true,
            pinned: true,
            linkedLandmarkId: "lm-citadel-spawn",
            createdAt: now,
            updatedAt: now,
          },
        ],
        shapes: [
          {
            id: "shape-northern-trail",
            kind: "route",
            title: "Summit Pack-Ice Road",
            dimension: "minecraft:overworld",
            points: [
              { x: 16, z: 16 },
              { x: 52, z: -18 },
              { x: 84, z: -55 },
              { x: 110, z: -95 },
            ],
            color: "#fbbf24",
            dashed: true,
            category: "Infrastructure",
            tags: ["road"],
            notes: "Lantern-lit trail up to Frostcrown.",
            visible: true,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: "shape-citadel-claim",
            kind: "region",
            title: "Citadel Spawn District",
            dimension: "minecraft:overworld",
            points: [
              { x: -12, z: -12 },
              { x: 46, z: -12 },
              { x: 46, z: 46 },
              { x: -12, z: 46 },
            ],
            color: "#34d399",
            dashed: false,
            category: "District",
            tags: ["spawn-protection"],
            notes: "Torch-lit mob-safe perimeter.",
            visible: true,
            createdAt: now,
            updatedAt: now,
          },
        ],
        storageLocation: "waystone-atlas.json (Demo)",
      };

  return {
    world: {
      path: "/demo/Waystone-Citadel",
      folderName: "Waystone-Citadel",
      levelName: "Waystone Citadel (Demo)",
      versionName: "1.21.4",
      dataVersion: 4189,
      seed: "867530942026",
      spawnX: 16,
      spawnY: 72,
      spawnZ: 16,
      player: {
        x: 52,
        y: 78,
        z: -19,
        dimension: "minecraft:overworld",
        yaw: -145,
      },
      lastPlayed: Date.now(),
      gameType: 0,
      iconDataUrl: null,
      dimensions: [
        {
          id: "minecraft:overworld",
          name: "Overworld",
          regionDir: "/demo/Waystone-Citadel/region",
          regionCount: 4,
          minRegionX: -1,
          maxRegionX: 0,
          minRegionZ: -1,
          maxRegionZ: 0,
          regions: [
            [-1, -1],
            [0, -1],
            [-1, 0],
            [0, 0],
          ],
          defaultMinY: -64,
          defaultMaxY: 320,
        },
        {
          id: "minecraft:the_nether",
          name: "The Nether",
          regionDir: "/demo/Waystone-Citadel/DIM-1/region",
          regionCount: 1,
          minRegionX: 0,
          maxRegionX: 0,
          minRegionZ: 0,
          maxRegionZ: 0,
          regions: [[0, 0]],
          defaultMinY: 0,
          defaultMaxY: 127,
        },
        {
          id: "minecraft:the_end",
          name: "The End",
          regionDir: "/demo/Waystone-Citadel/DIM1/region",
          regionCount: 1,
          minRegionX: 0,
          maxRegionX: 0,
          minRegionZ: 0,
          maxRegionZ: 0,
          regions: [[0, 0]],
          defaultMinY: 0,
          defaultMaxY: 255,
        },
      ],
    },
    atlas: defaultAtlas,
  };
}

export const mapperApi = {
  async getAppSettings(): Promise<AppSettings> {
    if (!isTauriRuntime()) {
      const raw = localStorage.getItem(BROWSER_SETTINGS_KEY);
      return raw ? (JSON.parse(raw) as AppSettings) : { customSearchPaths: [] };
    }
    return invoke<AppSettings>("get_app_settings");
  },

  async listDiscoveredWorlds(): Promise<DiscoveredWorld[]> {
    if (!isTauriRuntime()) {
      return [];
    }
    return invoke<DiscoveredWorld[]>("list_discovered_worlds");
  },

  async addSearchPath(path: string): Promise<DiscoveryBundle> {
    if (!isTauriRuntime()) {
      const current = await this.getAppSettings();
      const customSearchPaths = Array.from(
        new Set([...current.customSearchPaths, path]),
      );
      const settings = { customSearchPaths };
      localStorage.setItem(BROWSER_SETTINGS_KEY, JSON.stringify(settings));
      return { settings, worlds: [] };
    }
    return invoke<DiscoveryBundle>("add_search_path", { path });
  },

  async removeSearchPath(path: string): Promise<DiscoveryBundle> {
    if (!isTauriRuntime()) {
      const current = await this.getAppSettings();
      const settings = {
        customSearchPaths: current.customSearchPaths.filter((p) => p !== path),
      };
      localStorage.setItem(BROWSER_SETTINGS_KEY, JSON.stringify(settings));
      return { settings, worlds: [] };
    }
    return invoke<DiscoveryBundle>("remove_search_path", { path });
  },

  async pickWorldDirectory(): Promise<string | null> {
    if (!isTauriRuntime()) {
      return null;
    }
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Select Minecraft Java Edition World Folder",
    });
    return typeof selected === "string" ? selected : null;
  },

  async pickSearchDirectory(): Promise<string | null> {
    if (!isTauriRuntime()) {
      return null;
    }
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Add Saves, Modpack Instances, or Launcher Folder",
    });
    return typeof selected === "string" ? selected : null;
  },

  async openWorld(worldPath: string): Promise<OpenWorldResponse> {
    if (!isTauriRuntime()) {
      return getBrowserDemoPayload();
    }
    return invoke<OpenWorldResponse>("open_world", { worldPath });
  },

  async createAndOpenDemoWorld(): Promise<OpenWorldResponse> {
    if (!isTauriRuntime()) {
      return getBrowserDemoPayload();
    }
    return invoke<OpenWorldResponse>("create_and_open_demo_world");
  },

  async getPlayerPosition(worldPath: string): Promise<PlayerPosition | null> {
    if (!isTauriRuntime()) {
      return {
        x: 52,
        y: 78,
        z: -18,
        dimension: "minecraft:overworld",
        yaw: -145,
      };
    }
    return invoke<PlayerPosition | null>("get_player_position", { worldPath });
  },

  async scanStructures(regionDir: string): Promise<DetectedStructure[]> {
    if (!isTauriRuntime()) {
      if (regionDir.includes("DIM-1")) {
        return [
          {
            id: "demo-bastion",
            structureId: "minecraft:bastion_remnant",
            category: "nether",
            label: "Bastion Remnant",
            x: 62,
            y: 42,
            z: 62,
          },
        ];
      }
      if (regionDir.includes("DIM1")) {
        return [];
      }
      return [
        {
          id: "demo-village",
          structureId: "minecraft:village_plains",
          category: "village",
          label: "Plains Village",
          x: 18,
          y: 72,
          z: 18,
        },
        {
          id: "demo-shipwreck",
          structureId: "minecraft:shipwreck",
          category: "shipwreck",
          label: "Shipwreck",
          x: -92,
          y: 58,
          z: 84,
        },
        {
          id: "demo-treasure",
          structureId: "minecraft:buried_treasure",
          category: "treasure",
          label: "Buried Treasure",
          x: -58,
          y: 63,
          z: 36,
        },
        {
          id: "demo-outpost",
          structureId: "minecraft:pillager_outpost",
          category: "outpost",
          label: "Pillager Outpost",
          x: 102,
          y: 98,
          z: -76,
        },
        {
          id: "demo-pyramid",
          structureId: "minecraft:desert_pyramid",
          category: "temple",
          label: "Desert Pyramid",
          x: -122,
          y: 68,
          z: -74,
        },
        {
          id: "demo-portal",
          structureId: "minecraft:ruined_portal",
          category: "ruined_portal",
          label: "Ruined Portal",
          x: 54,
          y: 70,
          z: 86,
        },
        {
          id: "demo-ancient",
          structureId: "minecraft:ancient_city",
          category: "ancient_city",
          label: "Ancient City",
          x: 34,
          y: 26,
          z: 34,
        },
        {
          id: "demo-spawner",
          structureId: "spawner:minecraft:skeleton",
          category: "spawner",
          label: "Skeleton Spawner",
          x: -26,
          y: 42,
          z: -42,
        },
      ];
    }
    return invoke<DetectedStructure[]>("scan_structures", { regionDir });
  },

  setRenderGeneration(generation: number): void {
    if (!isTauriRuntime()) return;
    void invoke("set_render_generation", { generation });
  },

  async renderRegionRgba(
    regionDir: string,
    regionX: number,
    regionZ: number,
    settings: RenderSettings,
    generation: number,
  ): Promise<Uint8ClampedArray> {
    if (!isTauriRuntime()) {
      return generateBrowserMockRgba(regionDir, regionX, regionZ, settings);
    }
    const raw = await invoke<ArrayBuffer | Uint8Array>("render_region_rgba", {
      regionDir,
      regionX,
      regionZ,
      settings,
      generation,
    });
    if (raw instanceof ArrayBuffer) {
      return new Uint8ClampedArray(raw);
    }
    if (ArrayBuffer.isView(raw)) {
      return new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.byteLength);
    }
    // Fallback if serialized as number[]
    return new Uint8ClampedArray(raw as unknown as ArrayLike<number>);
  },

  async renderRegionTile(
    regionDir: string,
    regionX: number,
    regionZ: number,
    settings: RenderSettings,
  ): Promise<RenderedRegionTile> {
    if (!isTauriRuntime()) {
      const rgba = generateBrowserMockRgba(regionDir, regionX, regionZ, settings);
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 512;
      const ctx = canvas.getContext("2d")!;
      ctx.putImageData(
        new ImageData(
          new Uint8ClampedArray(rgba.buffer as ArrayBuffer),
          512,
          512,
        ),
        0,
        0,
      );
      return {
        regionX,
        regionZ,
        imageDataUrl: canvas.toDataURL("image/png"),
        nonEmptyChunks: 256,
      };
    }
    return invoke<RenderedRegionTile>("render_region_tile", {
      regionDir,
      regionX,
      regionZ,
      settings,
    });
  },

  async clearTileCache(): Promise<void> {
    if (!isTauriRuntime()) return;
    await invoke("clear_tile_cache");
  },

  async inspectBlock(
    regionDir: string,
    worldX: number,
    worldZ: number,
    settings: RenderSettings,
  ): Promise<BlockInspectInfo> {
    if (!isTauriRuntime()) {
      const chunkX = Math.floor(worldX / 16);
      const chunkZ = Math.floor(worldZ / 16);
      const regionX = Math.floor(worldX / 512);
      const regionZ = Math.floor(worldZ / 512);
      const inBounds = Math.abs(worldX) <= 256 && Math.abs(worldZ) <= 256;
      return {
        x: worldX,
        y: inBounds ? Math.min(70, settings.maxY) : null,
        z: worldZ,
        chunkX,
        chunkZ,
        regionX,
        regionZ,
        block: inBounds ? "minecraft:grass_block" : null,
        biome: inBounds
          ? regionDir.includes("DIM-1")
            ? "minecraft:crimson_forest"
            : "minecraft:plains"
          : null,
        waterDepth: 0,
      };
    }
    return invoke<BlockInspectInfo>("inspect_block", {
      regionDir,
      worldX,
      worldZ,
      settings,
    });
  },

  async saveAtlas(worldPath: string, atlas: WorldAtlasData): Promise<string> {
    if (!isTauriRuntime()) {
      localStorage.setItem(BROWSER_STORAGE_KEY, JSON.stringify(atlas));
      return "waystone-atlas.json (Browser Storage)";
    }
    return invoke<string>("save_atlas", { worldPath, atlas });
  },

  async exportAtlasInteractive(atlas: WorldAtlasData): Promise<string | null> {
    if (!isTauriRuntime()) {
      const blob = new Blob([JSON.stringify(atlas, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${atlas.worldName.replace(/\s+/g, "-").toLowerCase()}-atlas.json`;
      a.click();
      URL.revokeObjectURL(url);
      return a.download;
    }
    const dest = await save({
      title: "Export Waystone Notes & Landmarks JSON",
      defaultPath: "waystone-atlas.json",
      filters: [{ name: "Waystone Atlas JSON", extensions: ["json"] }],
    });
    if (!dest) return null;
    return invoke<string>("export_atlas_json", { destPath: dest, atlas });
  },

  async importAtlasInteractive(): Promise<WorldAtlasData | null> {
    if (!isTauriRuntime()) {
      return new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".json,application/json";
        input.onchange = async () => {
          const file = input.files?.[0];
          if (!file) return resolve(null);
          const text = await file.text();
          resolve(JSON.parse(text) as WorldAtlasData);
        };
        input.click();
      });
    }
    const src = await open({
      multiple: false,
      title: "Import Waystone Notes & Landmarks JSON",
      filters: [{ name: "Waystone Atlas JSON", extensions: ["json"] }],
    });
    if (typeof src !== "string") return null;
    return invoke<WorldAtlasData>("import_atlas_json", { srcPath: src });
  },

  async exportPngSnapshot(dataUrl: string, defaultName: string): Promise<string | null> {
    if (!isTauriRuntime()) {
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = defaultName;
      a.click();
      return defaultName;
    }
    const dest = await save({
      title: "Export Map Snapshot PNG",
      defaultPath: defaultName,
      filters: [{ name: "PNG Image", extensions: ["png"] }],
    });
    if (!dest) return null;
    return invoke<string>("export_map_png", { destPath: dest, dataUrl });
  },
};
