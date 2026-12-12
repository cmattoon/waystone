import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { mapperApi } from "../bridge";
import {
  convertPortalCoords,
  DEFAULT_ENABLED_STRUCTURE_CATEGORIES,
  getStructureMeta,
  iconGlyph,
  polygonAreaBlocks,
  polygonCentroid,
  routeLengthBlocks,
  STRUCTURE_CATEGORIES,
} from "../constants";
import type {
  BlockInspectInfo,
  CameraState,
  Coord2D,
  DetectedStructure,
  DimensionSummary,
  Landmark,
  MapShape,
  PlayerPosition,
  RenderSettings,
  StructureUserState,
  ToolMode,
} from "../types";

interface MapCanvasProps {
  dimension: DimensionSummary;
  spawn: { x: number; y: number; z: number } | null;
  player: PlayerPosition | null;
  camera: CameraState;
  onCameraChange: React.Dispatch<React.SetStateAction<CameraState>>;
  settings: RenderSettings;
  showStructures: boolean;
  structures: DetectedStructure[];
  structuresLoading: boolean;
  structureStates: Record<string, StructureUserState>;
  onUpdateStructureState: (
    structureKey: string,
    patch: Partial<StructureUserState>,
  ) => void;
  enabledStructureCategories: Set<string>;
  onToggleStructureCategory: (catId: string) => void;
  onSetAllStructureCategories: (mode: "all" | "major" | "none") => void;
  onPromoteStructureToLandmark: (st: DetectedStructure) => void;
  showGrid: boolean;
  showLabels: boolean;
  toolMode: ToolMode;
  landmarks: Landmark[];
  shapes: MapShape[];
  selectedLandmarkId: string | null;
  selectedShapeId: string | null;
  draftPoints: Coord2D[];
  onDraftPointsChange: React.Dispatch<React.SetStateAction<Coord2D[]>>;
  onFinishDraftShape: (points: Coord2D[]) => void;
  onCreateLandmarkAt: (x: number, y: number, z: number) => void;
  onSelectLandmark: (id: string | null) => void;
  onSelectShape: (id: string | null) => void;
  onStartRouteFromContext: (x: number, z: number) => void;
  onHoverInspect: (info: BlockInspectInfo | null) => void;
  onLoadingProgressChange: (loadingCount: number, loadedCount: number) => void;
  canvasRefOut: React.MutableRefObject<HTMLCanvasElement | null>;
  cacheEpoch: number;
  onToast: (msg: string) => void;
}

interface ContextMenuState {
  screenX: number;
  screenY: number;
  worldX: number;
  worldZ: number;
  surfaceY: number;
}

interface ActiveStructurePopup {
  structure: DetectedStructure;
  screenX: number;
  screenY: number;
}

function rgbaBytesToBitmap(rgba: Uint8ClampedArray): Promise<ImageBitmap> {
  // Ensure clean ArrayBuffer backing for ImageData constructor
  const clamped =
    rgba.byteOffset === 0 && rgba.byteLength === 512 * 512 * 4
      ? new Uint8ClampedArray(rgba.buffer as ArrayBuffer)
      : new Uint8ClampedArray(rgba);
  const imgData = new ImageData(clamped, 512, 512);
  return createImageBitmap(imgData);
}

function pointToSegmentDist(p: Coord2D, a: Coord2D, b: Coord2D): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lenSq = dx * dx + dz * dz;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.z - a.z);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}

function pointInPolygon(p: Coord2D, poly: Coord2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const zi = poly[i].z;
    const xj = poly[j].x;
    const zj = poly[j].z;
    const intersect =
      zi > p.z !== zj > p.z && p.x < ((xj - xi) * (p.z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

const MAX_CACHED_BITMAPS = 180;

export const MapCanvas: React.FC<MapCanvasProps> = ({
  dimension,
  spawn,
  player,
  camera,
  onCameraChange,
  settings,
  showStructures,
  structures,
  structuresLoading,
  structureStates,
  onUpdateStructureState,
  enabledStructureCategories,
  onToggleStructureCategory,
  onSetAllStructureCategories,
  onPromoteStructureToLandmark,
  showGrid,
  showLabels,
  toolMode,
  landmarks,
  shapes,
  selectedLandmarkId,
  selectedShapeId,
  draftPoints,
  onDraftPointsChange,
  onFinishDraftShape,
  onCreateLandmarkAt,
  onSelectLandmark,
  onSelectShape,
  onStartRouteFromContext,
  onHoverInspect,
  onLoadingProgressChange,
  canvasRefOut,
  cacheEpoch,
  onToast,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [viewport, setViewport] = useState({ width: 1000, height: 700 });
  const [cursorWorld, setCursorWorld] = useState<Coord2D | null>(null);
  const lastCursorBlockRef = useRef<string>("");
  const lastInspectedBlockRef = useRef<string>("");
  const lastHoverYRef = useRef<number>(64);
  const [measurePoints, setMeasurePoints] = useState<Coord2D[]>([]);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [activeStructurePopup, setActiveStructurePopup] =
    useState<ActiveStructurePopup | null>(null);
  const [renderTick, setRenderTick] = useState(0);

  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Fast region lookup set `"rx,rz"`
  const existingRegions = useMemo(() => {
    const s = new Set<string>();
    for (const [rx, rz] of dimension.regions) {
      s.add(`${rx},${rz}`);
    }
    return s;
  }, [dimension]);

  // Decoded ImageBitmap cache + per-coord double-buffer so Y-slicing never flickers!
  const settingsKey = `${settings.maxY}|${settings.caveMode ? 1 : 0}|${settings.hillshade ? 1 : 0}|${settings.waterDepth ? 1 : 0}|${settings.biomeShading ? 1 : 0}`;
  const tileBitmapsRef = useRef<Map<string, ImageBitmap>>(new Map());
  const latestCoordBitmapsRef = useRef<Map<string, ImageBitmap>>(new Map());
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  const failedKeysRef = useRef<Set<string>>(new Set());
  const generationRef = useRef<number>(1);

  // Advance generation whenever settings, dimension, or cacheEpoch changes so stale Rust renders abort!
  useEffect(() => {
    const nextGen = generationRef.current + 1;
    generationRef.current = nextGen;
    mapperApi.setRenderGeneration(nextGen);
  }, [dimension.regionDir, settingsKey, cacheEpoch]);

  // Close popup when dimension changes or structures hidden
  useEffect(() => {
    if (!showStructures) {
      setActiveStructurePopup(null);
    }
  }, [showStructures, dimension.id]);

  // Count structures per category for the Chunkbase-style filter bar
  const structureCountsByCategory = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const st of structures) {
      counts[st.category] = (counts[st.category] ?? 0) + 1;
    }
    return counts;
  }, [structures]);

  const visibleStructureCategories = useMemo(() => {
    const isNether = dimension.id.endsWith("the_nether");
    const isEnd = dimension.id.endsWith("the_end");
    return STRUCTURE_CATEGORIES.filter((cat) => {
      const count = structureCountsByCategory[cat.id] ?? 0;
      if (count > 0) return true;
      if (cat.id === "modded") return false;
      if (isNether) return cat.id === "nether" || cat.id === "ruined_portal" || cat.id === "spawner";
      if (isEnd) return cat.id === "end_city";
      return cat.id !== "nether" && cat.id !== "end_city";
    });
  }, [dimension.id, structureCountsByCategory]);

  const filteredStructures = useMemo(() => {
    if (!showStructures) return [];
    return structures.filter((s) => enabledStructureCategories.has(s.category));
  }, [showStructures, structures, enabledStructureCategories]);

  // Drag state
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startScreenX: number;
    startScreenY: number;
    startCamX: number;
    startCamZ: number;
  }>({
    active: false,
    moved: false,
    startScreenX: 0,
    startScreenY: 0,
    startCamX: 0,
    startCamZ: 0,
  });

  // Reset ruler when switching out of measure mode
  useEffect(() => {
    if (toolMode !== "measure") {
      setMeasurePoints([]);
    }
  }, [toolMode]);

  // Clear bitmap caches when manual reload epoch increments
  useEffect(() => {
    if (cacheEpoch > 0) {
      const closed = new Set<ImageBitmap>();
      for (const bmp of tileBitmapsRef.current.values()) {
        if (!closed.has(bmp)) {
          closed.add(bmp);
          bmp.close();
        }
      }
      for (const bmp of latestCoordBitmapsRef.current.values()) {
        if (!closed.has(bmp)) {
          closed.add(bmp);
          bmp.close();
        }
      }
      tileBitmapsRef.current.clear();
      latestCoordBitmapsRef.current.clear();
      failedKeysRef.current.clear();
      setRenderTick((t) => t + 1);
    }
  }, [cacheEpoch]);

  // ResizeObserver for crisp HiDPI Canvas sizing
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(200, Math.floor(entry.contentRect.width));
        const h = Math.max(200, Math.floor(entry.contentRect.height));
        setViewport({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const screenToWorld = useCallback(
    (sx: number, sy: number): Coord2D => ({
      x: camera.x + (sx - viewport.width / 2) / camera.zoom,
      z: camera.z + (sy - viewport.height / 2) / camera.zoom,
    }),
    [camera.x, camera.z, camera.zoom, viewport.width, viewport.height],
  );

  const worldToScreen = useCallback(
    (wx: number, wz: number): { sx: number; sy: number } => ({
      sx: (wx - camera.x) * camera.zoom + viewport.width / 2,
      sy: (wz - camera.z) * camera.zoom + viewport.height / 2,
    }),
    [camera.x, camera.z, camera.zoom, viewport.width, viewport.height],
  );

  // Quantize visible region bounds so panning within a region does NOT restart the tile streamer!
  const halfW = viewport.width / 2 / camera.zoom;
  const halfH = viewport.height / 2 / camera.zoom;
  const streamMinRx = Math.floor((camera.x - halfW) / 512) - 1;
  const streamMaxRx = Math.floor((camera.x + halfW) / 512) + 1;
  const streamMinRz = Math.floor((camera.z - halfH) / 512) - 1;
  const streamMaxRz = Math.floor((camera.z + halfH) / 512) + 1;
  const visibleBoundsKey = `${streamMinRx},${streamMaxRx},${streamMinRz},${streamMaxRz}`;

  // Stream visible region tiles prioritized by distance to camera center
  useEffect(() => {
    let cancelled = false;
    const activeGen = generationRef.current;
    const camNow = cameraRef.current;
    const activeSettings = settingsRef.current;

    const [minRx, maxRx, minRz, maxRz] = visibleBoundsKey.split(",").map(Number);

    const needed: [number, number, number][] = [];
    const bboxCount = (maxRx - minRx + 1) * (maxRz - minRz + 1);
    if (dimension.regions.length <= bboxCount) {
      for (const [rx, rz] of dimension.regions) {
        if (rx >= minRx && rx <= maxRx && rz >= minRz && rz <= maxRz) {
          const cx = rx * 512 + 256;
          const cz = rz * 512 + 256;
          needed.push([rx, rz, Math.hypot(cx - camNow.x, cz - camNow.z)]);
        }
      }
    } else {
      for (let rz = minRz; rz <= maxRz; rz++) {
        for (let rx = minRx; rx <= maxRx; rx++) {
          if (existingRegions.has(`${rx},${rz}`)) {
            const cx = rx * 512 + 256;
            const cz = rz * 512 + 256;
            needed.push([rx, rz, Math.hypot(cx - camNow.x, cz - camNow.z)]);
          }
        }
      }
    }

    needed.sort((a, b) => a[2] - b[2]);
    const prefix = `${dimension.regionDir}|${cacheEpoch}|${settingsKey}|`;

    const queue = needed.filter(([rx, rz]) => {
      const k = `${prefix}${rx},${rz}`;
      return (
        !tileBitmapsRef.current.has(k) &&
        !inFlightKeysRef.current.has(k) &&
        !failedKeysRef.current.has(k)
      );
    });

    const countLoadedForDim = () => {
      let count = 0;
      for (const k of tileBitmapsRef.current.keys()) {
        if (k.startsWith(prefix)) count++;
      }
      return count;
    };

    onLoadingProgressChange(queue.length, countLoadedForDim());
    if (queue.length === 0) return;

    const storeBitmapLru = (exactKey: string, coordKey: string, bmp: ImageBitmap) => {
      const cache = tileBitmapsRef.current;
      const latestMap = latestCoordBitmapsRef.current;

      const prevLatest = latestMap.get(coordKey);
      latestMap.set(coordKey, bmp);

      cache.delete(exactKey);
      cache.set(exactKey, bmp);

      // Evict oldest bitmaps when exceeding cap, safely closing unused GPU textures
      while (cache.size > MAX_CACHED_BITMAPS) {
        const oldestKey = cache.keys().next().value;
        if (!oldestKey) break;
        const evicted = cache.get(oldestKey);
        cache.delete(oldestKey);
        if (evicted) {
          let stillUsedInLatest = false;
          for (const v of latestMap.values()) {
            if (v === evicted) {
              stillUsedInLatest = true;
              break;
            }
          }
          if (!stillUsedInLatest) {
            evicted.close();
          }
        }
      }

      // If prevLatest is no longer in tileBitmapsRef either, close it
      if (prevLatest && prevLatest !== bmp) {
        let stillInTileCache = false;
        for (const v of cache.values()) {
          if (v === prevLatest) {
            stillInTileCache = true;
            break;
          }
        }
        if (!stillInTileCache) {
          prevLatest.close();
        }
      }
    };

    // 2 pipelined workers match the Rust Rayon gate cleanly without IPC queue buildup
    const maxWorkers = 2;
    let cursor = 0;

    const pump = async () => {
      while (!cancelled && cursor < queue.length) {
        if (activeGen < generationRef.current) break;
        const [rx, rz] = queue[cursor++];
        const key = `${prefix}${rx},${rz}`;
        const coordKey = `${dimension.regionDir}|${rx},${rz}`;

        if (tileBitmapsRef.current.has(key) || inFlightKeysRef.current.has(key)) {
          continue;
        }
        inFlightKeysRef.current.add(key);

        try {
          const rgbaBytes = await mapperApi.renderRegionRgba(
            dimension.regionDir,
            rx,
            rz,
            activeSettings,
            activeGen,
          );
          if (cancelled || activeGen < generationRef.current) {
            continue;
          }
          const bitmap = await rgbaBytesToBitmap(rgbaBytes);
          storeBitmapLru(key, coordKey, bitmap);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!msg.includes("STALE") && activeGen === generationRef.current) {
            console.error(`Failed rendering region r.${rx}.${rz}.mca:`, err);
            failedKeysRef.current.add(key);
          }
        } finally {
          inFlightKeysRef.current.delete(key);
          if (!cancelled && activeGen === generationRef.current) {
            onLoadingProgressChange(
              Math.max(0, queue.length - cursor),
              countLoadedForDim(),
            );
            setRenderTick((t) => t + 1);
          }
        }
      }
    };

    for (let w = 0; w < Math.min(maxWorkers, queue.length); w++) {
      void pump();
    }

    return () => {
      cancelled = true;
    };
  }, [
    visibleBoundsKey,
    dimension,
    existingRegions,
    settingsKey,
    cacheEpoch,
    onLoadingProgressChange,
  ]);

  // Throttled live hover block/biome inspection (skips duplicate block coords & active drag!)
  const inspectTimerRef = useRef<number | null>(null);
  const triggerInspect = useCallback(
    (wx: number, wz: number) => {
      const bx = Math.floor(wx);
      const bz = Math.floor(wz);
      const blockKey = `${dimension.regionDir}|${settingsKey}|${bx},${bz}`;
      if (blockKey === lastInspectedBlockRef.current) {
        return;
      }

      if (inspectTimerRef.current !== null) {
        window.clearTimeout(inspectTimerRef.current);
      }
      inspectTimerRef.current = window.setTimeout(async () => {
        lastInspectedBlockRef.current = blockKey;
        const rx = Math.floor(bx / 512);
        const rz = Math.floor(bz / 512);
        if (!existingRegions.has(`${rx},${rz}`)) {
          onHoverInspect({
            x: bx,
            y: null,
            z: bz,
            chunkX: Math.floor(bx / 16),
            chunkZ: Math.floor(bz / 16),
            regionX: rx,
            regionZ: rz,
            block: null,
            biome: null,
            waterDepth: 0,
          });
          return;
        }
        try {
          const info = await mapperApi.inspectBlock(
            dimension.regionDir,
            bx,
            bz,
            settingsRef.current,
          );
          if (info.y !== null) {
            lastHoverYRef.current = info.y;
          }
          onHoverInspect(info);
        } catch {
          // ignore transient errors
        }
      }, 42);
    },
    [dimension.regionDir, existingRegions, onHoverInspect, settingsKey],
  );

  // Main 60fps Canvas Render Effect
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvasRefOut.current = canvas;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.floor(viewport.width * dpr)) {
      canvas.width = Math.floor(viewport.width * dpr);
    }
    if (canvas.height !== Math.floor(viewport.height * dpr)) {
      canvas.height = Math.floor(viewport.height * dpr);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Dark cartographic void background
    ctx.fillStyle = "#0b101b";
    ctx.fillRect(0, 0, viewport.width, viewport.height);

    const vHalfW = viewport.width / 2 / camera.zoom;
    const vHalfH = viewport.height / 2 / camera.zoom;
    const minRx = Math.floor((camera.x - vHalfW) / 512);
    const maxRx = Math.floor((camera.x + vHalfW) / 512);
    const minRz = Math.floor((camera.z - vHalfH) / 512);
    const maxRz = Math.floor((camera.z + vHalfH) / 512);

    // Pixel-crisp block rendering when zoomed >= 1.5 px/block
    ctx.imageSmoothingEnabled = camera.zoom < 1.5;
    if (camera.zoom < 1.5) {
      ctx.imageSmoothingQuality = "high";
    }

    const prefix = `${dimension.regionDir}|${cacheEpoch}|${settingsKey}|`;

    // 2. Draw Region Tiles (with seamless double-buffer fallback during Y-slicing!)
    for (let rz = minRz; rz <= maxRz; rz++) {
      for (let rx = minRx; rx <= maxRx; rx++) {
        if (!existingRegions.has(`${rx},${rz}`)) continue;
        const { sx, sy } = worldToScreen(rx * 512, rz * 512);
        const sizePx = 512 * camera.zoom;

        const key = `${prefix}${rx},${rz}`;
        const coordKey = `${dimension.regionDir}|${rx},${rz}`;
        const bmp =
          tileBitmapsRef.current.get(key) ??
          latestCoordBitmapsRef.current.get(coordKey);

        if (bmp) {
          ctx.drawImage(
            bmp,
            Math.floor(sx),
            Math.floor(sy),
            Math.ceil(sizePx + 0.4),
            Math.ceil(sizePx + 0.4),
          );
        } else {
          ctx.fillStyle = "rgba(30, 41, 59, 0.45)";
          ctx.fillRect(sx, sy, sizePx, sizePx);
          ctx.strokeStyle = "rgba(100, 116, 139, 0.25)";
          ctx.lineWidth = 1;
          ctx.strokeRect(sx + 0.5, sy + 0.5, sizePx - 1, sizePx - 1);
          if (sizePx > 72) {
            const isFailed = failedKeysRef.current.has(key);
            ctx.fillStyle = isFailed
              ? "rgba(248, 113, 113, 0.85)"
              : "rgba(148, 163, 184, 0.65)";
            ctx.font = "500 11px ui-monospace, SFMono-Regular, Menlo, monospace";
            ctx.textAlign = "center";
            ctx.fillText(
              isFailed ? `Error r.${rx}.${rz}` : `Loading r.${rx}.${rz}…`,
              sx + sizePx / 2,
              sy + sizePx / 2,
            );
          }
        }
      }
    }

    // 3. Optional Chunk & Region Grid Overlay
    if (showGrid) {
      if (camera.zoom >= 1.25) {
        const startChunkX = Math.floor((camera.x - vHalfW) / 16) * 16;
        const endChunkX = Math.ceil((camera.x + vHalfW) / 16) * 16;
        const startChunkZ = Math.floor((camera.z - vHalfH) / 16) * 16;
        const endChunkZ = Math.ceil((camera.z + vHalfH) / 16) * 16;

        ctx.strokeStyle = "rgba(255, 255, 255, 0.10)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let wx = startChunkX; wx <= endChunkX; wx += 16) {
          if (wx % 512 === 0) continue;
          const sx = Math.round(worldToScreen(wx, 0).sx) + 0.5;
          ctx.moveTo(sx, 0);
          ctx.lineTo(sx, viewport.height);
        }
        for (let wz = startChunkZ; wz <= endChunkZ; wz += 16) {
          if (wz % 512 === 0) continue;
          const sy = Math.round(worldToScreen(0, wz).sy) + 0.5;
          ctx.moveTo(0, sy);
          ctx.lineTo(viewport.width, sy);
        }
        ctx.stroke();
      }

      ctx.strokeStyle = "rgba(56, 189, 248, 0.32)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let rx = minRx; rx <= maxRx + 1; rx++) {
        const sx = Math.round(worldToScreen(rx * 512, 0).sx) + 0.5;
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, viewport.height);
      }
      for (let rz = minRz; rz <= maxRz + 1; rz++) {
        const sy = Math.round(worldToScreen(0, rz * 512).sy) + 0.5;
        ctx.moveTo(0, sy);
        ctx.lineTo(viewport.width, sy);
      }
      ctx.stroke();

      if (512 * camera.zoom >= 90) {
        ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.textAlign = "left";
        for (let rz = minRz; rz <= maxRz; rz++) {
          for (let rx = minRx; rx <= maxRx; rx++) {
            if (!existingRegions.has(`${rx},${rz}`)) continue;
            const { sx, sy } = worldToScreen(rx * 512, rz * 512);
            ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
            ctx.fillRect(sx + 4, sy + 4, 72, 16);
            ctx.fillStyle = "#7dd3fc";
            ctx.fillText(`r.${rx}.${rz}.mca`, sx + 8, sy + 15);
          }
        }
      }
    }

    // 4. Drawn Regions & Routes for Current Dimension
    const dimShapes = shapes.filter(
      (s) => s.dimension === dimension.id && s.visible && s.points.length >= 2,
    );

    for (const shape of dimShapes) {
      if (shape.kind !== "region" || shape.points.length < 3) continue;
      const isSelected = shape.id === selectedShapeId;
      ctx.save();
      ctx.beginPath();
      shape.points.forEach((pt, idx) => {
        const { sx, sy } = worldToScreen(pt.x + 0.5, pt.z + 0.5);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();

      ctx.fillStyle = `${shape.color}${isSelected ? "44" : "28"}`;
      ctx.fill();
      ctx.lineWidth = isSelected ? 3 : 2;
      ctx.strokeStyle = shape.color;
      if (shape.dashed) ctx.setLineDash([7, 5]);
      ctx.stroke();
      ctx.setLineDash([]);

      if (showLabels) {
        const center = polygonCentroid(shape.points);
        const { sx, sy } = worldToScreen(center.x, center.z);
        const area = polygonAreaBlocks(shape.points);
        const label = `${shape.title} (${area.toLocaleString()} blk²)`;
        ctx.font = "600 11px Inter, system-ui, sans-serif";
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
        ctx.beginPath();
        ctx.roundRect(sx - tw / 2 - 7, sy - 10, tw + 14, 20, 5);
        ctx.fill();
        ctx.strokeStyle = shape.color;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = "#f1f5f9";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, sx, sy);
      }
      ctx.restore();
    }

    for (const shape of dimShapes) {
      if (shape.kind !== "route") continue;
      const isSelected = shape.id === selectedShapeId;
      ctx.save();
      ctx.beginPath();
      shape.points.forEach((pt, idx) => {
        const { sx, sy } = worldToScreen(pt.x + 0.5, pt.z + 0.5);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "rgba(15, 23, 42, 0.85)";
      ctx.lineWidth = isSelected ? 6.5 : 5;
      ctx.stroke();

      ctx.strokeStyle = shape.color;
      ctx.lineWidth = isSelected ? 3.5 : 2.5;
      if (shape.dashed) ctx.setLineDash([8, 6]);
      ctx.stroke();
      ctx.setLineDash([]);

      for (const pt of shape.points) {
        const { sx, sy } = worldToScreen(pt.x + 0.5, pt.z + 0.5);
        ctx.fillStyle = shape.color;
        ctx.beginPath();
        ctx.arc(sx, sy, isSelected ? 4.2 : 3, 0, Math.PI * 2);
        ctx.fill();
      }

      if (showLabels && shape.points.length >= 2) {
        const midIdx = Math.floor(shape.points.length / 2);
        const a = shape.points[midIdx - 1];
        const b = shape.points[midIdx];
        const { sx, sy } = worldToScreen((a.x + b.x) / 2, (a.z + b.z) / 2);
        const dist = routeLengthBlocks(shape.points);
        const label = `${shape.title} • ${dist}m`;
        ctx.font = "600 11px Inter, system-ui, sans-serif";
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = "rgba(15, 23, 42, 0.86)";
        ctx.beginPath();
        ctx.roundRect(sx - tw / 2 - 6, sy - 10, tw + 12, 20, 5);
        ctx.fill();
        ctx.strokeStyle = shape.color;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = "#f8fafc";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, sx, sy);
      }
      ctx.restore();
    }

    // 5. Structure Finder Overlay (Chunkbase-style square badges + Completed dimming + Village 5-star ratings!)
    if (showStructures && filteredStructures.length > 0) {
      ctx.save();
      const boxSize = 23;
      const halfBox = boxSize / 2;

      for (const st of filteredStructures) {
        const { sx, sy } = worldToScreen(st.x + 0.5, st.z + 0.5);
        if (
          sx < -36 ||
          sx > viewport.width + 36 ||
          sy < -36 ||
          sy > viewport.height + 36
        ) {
          continue;
        }
        const meta = getStructureMeta(st.category);
        const isSelected = activeStructurePopup?.structure.id === st.id;
        const stKey = `${dimension.id}|${st.id}`;
        const userState = structureStates[stKey];
        const isCompleted = Boolean(userState?.completed);
        const rating = userState?.rating ?? 0;

        ctx.save();
        if (isCompleted) {
          ctx.globalAlpha = isSelected ? 0.68 : 0.30;
        }

        // Outer shadow + square badge
        ctx.fillStyle = "rgba(2, 6, 23, 0.85)";
        ctx.beginPath();
        ctx.roundRect(
          sx - halfBox - 1,
          sy - halfBox - 1,
          boxSize + 2,
          boxSize + 2,
          5,
        );
        ctx.fill();

        ctx.fillStyle = isCompleted ? "#111827" : meta.bgColor;
        ctx.beginPath();
        ctx.roundRect(sx - halfBox, sy - halfBox, boxSize, boxSize, 4);
        ctx.fill();

        ctx.strokeStyle = isSelected
          ? "#ffffff"
          : isCompleted
            ? "#64748b"
            : meta.color;
        ctx.lineWidth = isSelected ? 2.4 : 1.6;
        ctx.stroke();

        ctx.font = "13px system-ui, Apple Color Emoji, Segoe UI Emoji, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#ffffff";
        ctx.fillText(meta.glyph, sx, sy + 0.5);

        // Completed checkmark corner badge
        if (isCompleted) {
          ctx.fillStyle = "#10b981";
          ctx.beginPath();
          ctx.arc(sx + halfBox - 2, sy - halfBox + 2, 5.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.font = "800 8px Inter, system-ui, sans-serif";
          ctx.fillStyle = "#022c22";
          ctx.fillText("✓", sx + halfBox - 2, sy - halfBox + 2.5);
        }

        // Village 5-Star Rating Pill above the icon!
        if (st.category === "village" && rating >= 1 && rating <= 5) {
          const stars = "★".repeat(rating);
          ctx.font = "700 9.5px system-ui, sans-serif";
          const stw = ctx.measureText(stars).width;
          ctx.fillStyle = "rgba(15, 23, 42, 0.90)";
          ctx.beginPath();
          ctx.roundRect(
            sx - stw / 2 - 4,
            sy - halfBox - 15,
            stw + 8,
            12.5,
            3.5,
          );
          ctx.fill();
          ctx.strokeStyle = "rgba(250, 204, 21, 0.55)";
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = "#facc15";
          ctx.fillText(stars, sx, sy - halfBox - 8.5);
        }

        if (isSelected || (showLabels && camera.zoom >= 1.5)) {
          const lbl = isCompleted ? `${st.label} ✓` : st.label;
          ctx.font = "600 10px Inter, system-ui, sans-serif";
          const tw = ctx.measureText(lbl).width;
          ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
          ctx.beginPath();
          ctx.roundRect(sx - tw / 2 - 5, sy + halfBox + 3, tw + 10, 16, 4);
          ctx.fill();
          ctx.fillStyle = "#e2e8f0";
          ctx.fillText(lbl, sx, sy + halfBox + 11);
        }

        ctx.restore();
      }
      ctx.restore();
    }

    // 6. Draft Route / Region Preview
    if ((toolMode === "route" || toolMode === "region") && draftPoints.length > 0) {
      ctx.save();
      const previewPts = cursorWorld ? [...draftPoints, cursorWorld] : draftPoints;
      ctx.beginPath();
      previewPts.forEach((pt, idx) => {
        const { sx, sy } = worldToScreen(pt.x, pt.z);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      if (toolMode === "region" && previewPts.length >= 3) {
        ctx.closePath();
        ctx.fillStyle = "rgba(56, 189, 248, 0.20)";
        ctx.fill();
      }
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
      for (const pt of draftPoints) {
        const { sx, sy } = worldToScreen(pt.x, pt.z);
        ctx.fillStyle = "#38bdf8";
        ctx.beginPath();
        ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 7. Ruler / Distance Measurement Tool
    if (toolMode === "measure" && measurePoints.length > 0) {
      const p1 = measurePoints[0];
      const p2 = measurePoints[1] ?? cursorWorld;
      if (p2) {
        ctx.save();
        const s1 = worldToScreen(p1.x, p1.z);
        const s2 = worldToScreen(p2.x, p2.z);
        ctx.strokeStyle = "#f43f5e";
        ctx.lineWidth = 2.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(s1.sx, s1.sy);
        ctx.lineTo(s2.sx, s2.sy);
        ctx.stroke();
        ctx.setLineDash([]);

        for (const s of [s1, s2]) {
          ctx.fillStyle = "#f43f5e";
          ctx.beginPath();
          ctx.arc(s.sx, s.sy, 4.5, 0, Math.PI * 2);
          ctx.fill();
        }

        const dx = p2.x - p1.x;
        const dz = p2.z - p1.z;
        const dist = Math.hypot(dx, dz);
        const chunks = (dist / 16).toFixed(1);
        const label = `${Math.round(dist)} blocks (${chunks} chunks • ΔX ${Math.round(dx)}, ΔZ ${Math.round(dz)})`;
        const mx = (s1.sx + s2.sx) / 2;
        const my = (s1.sy + s2.sy) / 2 - 14;
        ctx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
        ctx.beginPath();
        ctx.roundRect(mx - tw / 2 - 8, my - 11, tw + 16, 22, 6);
        ctx.fill();
        ctx.strokeStyle = "#f43f5e";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = "#ffe4e6";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, mx, my);
        ctx.restore();
      }
    }

    // 8. World Spawn Marker (Overworld)
    if (spawn && dimension.id === "minecraft:overworld") {
      const { sx, sy } = worldToScreen(spawn.x + 0.5, spawn.z + 0.5);
      ctx.save();
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(sx - 12, sy);
      ctx.lineTo(sx + 12, sy);
      ctx.moveTo(sx, sy - 12);
      ctx.lineTo(sx, sy + 12);
      ctx.stroke();
      if (showLabels) {
        ctx.font = "600 10px Inter, system-ui, sans-serif";
        ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
        ctx.fillRect(sx + 10, sy - 9, 44, 16);
        ctx.fillStyle = "#fde047";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText("Spawn", sx + 14, sy - 1);
      }
      ctx.restore();
    }

    // 9. Player Position Marker (with live heading arrow if yaw is present!)
    if (player && player.dimension === dimension.id) {
      const { sx, sy } = worldToScreen(player.x + 0.5, player.z + 0.5);
      ctx.save();

      // Pulse halo
      ctx.fillStyle = "rgba(16, 185, 129, 0.28)";
      ctx.beginPath();
      ctx.arc(sx, sy, 13, 0, Math.PI * 2);
      ctx.fill();

      ctx.translate(sx, sy);
      if (typeof player.yaw === "number" && Number.isFinite(player.yaw)) {
        // Minecraft yaw 0 = +Z (south), 90 = -X (west), 180 = -Z (north), -90 = +X (east)
        const rad = ((player.yaw + 180) * Math.PI) / 180;
        ctx.rotate(rad);
        ctx.beginPath();
        ctx.moveTo(0, -10);
        ctx.lineTo(7, 8);
        ctx.lineTo(0, 4.5);
        ctx.lineTo(-7, 8);
        ctx.closePath();
        ctx.fillStyle = "#10b981";
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, 7, 0, Math.PI * 2);
        ctx.fillStyle = "#10b981";
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();

      if (showLabels) {
        ctx.save();
        const pLabel = "Player";
        ctx.font = "700 10.5px Inter, system-ui, sans-serif";
        const tw = ctx.measureText(pLabel).width;
        ctx.fillStyle = "rgba(6, 78, 59, 0.92)";
        ctx.beginPath();
        ctx.roundRect(sx - tw / 2 - 6, sy - 27, tw + 12, 16, 4);
        ctx.fill();
        ctx.strokeStyle = "#34d399";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = "#ecfdf5";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(pLabel, sx, sy - 19);
        ctx.restore();
      }
    }

    // 10. Point Landmarks (Waypoints & Linked Portals)
    const dimLandmarks = landmarks.filter(
      (lm) => lm.dimension === dimension.id && lm.visible,
    );

    for (const lm of dimLandmarks) {
      const { sx, sy } = worldToScreen(lm.x + 0.5, lm.z + 0.5);
      if (
        sx < -80 ||
        sx > viewport.width + 80 ||
        sy < -80 ||
        sy > viewport.height + 80
      ) {
        continue;
      }
      const isSelected = lm.id === selectedLandmarkId;
      const isPortalLinked = Boolean(lm.linkedLandmarkId);
      const isLmCompleted = Boolean(lm.completed);
      const lmRating = lm.rating ?? 0;

      ctx.save();
      if (isLmCompleted) {
        ctx.globalAlpha = isSelected ? 0.72 : 0.36;
      }

      if (isPortalLinked) {
        ctx.strokeStyle = "rgba(192, 132, 252, 0.65)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy - 14, isSelected ? 19 : 16, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (isSelected) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(sx, sy - 14, 16, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = lm.color || "#f59e0b";
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - 9, sy - 10);
      ctx.arc(sx, sy - 15, 11.5, Math.PI * 0.82, Math.PI * 0.18, false);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.font = "12px system-ui, Apple Color Emoji, Segoe UI Emoji, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(iconGlyph(lm.icon), sx, sy - 15);

      if (lmRating >= 1 && lmRating <= 5) {
        const stars = "★".repeat(lmRating);
        ctx.font = "700 9.5px system-ui, sans-serif";
        const stw = ctx.measureText(stars).width;
        ctx.fillStyle = "rgba(15, 23, 42, 0.90)";
        ctx.beginPath();
        ctx.roundRect(sx - stw / 2 - 4, sy - 41, stw + 8, 12.5, 3.5);
        ctx.fill();
        ctx.fillStyle = "#facc15";
        ctx.fillText(stars, sx, sy - 34.5);
      }

      if (showLabels || isSelected) {
        const label = isLmCompleted ? `${lm.title} ✓` : lm.title;
        ctx.font = `${isSelected ? 700 : 600} 11px Inter, system-ui, sans-serif`;
        const tw = ctx.measureText(label).width;
        const pillW = tw + 12;
        const pillX = sx - pillW / 2;
        const pillY = sy + 4;

        ctx.fillStyle = isSelected
          ? "rgba(15, 23, 42, 0.96)"
          : "rgba(15, 23, 42, 0.82)";
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, pillW, 19, 5);
        ctx.fill();
        ctx.strokeStyle = isSelected ? lm.color : "rgba(148, 163, 184, 0.35)";
        ctx.lineWidth = isSelected ? 1.5 : 1;
        ctx.stroke();

        ctx.fillStyle = "#f8fafc";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, sx, pillY + 9.5);
      }

      ctx.restore();
    }

    // 11. Hovered Block Highlight Square when zoomed in
    if (cursorWorld && camera.zoom >= 3) {
      const bx = Math.floor(cursorWorld.x);
      const bz = Math.floor(cursorWorld.z);
      const { sx, sy } = worldToScreen(bx, bz);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.75)";
      ctx.lineWidth = 1.2;
      ctx.strokeRect(sx, sy, camera.zoom, camera.zoom);
    }

    ctx.restore();
  }, [
    viewport,
    camera,
    dimension,
    existingRegions,
    settingsKey,
    cacheEpoch,
    showStructures,
    filteredStructures,
    structureStates,
    activeStructurePopup,
    showGrid,
    showLabels,
    shapes,
    landmarks,
    selectedLandmarkId,
    selectedShapeId,
    toolMode,
    draftPoints,
    measurePoints,
    cursorWorld,
    spawn,
    player,
    worldToScreen,
    canvasRefOut,
    renderTick,
  ]);

  // Mouse handlers
  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    setContextMenu(null);
    setActiveStructurePopup(null);
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const factor = e.deltaY < 0 ? 1.22 : 1 / 1.22;
    onCameraChange((prev) => {
      const nextZoom = Math.max(0.08, Math.min(32, prev.zoom * factor));
      const wxBefore = prev.x + (sx - viewport.width / 2) / prev.zoom;
      const wzBefore = prev.z + (sy - viewport.height / 2) / prev.zoom;
      const nextX = wxBefore - (sx - viewport.width / 2) / nextZoom;
      const nextZ = wzBefore - (sy - viewport.height / 2) / nextZoom;
      return { x: nextX, z: nextZ, zoom: nextZoom };
    });
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button === 2) return;
    setContextMenu(null);

    if (e.button === 0 || e.button === 1) {
      dragRef.current = {
        active: true,
        moved: false,
        startScreenX: e.clientX,
        startScreenY: e.clientY,
        startCamX: camera.x,
        startCamZ: camera.z,
      };
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startScreenX;
      const dy = e.clientY - dragRef.current.startScreenY;
      if (Math.hypot(dx, dy) > 4) {
        dragRef.current.moved = true;
      }
      if (dragRef.current.moved) {
        if (activeStructurePopup) setActiveStructurePopup(null);
        onCameraChange((prev) => ({
          ...prev,
          x: dragRef.current.startCamX - dx / prev.zoom,
          z: dragRef.current.startCamZ - dy / prev.zoom,
        }));
        return;
      }
    }

    const w = screenToWorld(sx, sy);

    // Only update React cursorWorld state when rubber-banding or zoomed in >= 3x on a new block!
    const needsLiveCursor =
      toolMode === "route" || toolMode === "region" || toolMode === "measure";
    if (needsLiveCursor) {
      setCursorWorld(w);
    } else if (camera.zoom >= 3) {
      const bKey = `${Math.floor(w.x)},${Math.floor(w.z)}`;
      if (bKey !== lastCursorBlockRef.current) {
        lastCursorBlockRef.current = bKey;
        setCursorWorld(w);
      }
    } else if (cursorWorld !== null) {
      lastCursorBlockRef.current = "";
      setCursorWorld(null);
    }

    triggerInspect(w.x, w.z);
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    if (wasMoved || e.button !== 0) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const w = screenToWorld(sx, sy);
    const bx = Math.floor(w.x);
    const bz = Math.floor(w.z);

    if (toolMode === "pin") {
      onCreateLandmarkAt(bx, lastHoverYRef.current, bz);
      return;
    }

    if (toolMode === "route" || toolMode === "region") {
      onDraftPointsChange((prev) => [...prev, { x: bx, z: bz }]);
      return;
    }

    if (toolMode === "measure") {
      setMeasurePoints((prev) =>
        prev.length >= 2 ? [{ x: bx, z: bz }] : [...prev, { x: bx, z: bz }],
      );
      return;
    }

    // In Pan mode: check Landmarks first, then Structure Finder badges, then Routes, then Regions
    const dimLandmarks = landmarks.filter(
      (lm) => lm.dimension === dimension.id && lm.visible,
    );
    for (let i = dimLandmarks.length - 1; i >= 0; i--) {
      const lm = dimLandmarks[i];
      const pos = worldToScreen(lm.x + 0.5, lm.z + 0.5);
      if (Math.hypot(sx - pos.sx, sy - (pos.sy - 13)) <= 16) {
        setActiveStructurePopup(null);
        onSelectLandmark(lm.id);
        return;
      }
    }

    if (showStructures && filteredStructures.length > 0) {
      for (let i = filteredStructures.length - 1; i >= 0; i--) {
        const st = filteredStructures[i];
        const pos = worldToScreen(st.x + 0.5, st.z + 0.5);
        if (Math.abs(sx - pos.sx) <= 13 && Math.abs(sy - pos.sy) <= 13) {
          setActiveStructurePopup({
            structure: st,
            screenX: pos.sx,
            screenY: pos.sy,
          });
          return;
        }
      }
    }

    setActiveStructurePopup(null);

    const hitToleranceWorld = 9 / camera.zoom;
    const dimShapes = shapes.filter(
      (s) => s.dimension === dimension.id && s.visible && s.points.length >= 2,
    );
    for (const shape of dimShapes) {
      if (shape.kind === "route") {
        for (let i = 1; i < shape.points.length; i++) {
          if (
            pointToSegmentDist(w, shape.points[i - 1], shape.points[i]) <=
            hitToleranceWorld
          ) {
            onSelectShape(shape.id);
            return;
          }
        }
      }
    }
    for (const shape of dimShapes) {
      if (shape.kind === "region" && shape.points.length >= 3) {
        if (pointInPolygon(w, shape.points)) {
          onSelectShape(shape.id);
          return;
        }
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (toolMode === "route" && draftPoints.length >= 2) {
      e.preventDefault();
      onFinishDraftShape(draftPoints);
      return;
    }
    if (toolMode === "region" && draftPoints.length >= 3) {
      e.preventDefault();
      onFinishDraftShape(draftPoints);
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    setActiveStructurePopup(null);
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const w = screenToWorld(sx, sy);
    setContextMenu({
      screenX: sx,
      screenY: sy,
      worldX: Math.floor(w.x),
      worldZ: Math.floor(w.z),
      surfaceY: lastHoverYRef.current,
    });
  };

  const portalCalc = contextMenu
    ? convertPortalCoords(contextMenu.worldX, contextMenu.worldZ, dimension.id)
    : null;

  return (
    <div ref={containerRef} className="map-canvas-shell">
      <canvas
        ref={canvasRef}
        className={`map-canvas tool-${toolMode}`}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        onMouseLeave={() => onHoverInspect(null)}
      />

      {/* Chunkbase-Style Toggleable Structure Filter Bar */}
      {showStructures && (
        <div className="structure-filter-bar">
          <div className="structure-bar-summary">
            <strong>
              {structuresLoading
                ? "Scanning .mca chunks…"
                : `${filteredStructures.length} / ${structures.length} structures`}
            </strong>
            <div className="structure-bar-presets">
              <button
                type="button"
                className="btn-tiny"
                onClick={() => onSetAllStructureCategories("major")}
                title="Enable major surface & rare structures (hide noisy mineshafts/spawners)"
              >
                Major
              </button>
              <button
                type="button"
                className="btn-tiny"
                onClick={() => onSetAllStructureCategories("all")}
                title="Show all structure & spawner types"
              >
                All
              </button>
              <button
                type="button"
                className="btn-tiny"
                onClick={() => onSetAllStructureCategories("none")}
                title="Uncheck all categories"
              >
                None
              </button>
            </div>
          </div>

          <div className="structure-tile-strip">
            {visibleStructureCategories.map((cat) => {
              const enabled = enabledStructureCategories.has(cat.id);
              const count = structureCountsByCategory[cat.id] ?? 0;
              const isNoisyDefaultOff = !DEFAULT_ENABLED_STRUCTURE_CATEGORIES.has(
                cat.id,
              );
              return (
                <button
                  key={cat.id}
                  type="button"
                  className={`structure-filter-tile ${enabled ? "active" : ""}`}
                  style={
                    enabled
                      ? {
                          borderColor: cat.color,
                          backgroundColor: `${cat.bgColor}ee`,
                        }
                      : undefined
                  }
                  onClick={() => onToggleStructureCategory(cat.id)}
                  title={`${cat.label} (${count} found in explored chunks)${isNoisyDefaultOff ? " — click to toggle" : ""}`}
                >
                  <span className="sf-glyph">{cat.glyph}</span>
                  <span className="sf-name">{cat.shortLabel}</span>
                  <span className="sf-count">{count}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Floating Structure Click Card */}
      {activeStructurePopup && (() => {
        const st = activeStructurePopup.structure;
        const stKey = `${dimension.id}|${st.id}`;
        const curState = structureStates[stKey];
        const isCompleted = Boolean(curState?.completed);
        const curRating = curState?.rating ?? 0;

        return (
          <div
            className="structure-popup-card"
            style={{
              left: Math.max(
                12,
                Math.min(activeStructurePopup.screenX - 122, viewport.width - 260),
              ),
              top: Math.max(
                58,
                Math.min(activeStructurePopup.screenY + 16, viewport.height - 215),
              ),
            }}
          >
            <div className="sp-header">
              <span>
                {getStructureMeta(st.category).glyph}{" "}
                <strong>{st.label}</strong>
              </span>
              <button
                type="button"
                className="sp-close"
                onClick={() => setActiveStructurePopup(null)}
              >
                ×
              </button>
            </div>
            <div className="sp-coords">
              X {st.x}, Y {st.y}, Z {st.z}
            </div>
            <div className="sp-id">{st.structureId}</div>

            <label className="sp-completed-toggle">
              <input
                type="checkbox"
                checked={isCompleted}
                onChange={(e) =>
                  onUpdateStructureState(stKey, {
                    completed: e.target.checked,
                  })
                }
              />
              <span>Completed</span>
            </label>

            {st.category === "village" && (
              <div className="village-rating-row sp-rating-row">
                <span className="vr-label">Rating:</span>
                <div
                  className="star-rating-group"
                  role="group"
                  aria-label="Village 5-star rating"
                >
                  {[1, 2, 3, 4, 5].map((starVal) => {
                    const active = curRating >= starVal;
                    return (
                      <button
                        key={starVal}
                        type="button"
                        className={`rating-star-btn ${active ? "filled" : ""}`}
                        title={`Rate ${starVal} star${starVal > 1 ? "s" : ""} (click again to clear)`}
                        onClick={() =>
                          onUpdateStructureState(stKey, {
                            rating: curRating === starVal ? null : starVal,
                          })
                        }
                      >
                        ★
                      </button>
                    );
                  })}
                  {curRating > 0 && (
                    <span className="rating-num">{curRating}/5</span>
                  )}
                </div>
              </div>
            )}

            <div className="sp-actions">
              <button
                type="button"
                className="btn-xs"
                onClick={() => {
                  const cmd = `/tp @s ${st.x} ${st.y} ${st.z}`;
                  void navigator.clipboard?.writeText(cmd);
                  onToast(`Copied: ${cmd}`);
                }}
              >
                📋 Copy /tp
              </button>
              <button
                type="button"
                className="btn-xs primary"
                onClick={() => {
                  onPromoteStructureToLandmark(st);
                  setActiveStructurePopup(null);
                }}
              >
                📍 Save as Pin
              </button>
            </div>
          </div>
        );
      })()}

      {/* Floating Banner while Drawing Routes / Regions */}
      {(toolMode === "route" || toolMode === "region") && (
        <div
          className="draft-banner"
          style={showStructures ? { top: 64 } : undefined}
        >
          <span>
            {toolMode === "route" ? "Drawing Route" : "Drawing Region"} •{" "}
            <strong>{draftPoints.length}</strong>{" "}
            {draftPoints.length === 1 ? "point" : "points"}
            {toolMode === "route" && draftPoints.length >= 2 && (
              <> ({routeLengthBlocks(draftPoints)} blocks)</>
            )}
          </span>
          <div className="draft-banner-actions">
            {draftPoints.length > 0 && (
              <button
                type="button"
                className="btn-xs"
                onClick={() => onDraftPointsChange((p) => p.slice(0, -1))}
              >
                Undo Point
              </button>
            )}
            <button
              type="button"
              className="btn-xs primary"
              disabled={
                (toolMode === "route" && draftPoints.length < 2) ||
                (toolMode === "region" && draftPoints.length < 3)
              }
              onClick={() => onFinishDraftShape(draftPoints)}
            >
              Finish & Save
            </button>
            <button
              type="button"
              className="btn-xs"
              onClick={() => onDraftPointsChange([])}
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Zoom +/- Floating Corner Controls */}
      <div className="zoom-controls">
        <button
          type="button"
          title="Zoom In (+)"
          onClick={() =>
            onCameraChange((c) => ({ ...c, zoom: Math.min(32, c.zoom * 1.4) }))
          }
        >
          +
        </button>
        <button
          type="button"
          title="1:1 Pixel Scale"
          onClick={() => onCameraChange((c) => ({ ...c, zoom: 1 }))}
        >
          1:1
        </button>
        <button
          type="button"
          title="Zoom Out (-)"
          onClick={() =>
            onCameraChange((c) => ({ ...c, zoom: Math.max(0.08, c.zoom / 1.4) }))
          }
        >
          −
        </button>
      </div>

      {/* Right-Click Cartographic Context Menu */}
      {contextMenu && (
        <div
          className="map-context-menu"
          style={{
            left: Math.min(contextMenu.screenX, viewport.width - 235),
            top: Math.min(contextMenu.screenY, viewport.height - 195),
          }}
        >
          <div className="ctx-header">
            X {contextMenu.worldX}, Y {contextMenu.surfaceY}, Z {contextMenu.worldZ}
          </div>
          <button
            type="button"
            onClick={() => {
              onCreateLandmarkAt(
                contextMenu.worldX,
                contextMenu.surfaceY,
                contextMenu.worldZ,
              );
              setContextMenu(null);
            }}
          >
            📍 Add Landmark Here
          </button>
          <button
            type="button"
            onClick={() => {
              onStartRouteFromContext(contextMenu.worldX, contextMenu.worldZ);
              setContextMenu(null);
            }}
          >
            〰️ Start Route Here
          </button>
          <button
            type="button"
            onClick={() => {
              const cmd = `/tp @s ${contextMenu.worldX} ${contextMenu.surfaceY} ${contextMenu.worldZ}`;
              void navigator.clipboard?.writeText(cmd);
              onToast(`Copied: ${cmd}`);
              setContextMenu(null);
            }}
          >
            📋 Copy /tp Command
          </button>
          {portalCalc && (
            <button
              type="button"
              onClick={() => {
                const txt = `${portalCalc.targetLabel}: X ${portalCalc.x}, Z ${portalCalc.z}`;
                void navigator.clipboard?.writeText(`${portalCalc.x} ${portalCalc.z}`);
                onToast(`8:1 ${txt} (copied)`);
                setContextMenu(null);
              }}
            >
              🌀 {portalCalc.targetLabel}: {portalCalc.x}, {portalCalc.z}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
