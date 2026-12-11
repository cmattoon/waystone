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
  makeId,
  polygonCentroid,
} from "./constants";
import type {
  BlockInspectInfo,
  CameraState,
  Coord2D,
  DiscoveredWorld,
  Landmark,
  MapShape,
  OpenWorldResponse,
  RenderSettings,
  ToolMode,
  WorldAtlasData,
  WorldSummary,
} from "./types";

export const App: React.FC = () => {
  const [world, setWorld] = useState<WorldSummary | null>(null);
  const [atlas, setAtlas] = useState<WorldAtlasData | null>(null);
  const [discoveredWorlds, setDiscoveredWorlds] = useState<DiscoveredWorld[]>([]);
  const [showWorldModal, setShowWorldModal] = useState(true);
  const [loadingWorld, setLoadingWorld] = useState(false);
  const [worldError, setWorldError] = useState<string | null>(null);

  const [activeDimId, setActiveDimId] = useState<string>("minecraft:overworld");
  const cameraByDimRef = useRef<Record<string, CameraState>>({});
  const [camera, setCamera] = useState<CameraState>({ x: 0, z: 0, zoom: 2 });

  const [settings, setSettings] = useState<RenderSettings>({
    maxY: 320,
    caveMode: false,
    hillshade: true,
    waterDepth: true,
    biomeShading: true,
  });

  const [showGrid, setShowGrid] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [toolMode, setToolMode] = useState<ToolMode>("pan");
  const [draftPoints, setDraftPoints] = useState<Coord2D[]>([]);

  const [selectedLandmarkId, setSelectedLandmarkId] = useState<string | null>(null);
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);

  const [inspectInfo, setInspectInfo] = useState<BlockInspectInfo | null>(null);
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

  // Discover local saves on startup
  useEffect(() => {
    void (async () => {
      try {
        const list = await mapperApi.listDiscoveredWorlds();
        setDiscoveredWorlds(list);
      } catch {
        // ignore discovery error
      }
    })();
  }, []);

  const applyOpenedWorld = useCallback((payload: OpenWorldResponse) => {
    dirtyAtlasRef.current = false;
    setWorld(payload.world);
    setAtlas(payload.atlas);
    setWorldError(null);
    setShowWorldModal(false);
    setSelectedLandmarkId(null);
    setSelectedShapeId(null);
    setDraftPoints([]);
    setToolMode("pan");

    const initialDim = payload.world.dimensions[0];
    setActiveDimId(initialDim.id);

    // Center on Spawn if within generated regions, else center of generated regions!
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

  const switchDimension = useCallback(
    (nextDimId: string, overrideTarget?: { x: number; z: number }) => {
      if (!world) return;
      cameraByDimRef.current[activeDimId] = camera;
      const targetDim =
        world.dimensions.find((d) => d.id === nextDimId) ?? world.dimensions[0];
      setActiveDimId(targetDim.id);
      setDraftPoints([]);

      if (overrideTarget) {
        const nextCam = {
          x: overrideTarget.x,
          z: overrideTarget.z,
          zoom: Math.max(camera.zoom, 2),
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
    [world, activeDimId, camera],
  );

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
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [draftPoints, toolMode, handleFinishDraftShape]);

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

  return (
    <div className="app-root">
      {world && atlas && activeDimension && (
        <>
          <TopToolbar
            world={world}
            activeDimension={activeDimension}
            onSelectDimension={(id) => switchDimension(id)}
            toolMode={toolMode}
            onSelectToolMode={(m) => {
              setDraftPoints([]);
              setToolMode(m);
            }}
            settings={settings}
            onChangeSettings={setSettings}
            showGrid={showGrid}
            onToggleGrid={() => setShowGrid((g) => !g)}
            showLabels={showLabels}
            onToggleLabels={() => setShowLabels((l) => !l)}
            onJumpToCoords={(x, z) => {
              setCamera((c) => ({ ...c, x, z, zoom: Math.max(c.zoom, 2) }));
              showToast(`Centered on X ${x}, Z ${z}`);
            }}
            onJumpToSpawn={() => {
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
            }}
            onReloadTiles={async () => {
              await mapperApi.clearTileCache();
              setCacheEpoch((e) => e + 1);
              showToast("Reloading world chunks from disk…");
            }}
            onExportPng={async () => {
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
            }}
            onOpenWorldPicker={() => setShowWorldModal(true)}
          />

          <div className="workspace-body">
            <Sidebar
              world={world}
              atlas={atlas}
              activeDimensionId={activeDimension.id}
              selectedLandmarkId={selectedLandmarkId}
              selectedShapeId={selectedShapeId}
              saveStatusText={saveStatus}
              onSelectLandmark={(lm, flyTo) => {
                setSelectedShapeId(null);
                setSelectedLandmarkId(lm.id);
                if (flyTo) {
                  if (lm.dimension !== activeDimension.id) {
                    const exists = world.dimensions.some(
                      (d) => d.id === lm.dimension,
                    );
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
              }}
              onSelectShape={(sh, flyTo) => {
                setSelectedLandmarkId(null);
                setSelectedShapeId(sh.id);
                if (flyTo) {
                  const center = polygonCentroid(sh.points);
                  if (sh.dimension !== activeDimension.id) {
                    if (world.dimensions.some((d) => d.id === sh.dimension)) {
                      switchDimension(sh.dimension, center);
                    }
                  } else {
                    setCamera((c) => ({ ...c, x: center.x, z: center.z }));
                  }
                }
              }}
              onToggleLandmarkVisible={(id) =>
                mutateAtlas((prev) => ({
                  ...prev,
                  landmarks: prev.landmarks.map((l) =>
                    l.id === id ? { ...l, visible: !l.visible } : l,
                  ),
                }))
              }
              onToggleShapeVisible={(id) =>
                mutateAtlas((prev) => ({
                  ...prev,
                  shapes: prev.shapes.map((s) =>
                    s.id === id ? { ...s, visible: !s.visible } : s,
                  ),
                }))
              }
              onUpdateWorldNotes={(notes) =>
                mutateAtlas((prev) => ({ ...prev, worldNotes: notes }))
              }
              onActivateTool={(m) => {
                setDraftPoints([]);
                setToolMode(m);
              }}
              onCreateLandmarkAtCenter={() =>
                createLandmarkAt(
                  Math.round(camera.x),
                  inspectInfo?.y ?? 64,
                  Math.round(camera.z),
                )
              }
              onImportJson={async () => {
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
              }}
              onExportJson={async () => {
                const path = await mapperApi.exportAtlasInteractive(atlas);
                if (path) {
                  showToast(`Exported JSON sidecar to ${path}`);
                }
              }}
              onToast={showToast}
            />

            <MapCanvas
              dimension={activeDimension}
              spawn={{
                x: world.spawnX,
                y: world.spawnY,
                z: world.spawnZ,
              }}
              camera={camera}
              onCameraChange={setCamera}
              settings={settings}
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
              onSelectLandmark={(id) => {
                setSelectedShapeId(null);
                setSelectedLandmarkId(id);
              }}
              onSelectShape={(id) => {
                setSelectedLandmarkId(null);
                setSelectedShapeId(id);
              }}
              onStartRouteFromContext={(x, z) => {
                setToolMode("route");
                setDraftPoints([{ x, z }]);
              }}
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
              onUpdateLandmark={(updated) =>
                mutateAtlas((prev) => ({
                  ...prev,
                  landmarks: prev.landmarks.map((l) =>
                    l.id === updated.id ? updated : l,
                  ),
                }))
              }
              onDeleteLandmark={(id) => {
                mutateAtlas((prev) => ({
                  ...prev,
                  landmarks: prev.landmarks
                    .filter((l) => l.id !== id)
                    .map((l) =>
                      l.linkedLandmarkId === id
                        ? { ...l, linkedLandmarkId: null }
                        : l,
                    ),
                }));
                setSelectedLandmarkId(null);
                showToast("Deleted landmark");
              }}
              onUpdateShape={(updated) =>
                mutateAtlas((prev) => ({
                  ...prev,
                  shapes: prev.shapes.map((s) =>
                    s.id === updated.id ? updated : s,
                  ),
                }))
              }
              onDeleteShape={(id) => {
                mutateAtlas((prev) => ({
                  ...prev,
                  shapes: prev.shapes.filter((s) => s.id !== id),
                }));
                setSelectedShapeId(null);
                showToast("Deleted overlay");
              }}
              onCreateLinkedPortal={handleCreateLinkedPortal}
              onJumpToLandmark={(target) => {
                setSelectedShapeId(null);
                setSelectedLandmarkId(target.id);
                if (target.dimension !== activeDimension.id) {
                  if (world.dimensions.some((d) => d.id === target.dimension)) {
                    switchDimension(target.dimension, {
                      x: target.x,
                      z: target.z,
                    });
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
              }}
              onFlyToCoords={(dimId, x, z) => {
                if (dimId !== activeDimension.id) {
                  if (world.dimensions.some((d) => d.id === dimId)) {
                    switchDimension(dimId, { x, z });
                  }
                } else {
                  setCamera((c) => ({ ...c, x, z }));
                }
              }}
              onClose={() => {
                setSelectedLandmarkId(null);
                setSelectedShapeId(null);
              }}
              onToast={showToast}
            />
          </div>

          <StatusBar
            inspectInfo={inspectInfo}
            dimensionId={activeDimension.id}
            camera={camera}
            loadingTiles={tileProgress.loading}
            loadedTiles={tileProgress.loaded}
            totalRegions={activeDimension.regionCount}
          />
        </>
      )}

      {(showWorldModal || !world) && (
        <WorldPickerModal
          discoveredWorlds={discoveredWorlds}
          hasActiveWorld={Boolean(world)}
          loading={loadingWorld}
          error={worldError}
          onSelectWorldPath={handleOpenWorldPath}
          onBrowseFolder={handleBrowseFolder}
          onOpenDemoWorld={handleOpenDemo}
          onClose={() => setShowWorldModal(false)}
        />
      )}

      {toast && <div className="toast-pill">{toast}</div>}
    </div>
  );
};
