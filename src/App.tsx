import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { mapperApi } from "./bridge";
import { DetailInspector } from "./components/DetailInspector";
import { MapCanvas } from "./components/MapCanvas";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { TopToolbar } from "./components/TopToolbar";
import { WorldPickerModal } from "./components/WorldPickerModal";
import {
  convertPortalCoords,
  DEFAULT_ENABLED_STRUCTURE_CATEGORIES,
  getStructureMeta,
  makeId,
  polygonCentroid,
  STRUCTURE_CATEGORIES,
} from "./constants";
import type {
  BlockInspectInfo,
  CameraState,
  Coord2D,
  DetectedStructure,
  DiscoveredWorld,
  Landmark,
  MapShape,
  OpenWorldResponse,
  PlayerPosition,
  RenderSettings,
  StructureUserState,
  ToolMode,
  WorldAtlasData,
  WorldSummary,
} from "./types";

const emptyStructureStates: Record<string, StructureUserState> = {};

export const App: React.FC = () => {
  const [world, setWorld] = useState<WorldSummary | null>(null);
  const [playerPos, setPlayerPos] = useState<PlayerPosition | null>(null);
  const [atlas, setAtlas] = useState<WorldAtlasData | null>(null);
  const [discoveredWorlds, setDiscoveredWorlds] = useState<DiscoveredWorld[]>([]);
  const [customSearchPaths, setCustomSearchPaths] = useState<string[]>([]);
  const [showWorldModal, setShowWorldModal] = useState(true);
  const [loadingWorld, setLoadingWorld] = useState(false);
  const [worldError, setWorldError] = useState<string | null>(null);

  const [activeDimId, setActiveDimId] = useState<string>("minecraft:overworld");
  const cameraByDimRef = useRef<Record<string, CameraState>>({});
  const [camera, setCamera] = useState<CameraState>({ x: 0, z: 0, zoom: 2 });
  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  const [settings, setSettings] = useState<RenderSettings>({
    maxY: 320,
    caveMode: false,
    hillshade: true,
    waterDepth: true,
    biomeShading: true,
  });

  // Structure Finder state (OFF by default as requested!)
  const [showStructures, setShowStructures] = useState(false);
  const [structures, setStructures] = useState<DetectedStructure[]>([]);
  const [structuresLoading, setStructuresLoading] = useState(false);
  const structuresCacheRef = useRef<Record<string, DetectedStructure[]>>({});
  const [enabledStructureCategories, setEnabledStructureCategories] = useState<
    Set<string>
  >(() => new Set(DEFAULT_ENABLED_STRUCTURE_CATEGORIES));

  const [showGrid, setShowGrid] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [toolMode, setToolMode] = useState<ToolMode>("pan");
  const [draftPoints, setDraftPoints] = useState<Coord2D[]>([]);

  const [selectedLandmarkId, setSelectedLandmarkId] = useState<string | null>(null);
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);

  const [inspectInfo, setInspectInfo] = useState<BlockInspectInfo | null>(null);
  const inspectInfoRef = useRef<BlockInspectInfo | null>(null);
  inspectInfoRef.current = inspectInfo;

  const [tileProgress, setTileProgress] = useState({ loading: 0, loaded: 0 });
  const [cacheEpoch, setCacheEpoch] = useState(0);
  const [saveStatus, setSaveStatus] = useState("Saved to sidecar JSON");
  const [toast, setToast] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dirtyAtlasRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Discover local + custom-folder saves on startup
  useEffect(() => {
    void (async () => {
      try {
        const [appCfg, list] = await Promise.all([
          mapperApi.getAppSettings(),
          mapperApi.listDiscoveredWorlds(),
        ]);
        setCustomSearchPaths(appCfg.customSearchPaths ?? []);
        setDiscoveredWorlds(list);
      } catch {
        // ignore discovery error
      }
    })();
  }, []);

  const applyOpenedWorld = useCallback((payload: OpenWorldResponse) => {
    dirtyAtlasRef.current = false;
    structuresCacheRef.current = {};
    setStructures([]);
    setWorld(payload.world);
    setPlayerPos(payload.world.player ?? null);
    setAtlas(payload.atlas);
    setWorldError(null);
    setShowWorldModal(false);
    setSelectedLandmarkId(null);
    setSelectedShapeId(null);
    setDraftPoints([]);
    setToolMode("pan");

    const initialDim = payload.world.dimensions[0];
    setActiveDimId(initialDim.id);

    const spawnRx = Math.floor(payload.world.spawnX / 512);
    const spawnRz = Math.floor(payload.world.spawnZ / 512);
    const hasSpawnRegion = initialDim.regions.some(
      ([rx, rz]) => Math.abs(rx - spawnRx) <= 1 && Math.abs(rz - spawnRz) <= 1,
    );

    const startX = hasSpawnRegion
      ? payload.world.spawnX
      : ((initialDim.minRegionX + initialDim.maxRegionX + 1) * 512) / 2;
    const startZ = hasSpawnRegion
      ? payload.world.spawnZ
      : ((initialDim.minRegionZ + initialDim.maxRegionZ + 1) * 512) / 2;

    const initialCam: CameraState = { x: startX, z: startZ, zoom: 2 };
    cameraByDimRef.current = { [initialDim.id]: initialCam };
    setCamera(initialCam);

    setSettings({
      maxY: initialDim.defaultMaxY,
      caveMode: initialDim.id.endsWith("the_nether"),
      hillshade: true,
      waterDepth: true,
      biomeShading: true,
    });
    setCacheEpoch((c) => c + 1);
    setSaveStatus("Synced • waystone-atlas.json");
  }, []);

  const handleOpenWorldPath = useCallback(
    async (path: string) => {
      setLoadingWorld(true);
      setWorldError(null);
      try {
        const res = await mapperApi.openWorld(path);
        applyOpenedWorld(res);
      } catch (err) {
        setWorldError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingWorld(false);
      }
    },
    [applyOpenedWorld],
  );

  const handleBrowseFolder = useCallback(async () => {
    const folder = await mapperApi.pickWorldDirectory();
    if (folder) {
      await handleOpenWorldPath(folder);
    }
  }, [handleOpenWorldPath]);

  const handleAddSearchPath = useCallback(
    async (path: string) => {
      setWorldError(null);
      try {
        const bundle = await mapperApi.addSearchPath(path);
        setCustomSearchPaths(bundle.settings.customSearchPaths);
        setDiscoveredWorlds(bundle.worlds);
        showToast(`Added folder • ${bundle.worlds.length} saves discovered`);
      } catch (err) {
        setWorldError(err instanceof Error ? err.message : String(err));
      }
    },
    [showToast],
  );

  const handleBrowseSearchFolder = useCallback(async () => {
    const folder = await mapperApi.pickSearchDirectory();
    if (folder) {
      await handleAddSearchPath(folder);
    }
  }, [handleAddSearchPath]);

  const handleRemoveSearchPath = useCallback(
    async (path: string) => {
      try {
        const bundle = await mapperApi.removeSearchPath(path);
        setCustomSearchPaths(bundle.settings.customSearchPaths);
        setDiscoveredWorlds(bundle.worlds);
        showToast("Removed custom search folder");
      } catch (err) {
        setWorldError(err instanceof Error ? err.message : String(err));
      }
    },
    [showToast],
  );

  const handleOpenDemo = useCallback(async () => {
    setLoadingWorld(true);
    setWorldError(null);
    try {
      const res = await mapperApi.createAndOpenDemoWorld();
      applyOpenedWorld(res);
      showToast("Loaded interactive multi-dimension Demo World!");
    } catch (err) {
      setWorldError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingWorld(false);
    }
  }, [applyOpenedWorld, showToast]);

  const activeDimension = useMemo(() => {
    if (!world) return null;
    return (
      world.dimensions.find((d) => d.id === activeDimId) ?? world.dimensions[0]
    );
  }, [world, activeDimId]);

  // Lazy Structure Scanner when `showStructures` is enabled
  useEffect(() => {
    if (!showStructures || !activeDimension) return;
    const regionDir = activeDimension.regionDir;
    const cached = structuresCacheRef.current[regionDir];
    if (cached) {
      setStructures(cached);
      return;
    }

    let cancelled = false;
    setStructuresLoading(true);
    void (async () => {
      try {
        const found = await mapperApi.scanStructures(regionDir);
        if (!cancelled) {
          structuresCacheRef.current[regionDir] = found;
          setStructures(found);
        }
      } catch (err) {
        if (!cancelled) {
          showToast(
            `Structure scan error: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      } finally {
        if (!cancelled) {
          setStructuresLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [showStructures, activeDimension, cacheEpoch, showToast]);

  const switchDimension = useCallback(
    (nextDimId: string, overrideTarget?: { x: number; z: number }) => {
      if (!world) return;
      const curCam = cameraRef.current;
      cameraByDimRef.current[activeDimId] = curCam;
      const targetDim =
        world.dimensions.find((d) => d.id === nextDimId) ?? world.dimensions[0];
      setActiveDimId(targetDim.id);
      setDraftPoints([]);

      if (overrideTarget) {
        const nextCam = {
          x: overrideTarget.x,
          z: overrideTarget.z,
          zoom: Math.max(curCam.zoom, 2),
        };
        cameraByDimRef.current[targetDim.id] = nextCam;
        setCamera(nextCam);
      } else if (cameraByDimRef.current[targetDim.id]) {
        setCamera(cameraByDimRef.current[targetDim.id]);
      } else {
        const cx = ((targetDim.minRegionX + targetDim.maxRegionX + 1) * 512) / 2;
        const cz = ((targetDim.minRegionZ + targetDim.maxRegionZ + 1) * 512) / 2;
        setCamera({ x: cx, z: cz, zoom: 2 });
      }

      setSettings((prev) => ({
        ...prev,
        maxY: targetDim.defaultMaxY,
        caveMode: targetDim.id.endsWith("the_nether"),
      }));
    },
    [world, activeDimId],
  );

  const handleCenterOnPlayer = useCallback(async () => {
    if (!world || !activeDimension) return;
    let latest: PlayerPosition | null = null;
    try {
      latest = await mapperApi.getPlayerPosition(world.path);
    } catch {
      latest = playerPos;
    }
    const target = latest ?? playerPos;
    if (!target) {
      showToast("No saved player data found in this world yet.");
      return;
    }
    setPlayerPos(target);

    if (target.dimension !== activeDimension.id) {
      const dimExists = world.dimensions.some((d) => d.id === target.dimension);
      if (dimExists) {
        switchDimension(target.dimension, { x: target.x, z: target.z });
      } else {
        setCamera((c) => ({ ...c, x: target.x, z: target.z, zoom: Math.max(c.zoom, 2.5) }));
      }
    } else {
      setCamera((c) => ({
        ...c,
        x: target.x,
        z: target.z,
        zoom: Math.max(c.zoom, 2.5),
      }));
    }
    const dimShort = target.dimension.replace(/^minecraft:/, "");
    showToast(`Centered on Player (${target.x}, ${target.y}, ${target.z} • ${dimShort})`);
  }, [world, activeDimension, playerPos, switchDimension, showToast]);

  // Debounced Sidecar Auto-Save
  const mutateAtlas = useCallback(
    (updater: (prev: WorldAtlasData) => WorldAtlasData) => {
      dirtyAtlasRef.current = true;
      setSaveStatus("Saving changes…");
      setAtlas((prev) => (prev ? updater(prev) : prev));
    },
    [],
  );

  useEffect(() => {
    if (!world || !atlas || !dirtyAtlasRef.current) return;
    const timer = window.setTimeout(async () => {
      try {
        await mapperApi.saveAtlas(world.path, atlas);
        dirtyAtlasRef.current = false;
        setSaveStatus("Saved • waystone-atlas.json");
      } catch {
        setSaveStatus("Save error");
      }
    }, 420);
    return () => window.clearTimeout(timer);
  }, [world, atlas]);

  // Create Landmark helper
  const createLandmarkAt = useCallback(
    (x: number, y: number, z: number) => {
      if (!activeDimension) return;
      const now = new Date().toISOString();
      const newLm: Landmark = {
        id: makeId("lm"),
        title: `Landmark (${x}, ${z})`,
        dimension: activeDimension.id,
        x,
        y,
        z,
        icon: activeDimension.id.endsWith("the_nether") ? "portal" : "pin",
        color: activeDimension.id.endsWith("the_nether") ? "#c084fc" : "#f59e0b",
        category: "Exploration",
        tags: [],
        notes: "",
        visible: true,
        pinned: false,
        linkedLandmarkId: null,
        createdAt: now,
        updatedAt: now,
      };
      mutateAtlas((prev) => ({
        ...prev,
        landmarks: [newLm, ...prev.landmarks],
      }));
      setSelectedShapeId(null);
      setSelectedLandmarkId(newLm.id);
      setToolMode("pan");
      showToast(`Added landmark at (${x}, ${y}, ${z})`);
    },
    [activeDimension, mutateAtlas, showToast],
  );

  const handleUpdateStructureState = useCallback(
    (structureKey: string, patch: Partial<StructureUserState>) => {
      mutateAtlas((prev) => {
        const prevMap = prev.structureStates ?? {};
        const existing = prevMap[structureKey] ?? {
          completed: false,
          rating: null,
        };
        const updated: StructureUserState = {
          ...existing,
          ...patch,
        };
        const nextMap = { ...prevMap };
        if (!updated.completed && !updated.rating) {
          delete nextMap[structureKey];
        } else {
          nextMap[structureKey] = updated;
        }
        return {
          ...prev,
          structureStates: nextMap,
        };
      });
    },
    [mutateAtlas],
  );

  const handlePromoteStructureToLandmark = useCallback(
    (st: DetectedStructure) => {
      if (!activeDimension) return;
      const meta = getStructureMeta(st.category);
      const now = new Date().toISOString();
      const stKey = `${activeDimension.id}|${st.id}`;
      mutateAtlas((prev) => {
        const stState = prev.structureStates?.[stKey];
        const newLm: Landmark = {
          id: makeId("lm"),
          title: st.label,
          dimension: activeDimension.id,
          x: st.x,
          y: st.y,
          z: st.z,
          icon: meta.landmarkIcon,
          color: meta.color,
          category: st.category === "village" ? "Village" : "Danger / Loot",
          tags: [st.category],
          notes: `Discovered structure: \`${st.structureId}\` at \`${st.x}, ${st.y}, ${st.z}\`.`,
          visible: true,
          pinned: false,
          linkedLandmarkId: null,
          completed: Boolean(stState?.completed),
          rating: stState?.rating ?? null,
          createdAt: now,
          updatedAt: now,
        };
        setSelectedShapeId(null);
        setSelectedLandmarkId(newLm.id);
        return {
          ...prev,
          landmarks: [newLm, ...prev.landmarks],
        };
      });
      showToast(`Saved "${st.label}" to Landmarks!`);
    },
    [activeDimension, mutateAtlas, showToast],
  );

  // Finish drawn Route or Region
  const handleFinishDraftShape = useCallback(
    (points: Coord2D[]) => {
      if (!activeDimension) return;
      const kind: "route" | "region" = toolMode === "region" ? "region" : "route";
      if ((kind === "route" && points.length < 2) || (kind === "region" && points.length < 3)) {
        return;
      }
      const now = new Date().toISOString();
      const newShape: MapShape = {
        id: makeId("shape"),
        kind,
        title: kind === "route" ? "New Route" : "Claimed Region",
        dimension: activeDimension.id,
        points,
        color: kind === "route" ? "#fbbf24" : "#34d399",
        dashed: kind === "route",
        category: kind === "route" ? "Infrastructure" : "District",
        tags: [],
        notes: "",
        visible: true,
        createdAt: now,
        updatedAt: now,
      };
      mutateAtlas((prev) => ({
        ...prev,
        shapes: [newShape, ...prev.shapes],
      }));
      setDraftPoints([]);
      setToolMode("pan");
      setSelectedLandmarkId(null);
      setSelectedShapeId(newShape.id);
      showToast(`Saved ${kind === "route" ? "route" : "region"} overlay!`);
    },
    [activeDimension, toolMode, mutateAtlas, showToast],
  );

  // Keyboard shortcuts (excluding focused inputs/textareas)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      if (e.key === "Escape") {
        if (draftPoints.length > 0) {
          setDraftPoints([]);
        } else if (toolMode !== "pan") {
          setToolMode("pan");
        } else {
          setSelectedLandmarkId(null);
          setSelectedShapeId(null);
        }
        return;
      }
      if (e.key === "Enter" && draftPoints.length >= 2) {
        handleFinishDraftShape(draftPoints);
        return;
      }
      switch (e.key.toLowerCase()) {
        case "v":
          setToolMode("pan");
          break;
        case "p":
          setToolMode("pin");
          break;
        case "r":
          setDraftPoints([]);
          setToolMode("route");
          break;
        case "g":
          setDraftPoints([]);
          setToolMode("region");
          break;
        case "m":
          setToolMode("measure");
          break;
        case "c":
          void handleCenterOnPlayer();
          break;
        case "f":
          setShowStructures((s) => !s);
          break;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [draftPoints, toolMode, handleFinishDraftShape, handleCenterOnPlayer]);

  // Create 8:1 Linked Portal Counterpart
  const handleCreateLinkedPortal = useCallback(
    (source: Landmark) => {
      const calc = convertPortalCoords(source.x, source.z, source.dimension);
      if (!calc) return;
      const now = new Date().toISOString();
      const counterpartId = makeId("lm-portal");
      const counterpart: Landmark = {
        id: counterpartId,
        title: `${source.title} (${calc.targetLabel} Portal)`,
        dimension: calc.targetDimension,
        x: calc.x,
        y: calc.targetDimension.endsWith("the_nether") ? 64 : 70,
        z: calc.z,
        icon: "portal",
        color: "#c084fc",
        category: "Portal",
        tags: ["portal", "linked"],
        notes: `Linked \`8:1\` counterpart for **${source.title}** (\`${source.x}, ${source.y}, ${source.z}\`).`,
        visible: true,
        pinned: true,
        linkedLandmarkId: source.id,
        createdAt: now,
        updatedAt: now,
      };

      mutateAtlas((prev) => ({
        ...prev,
        landmarks: [
          counterpart,
          ...prev.landmarks.map((lm) =>
            lm.id === source.id
              ? {
                  ...lm,
                  icon: lm.icon === "pin" ? "portal" : lm.icon,
                  linkedLandmarkId: counterpartId,
                  updatedAt: now,
                }
              : lm,
          ),
        ],
      }));
      showToast(
        `Created linked portal in ${calc.targetLabel} at (${calc.x}, ${calc.z})!`,
      );
    },
    [mutateAtlas, showToast],
  );

  const selectedLandmark = useMemo(
    () => atlas?.landmarks.find((l) => l.id === selectedLandmarkId) ?? null,
    [atlas, selectedLandmarkId],
  );

  const selectedShape = useMemo(
    () => atlas?.shapes.find((s) => s.id === selectedShapeId) ?? null,
    [atlas, selectedShapeId],
  );

  const handleLoadingProgress = useCallback((loading: number, loaded: number) => {
    setTileProgress((prev) =>
      prev.loading === loading && prev.loaded === loaded
        ? prev
        : { loading, loaded },
    );
  }, []);

  // Memoized callbacks for TopToolbar, Sidebar & DetailInspector so panels never re-render on pan/hover
  const handleSelectToolMode = useCallback((m: ToolMode) => {
    setDraftPoints([]);
    setToolMode(m);
  }, []);

  const handleToggleStructures = useCallback(() => {
    setShowStructures((v) => !v);
  }, []);

  const handleToggleStructureCategory = useCallback((catId: string) => {
    setEnabledStructureCategories((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  }, []);

  const handleSetAllStructureCategories = useCallback(
    (mode: "all" | "major" | "none") => {
      if (mode === "none") {
        setEnabledStructureCategories(new Set());
      } else if (mode === "major") {
        setEnabledStructureCategories(
          new Set(DEFAULT_ENABLED_STRUCTURE_CATEGORIES),
        );
      } else {
        setEnabledStructureCategories(
          new Set(STRUCTURE_CATEGORIES.map((c) => c.id)),
        );
      }
    },
    [],
  );

  const handleToggleGrid = useCallback(() => setShowGrid((g) => !g), []);
  const handleToggleLabels = useCallback(() => setShowLabels((l) => !l), []);

  const handleJumpToCoords = useCallback(
    (x: number, z: number) => {
      setCamera((c) => ({ ...c, x, z, zoom: Math.max(c.zoom, 2) }));
      showToast(`Centered on X ${x}, Z ${z}`);
    },
    [showToast],
  );

  const handleJumpToSpawn = useCallback(() => {
    if (!world || !activeDimension) return;
    if (activeDimension.id !== "minecraft:overworld") {
      switchDimension("minecraft:overworld", {
        x: world.spawnX,
        z: world.spawnZ,
      });
    } else {
      setCamera((c) => ({
        ...c,
        x: world.spawnX,
        z: world.spawnZ,
        zoom: Math.max(c.zoom, 2),
      }));
    }
  }, [world, activeDimension, switchDimension]);

  const handleReloadTiles = useCallback(async () => {
    await mapperApi.clearTileCache();
    structuresCacheRef.current = {};
    if (world) {
      try {
        const refreshedPlayer = await mapperApi.getPlayerPosition(world.path);
        if (refreshedPlayer) setPlayerPos(refreshedPlayer);
      } catch {
        // ignore
      }
    }
    setCacheEpoch((e) => e + 1);
    showToast("Reloading world chunks & structures from disk…");
  }, [world, showToast]);

  const handleExportPng = useCallback(async () => {
    if (!world || !activeDimension) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL("image/png");
    const saved = await mapperApi.exportPngSnapshot(
      dataUrl,
      `${world.folderName}-${activeDimension.name.toLowerCase().replace(/\s+/g, "-")}.png`,
    );
    if (saved) {
      showToast(`Saved map snapshot: ${saved}`);
    }
  }, [world, activeDimension, showToast]);

  const handleOpenWorldPicker = useCallback(() => setShowWorldModal(true), []);

  const handleSidebarSelectLandmark = useCallback(
    (lm: Landmark, flyTo: boolean) => {
      setSelectedShapeId(null);
      setSelectedLandmarkId(lm.id);
      if (flyTo && world && activeDimension) {
        if (lm.dimension !== activeDimension.id) {
          const exists = world.dimensions.some((d) => d.id === lm.dimension);
          if (exists) {
            switchDimension(lm.dimension, { x: lm.x, z: lm.z });
          } else {
            showToast(
              `${lm.dimension} has no generated regions yet in this world.`,
            );
          }
        } else {
          setCamera((c) => ({
            ...c,
            x: lm.x,
            z: lm.z,
            zoom: Math.max(c.zoom, 2.5),
          }));
        }
      }
    },
    [world, activeDimension, switchDimension, showToast],
  );

  const handleSidebarSelectShape = useCallback(
    (sh: MapShape, flyTo: boolean) => {
      setSelectedLandmarkId(null);
      setSelectedShapeId(sh.id);
      if (flyTo && world && activeDimension) {
        const center = polygonCentroid(sh.points);
        if (sh.dimension !== activeDimension.id) {
          if (world.dimensions.some((d) => d.id === sh.dimension)) {
            switchDimension(sh.dimension, center);
          }
        } else {
          setCamera((c) => ({ ...c, x: center.x, z: center.z }));
        }
      }
    },
    [world, activeDimension, switchDimension],
  );

  const handleToggleLandmarkVisible = useCallback(
    (id: string) =>
      mutateAtlas((prev) => ({
        ...prev,
        landmarks: prev.landmarks.map((l) =>
          l.id === id ? { ...l, visible: !l.visible } : l,
        ),
      })),
    [mutateAtlas],
  );

  const handleToggleShapeVisible = useCallback(
    (id: string) =>
      mutateAtlas((prev) => ({
        ...prev,
        shapes: prev.shapes.map((s) =>
          s.id === id ? { ...s, visible: !s.visible } : s,
        ),
      })),
    [mutateAtlas],
  );

  const handleUpdateWorldNotes = useCallback(
    (notes: string) => mutateAtlas((prev) => ({ ...prev, worldNotes: notes })),
    [mutateAtlas],
  );

  const handleCreateLandmarkAtCenter = useCallback(() => {
    const cam = cameraRef.current;
    createLandmarkAt(
      Math.round(cam.x),
      inspectInfoRef.current?.y ?? 64,
      Math.round(cam.z),
    );
  }, [createLandmarkAt]);

  const handleImportJson = useCallback(async () => {
    try {
      const imported = await mapperApi.importAtlasInteractive();
      if (!imported) return;
      mutateAtlas(() => imported);
      showToast(
        `Imported ${imported.landmarks.length} landmarks & ${imported.shapes.length} overlays!`,
      );
    } catch (err) {
      showToast(
        `Import failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, [mutateAtlas, showToast]);

  const handleExportJson = useCallback(async () => {
    if (!atlas) return;
    const path = await mapperApi.exportAtlasInteractive(atlas);
    if (path) {
      showToast(`Exported JSON sidecar to ${path}`);
    }
  }, [atlas, showToast]);

  const handleUpdateLandmark = useCallback(
    (updated: Landmark) =>
      mutateAtlas((prev) => ({
        ...prev,
        landmarks: prev.landmarks.map((l) => (l.id === updated.id ? updated : l)),
      })),
    [mutateAtlas],
  );

  const handleDeleteLandmark = useCallback(
    (id: string) => {
      mutateAtlas((prev) => ({
        ...prev,
        landmarks: prev.landmarks
          .filter((l) => l.id !== id)
          .map((l) =>
            l.linkedLandmarkId === id ? { ...l, linkedLandmarkId: null } : l,
          ),
      }));
      setSelectedLandmarkId(null);
      showToast("Deleted landmark");
    },
    [mutateAtlas, showToast],
  );

  const handleUpdateShape = useCallback(
    (updated: MapShape) =>
      mutateAtlas((prev) => ({
        ...prev,
        shapes: prev.shapes.map((s) => (s.id === updated.id ? updated : s)),
      })),
    [mutateAtlas],
  );

  const handleDeleteShape = useCallback(
    (id: string) => {
      mutateAtlas((prev) => ({
        ...prev,
        shapes: prev.shapes.filter((s) => s.id !== id),
      }));
      setSelectedShapeId(null);
      showToast("Deleted overlay");
    },
    [mutateAtlas, showToast],
  );

  const handleJumpToLandmark = useCallback(
    (target: Landmark) => {
      if (!world || !activeDimension) return;
      setSelectedShapeId(null);
      setSelectedLandmarkId(target.id);
      if (target.dimension !== activeDimension.id) {
        if (world.dimensions.some((d) => d.id === target.dimension)) {
          switchDimension(target.dimension, { x: target.x, z: target.z });
        } else {
          showToast(
            `Dimension ${target.dimension} has not been explored in this save yet.`,
          );
        }
      } else {
        setCamera((c) => ({
          ...c,
          x: target.x,
          z: target.z,
          zoom: Math.max(c.zoom, 2.5),
        }));
      }
    },
    [world, activeDimension, switchDimension, showToast],
  );

  const handleFlyToCoords = useCallback(
    (dimId: string, x: number, z: number) => {
      if (!world || !activeDimension) return;
      if (dimId !== activeDimension.id) {
        if (world.dimensions.some((d) => d.id === dimId)) {
          switchDimension(dimId, { x, z });
        }
      } else {
        setCamera((c) => ({ ...c, x, z }));
      }
    },
    [world, activeDimension, switchDimension],
  );

  const handleCloseInspector = useCallback(() => {
    setSelectedLandmarkId(null);
    setSelectedShapeId(null);
  }, []);

  const handleCanvasSelectLandmark = useCallback((id: string | null) => {
    setSelectedShapeId(null);
    setSelectedLandmarkId(id);
  }, []);

  const handleCanvasSelectShape = useCallback((id: string | null) => {
    setSelectedLandmarkId(null);
    setSelectedShapeId(id);
  }, []);

  const handleStartRouteFromContext = useCallback((x: number, z: number) => {
    setToolMode("route");
    setDraftPoints([{ x, z }]);
  }, []);

  const spawnCoord = useMemo(
    () =>
      world
        ? { x: world.spawnX, y: world.spawnY, z: world.spawnZ }
        : null,
    [world],
  );

  return (
    <div className="app-root">
      {world && atlas && activeDimension && (
        <>
          <TopToolbar
            world={world}
            activeDimension={activeDimension}
            player={playerPos}
            onSelectDimension={switchDimension}
            toolMode={toolMode}
            onSelectToolMode={handleSelectToolMode}
            settings={settings}
            onChangeSettings={setSettings}
            showStructures={showStructures}
            structuresLoading={structuresLoading}
            onToggleStructures={handleToggleStructures}
            showGrid={showGrid}
            onToggleGrid={handleToggleGrid}
            showLabels={showLabels}
            onToggleLabels={handleToggleLabels}
            onJumpToCoords={handleJumpToCoords}
            onCenterOnPlayer={handleCenterOnPlayer}
            onJumpToSpawn={handleJumpToSpawn}
            onReloadTiles={handleReloadTiles}
            onExportPng={handleExportPng}
            onOpenWorldPicker={handleOpenWorldPicker}
          />

          <div className="workspace-body">
            <Sidebar
              world={world}
              atlas={atlas}
              activeDimensionId={activeDimension.id}
              selectedLandmarkId={selectedLandmarkId}
              selectedShapeId={selectedShapeId}
              saveStatusText={saveStatus}
              onSelectLandmark={handleSidebarSelectLandmark}
              onSelectShape={handleSidebarSelectShape}
              onToggleLandmarkVisible={handleToggleLandmarkVisible}
              onToggleShapeVisible={handleToggleShapeVisible}
              onUpdateWorldNotes={handleUpdateWorldNotes}
              onActivateTool={handleSelectToolMode}
              onCreateLandmarkAtCenter={handleCreateLandmarkAtCenter}
              onImportJson={handleImportJson}
              onExportJson={handleExportJson}
              onToast={showToast}
            />

            <MapCanvas
              dimension={activeDimension}
              spawn={spawnCoord}
              player={playerPos}
              camera={camera}
              onCameraChange={setCamera}
              settings={settings}
              showStructures={showStructures}
              structures={structures}
              structuresLoading={structuresLoading}
              structureStates={atlas.structureStates ?? emptyStructureStates}
              onUpdateStructureState={handleUpdateStructureState}
              enabledStructureCategories={enabledStructureCategories}
              onToggleStructureCategory={handleToggleStructureCategory}
              onSetAllStructureCategories={handleSetAllStructureCategories}
              onPromoteStructureToLandmark={handlePromoteStructureToLandmark}
              showGrid={showGrid}
              showLabels={showLabels}
              toolMode={toolMode}
              landmarks={atlas.landmarks}
              shapes={atlas.shapes}
              selectedLandmarkId={selectedLandmarkId}
              selectedShapeId={selectedShapeId}
              draftPoints={draftPoints}
              onDraftPointsChange={setDraftPoints}
              onFinishDraftShape={handleFinishDraftShape}
              onCreateLandmarkAt={createLandmarkAt}
              onSelectLandmark={handleCanvasSelectLandmark}
              onSelectShape={handleCanvasSelectShape}
              onStartRouteFromContext={handleStartRouteFromContext}
              onHoverInspect={setInspectInfo}
              onLoadingProgressChange={handleLoadingProgress}
              canvasRefOut={canvasRef}
              cacheEpoch={cacheEpoch}
              onToast={showToast}
            />

            <DetailInspector
              landmark={selectedLandmark}
              shape={selectedShape}
              allLandmarks={atlas.landmarks}
              dimensions={world.dimensions}
              onUpdateLandmark={handleUpdateLandmark}
              onDeleteLandmark={handleDeleteLandmark}
              onUpdateShape={handleUpdateShape}
              onDeleteShape={handleDeleteShape}
              onCreateLinkedPortal={handleCreateLinkedPortal}
              onJumpToLandmark={handleJumpToLandmark}
              onFlyToCoords={handleFlyToCoords}
              onClose={handleCloseInspector}
              onToast={showToast}
            />
          </div>

          <StatusBar
            inspectInfo={inspectInfo}
            dimensionId={activeDimension.id}
            zoom={camera.zoom}
            loadingTiles={tileProgress.loading}
            loadedTiles={tileProgress.loaded}
            totalRegions={activeDimension.regionCount}
          />
        </>
      )}

      {(showWorldModal || !world) && (
        <WorldPickerModal
          discoveredWorlds={discoveredWorlds}
          customSearchPaths={customSearchPaths}
          hasActiveWorld={Boolean(world)}
          loading={loadingWorld}
          error={worldError}
          onSelectWorldPath={handleOpenWorldPath}
          onBrowseFolder={handleBrowseFolder}
          onBrowseSearchFolder={handleBrowseSearchFolder}
          onAddSearchPath={handleAddSearchPath}
          onRemoveSearchPath={handleRemoveSearchPath}
          onOpenDemoWorld={handleOpenDemo}
          onClose={() => setShowWorldModal(false)}
        />
      )}

      {toast && <div className="toast-pill">{toast}</div>}
    </div>
  );
};
