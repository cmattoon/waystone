import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { mapperApi } from "../bridge";
import {
  convertPortalCoords,
  iconGlyph,
  polygonAreaBlocks,
  polygonCentroid,
  routeLengthBlocks,
} from "../constants";
import type {
  BlockInspectInfo,
  CameraState,
  Coord2D,
  DimensionSummary,
  Landmark,
  MapShape,
  RenderSettings,
  ToolMode,
} from "../types";

interface MapCanvasProps {
  dimension: DimensionSummary;
  spawn: { x: number; y: number; z: number } | null;
  camera: CameraState;
  onCameraChange: React.Dispatch<React.SetStateAction<CameraState>>;
  settings: RenderSettings;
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

function decodeDataUrlToBitmap(dataUrl: string): Promise<ImageBitmap> {
  const commaIdx = dataUrl.indexOf(",");
  const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binStr = atob(b64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: "image/png" });
  return createImageBitmap(blob);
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

export const MapCanvas: React.FC<MapCanvasProps> = ({
  dimension,
  spawn,
  camera,
  onCameraChange,
  settings,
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
  const [lastHoverY, setLastHoverY] = useState<number>(64);
  const [measurePoints, setMeasurePoints] = useState<Coord2D[]>([]);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [renderTick, setRenderTick] = useState(0);

  // Fast region lookup set `"rx,rz"`
  const existingRegions = useMemo(() => {
    const s = new Set<string>();
    for (const [rx, rz] of dimension.regions) {
      s.add(`${rx},${rz}`);
    }
    return s;
  }, [dimension]);

  // Decoded ImageBitmap cache keyed by `${regionDir}|${cacheEpoch}|${settingsKey}|${rx},${rz}`
  const settingsKey = `${settings.maxY}|${settings.caveMode ? 1 : 0}|${settings.hillshade ? 1 : 0}|${settings.waterDepth ? 1 : 0}|${settings.biomeShading ? 1 : 0}`;
  const tileBitmapsRef = useRef<Map<string, ImageBitmap>>(new Map());
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  const failedKeysRef = useRef<Set<string>>(new Set());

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

  // Clear bitmap cache when manual reload epoch increments
  useEffect(() => {
    if (cacheEpoch > 0) {
      tileBitmapsRef.current.clear();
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

  // Stream visible region tiles prioritized by distance to camera center
  useEffect(() => {
    let cancelled = false;
    const halfW = viewport.width / 2 / camera.zoom;
    const halfH = viewport.height / 2 / camera.zoom;
    const minRx = Math.floor((camera.x - halfW) / 512) - 1;
    const maxRx = Math.floor((camera.x + halfW) / 512) + 1;
    const minRz = Math.floor((camera.z - halfH) / 512) - 1;
    const maxRz = Math.floor((camera.z + halfH) / 512) + 1;

    const needed: [number, number, number][] = [];
    // If region count is modest (<= 64) or zoomed out, only iterate existing regions when smaller than bounding box!
    const bboxCount = (maxRx - minRx + 1) * (maxRz - minRz + 1);
    if (dimension.regions.length <= bboxCount) {
      for (const [rx, rz] of dimension.regions) {
        if (rx >= minRx && rx <= maxRx && rz >= minRz && rz <= maxRz) {
          const cx = rx * 512 + 256;
          const cz = rz * 512 + 256;
          needed.push([rx, rz, Math.hypot(cx - camera.x, cz - camera.z)]);
        }
      }
    } else {
      for (let rz = minRz; rz <= maxRz; rz++) {
        for (let rx = minRx; rx <= maxRx; rx++) {
          if (existingRegions.has(`${rx},${rz}`)) {
            const cx = rx * 512 + 256;
            const cz = rz * 512 + 256;
            needed.push([rx, rz, Math.hypot(cx - camera.x, cz - camera.z)]);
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

    onLoadingProgressChange(
      inFlightKeysRef.current.size + queue.length,
      countLoadedForDim(),
    );

    if (queue.length === 0) return;

    const maxWorkers = 4;
    let cursor = 0;

    const pump = async () => {
      while (!cancelled && cursor < queue.length) {
        const [rx, rz] = queue[cursor++];
        const key = `${prefix}${rx},${rz}`;
        if (tileBitmapsRef.current.has(key) || inFlightKeysRef.current.has(key)) {
          continue;
        }
        inFlightKeysRef.current.add(key);
        onLoadingProgressChange(
          inFlightKeysRef.current.size + Math.max(0, queue.length - cursor),
          countLoadedForDim(),
        );

        try {
          const rendered = await mapperApi.renderRegionTile(
            dimension.regionDir,
            rx,
            rz,
            settings,
          );
          const bitmap = await decodeDataUrlToBitmap(rendered.imageDataUrl);
          tileBitmapsRef.current.set(key, bitmap);
        } catch (err) {
          console.error(`Failed rendering region r.${rx}.${rz}.mca:`, err);
          failedKeysRef.current.add(key);
        } finally {
          inFlightKeysRef.current.delete(key);
          if (!cancelled) {
            onLoadingProgressChange(
              inFlightKeysRef.current.size + Math.max(0, queue.length - cursor),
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
    camera.x,
    camera.z,
    camera.zoom,
    viewport.width,
    viewport.height,
    dimension,
    existingRegions,
    settings,
    settingsKey,
    cacheEpoch,
    onLoadingProgressChange,
  ]);

  // Throttled live hover block/biome inspection
  const inspectTimerRef = useRef<number | null>(null);
  const triggerInspect = useCallback(
    (wx: number, wz: number) => {
      if (inspectTimerRef.current !== null) {
        window.clearTimeout(inspectTimerRef.current);
      }
      inspectTimerRef.current = window.setTimeout(async () => {
        const bx = Math.floor(wx);
        const bz = Math.floor(wz);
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
            settings,
          );
          if (info.y !== null) {
            setLastHoverY(info.y);
          }
          onHoverInspect(info);
        } catch {
          // ignore transient errors
        }
      }, 24);
    },
    [dimension.regionDir, existingRegions, onHoverInspect, settings],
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

    // 1. Dark cartographic void background with subtle grid texture
    ctx.fillStyle = "#0b101b";
    ctx.fillRect(0, 0, viewport.width, viewport.height);

    const halfW = viewport.width / 2 / camera.zoom;
    const halfH = viewport.height / 2 / camera.zoom;
    const minRx = Math.floor((camera.x - halfW) / 512);
    const maxRx = Math.floor((camera.x + halfW) / 512);
    const minRz = Math.floor((camera.z - halfH) / 512);
    const maxRz = Math.floor((camera.z + halfH) / 512);

    // Pixel-crisp block rendering when zoomed >= 1.5 px/block (uNmINeD signature look!)
    ctx.imageSmoothingEnabled = camera.zoom < 1.5;
    if (camera.zoom < 1.5) {
      ctx.imageSmoothingQuality = "high";
    }

    const prefix = `${dimension.regionDir}|${cacheEpoch}|${settingsKey}|`;

    // 2. Draw Region Tiles (and subtle placeholder boxes for pending regions)
    for (let rz = minRz; rz <= maxRz; rz++) {
      for (let rx = minRx; rx <= maxRx; rx++) {
        if (!existingRegions.has(`${rx},${rz}`)) continue;
        const { sx, sy } = worldToScreen(rx * 512, rz * 512);
        const sizePx = 512 * camera.zoom;

        const key = `${prefix}${rx},${rz}`;
        const bmp = tileBitmapsRef.current.get(key);
        if (bmp) {
          // Slight overlap rounding prevents hairline seam artifacts at fractional zooms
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
      // Chunk grid (16x16) when zoomed in enough
      if (camera.zoom >= 1.25) {
        const startChunkX = Math.floor((camera.x - halfW) / 16) * 16;
        const endChunkX = Math.ceil((camera.x + halfW) / 16) * 16;
        const startChunkZ = Math.floor((camera.z - halfH) / 16) * 16;
        const endChunkZ = Math.ceil((camera.z + halfH) / 16) * 16;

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

      // Region grid (512x512)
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

    // Draw Regions first (below routes & pins)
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

    // Draw Routes (polylines with distance label)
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
      // Dark casing for crisp legibility over bright snow/sand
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

      // Vertex dots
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

    // 5. Draft Route / Region Preview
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

    // 6. Ruler / Distance Measurement Tool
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

    // 7. World Spawn Marker (Overworld)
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

    // 8. Point Landmarks (Waypoints & Linked Portals)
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

      ctx.save();

      // Linked portal halo
      if (isPortalLinked) {
        ctx.strokeStyle = "rgba(192, 132, 252, 0.65)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy - 14, isSelected ? 19 : 16, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Selection ring
      if (isSelected) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(sx, sy - 14, 16, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Teardrop pin body pointing directly to exact block (sx, sy)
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

      // Glyph inside pin head
      ctx.font = "12px system-ui, Apple Color Emoji, Segoe UI Emoji, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(iconGlyph(lm.icon), sx, sy - 15);

      // Label pill
      if (showLabels || isSelected) {
        const label = lm.title;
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

    // 9. Hovered Block Highlight Square when zoomed in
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
    worldToScreen,
    canvasRefOut,
    renderTick,
  ]);

  // Mouse handlers
  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    setContextMenu(null);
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
    if (e.button === 2) return; // handled by context menu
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
    const w = screenToWorld(sx, sy);
    setCursorWorld(w);
    triggerInspect(w.x, w.z);

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startScreenX;
      const dy = e.clientY - dragRef.current.startScreenY;
      if (Math.hypot(dx, dy) > 4) {
        dragRef.current.moved = true;
      }
      if (dragRef.current.moved) {
        onCameraChange((prev) => ({
          ...prev,
          x: dragRef.current.startCamX - dx / prev.zoom,
          z: dragRef.current.startCamZ - dy / prev.zoom,
        }));
      }
    }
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
      onCreateLandmarkAt(bx, lastHoverY, bz);
      return;
    }

    if (toolMode === "route" || toolMode === "region") {
      onDraftPointsChange((prev) => [...prev, { x: bx, z: bz }]);
      return;
    }

    if (toolMode === "measure") {
      setMeasurePoints((prev) => (prev.length >= 2 ? [{ x: bx, z: bz }] : [...prev, { x: bx, z: bz }]));
      return;
    }

    // In Pan mode: check hit against visible Landmarks first, then Routes, then Regions
    const dimLandmarks = landmarks.filter(
      (lm) => lm.dimension === dimension.id && lm.visible,
    );
    for (let i = dimLandmarks.length - 1; i >= 0; i--) {
      const lm = dimLandmarks[i];
      const pos = worldToScreen(lm.x + 0.5, lm.z + 0.5);
      if (Math.hypot(sx - pos.sx, sy - (pos.sy - 13)) <= 16) {
        onSelectLandmark(lm.id);
        return;
      }
    }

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
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const w = screenToWorld(sx, sy);
    setContextMenu({
      screenX: sx,
      screenY: sy,
      worldX: Math.floor(w.x),
      worldZ: Math.floor(w.z),
      surfaceY: lastHoverY,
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

      {/* Floating Banner while Drawing Routes / Regions */}
      {(toolMode === "route" || toolMode === "region") && (
        <div className="draft-banner">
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
