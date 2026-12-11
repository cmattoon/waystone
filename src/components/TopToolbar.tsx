import React, { useEffect, useRef, useState } from "react";
import {
  Camera,
  Castle,
  Compass,
  FolderOpen,
  Grid,
  Hand,
  Layers,
  LocateFixed,
  MapPin,
  Mountain,
  RefreshCw,
  Route,
  Ruler,
  SquareDashedBottom,
  Tag,
} from "lucide-react";
import type {
  DimensionSummary,
  PlayerPosition,
  RenderSettings,
  ToolMode,
  WorldSummary,
} from "../types";

interface TopToolbarProps {
  world: WorldSummary;
  activeDimension: DimensionSummary;
  player: PlayerPosition | null;
  onSelectDimension: (dimId: string) => void;
  toolMode: ToolMode;
  onSelectToolMode: (mode: ToolMode) => void;
  settings: RenderSettings;
  onChangeSettings: React.Dispatch<React.SetStateAction<RenderSettings>>;
  showStructures: boolean;
  structuresLoading: boolean;
  onToggleStructures: () => void;
  showGrid: boolean;
  onToggleGrid: () => void;
  showLabels: boolean;
  onToggleLabels: () => void;
  onJumpToCoords: (x: number, z: number) => void;
  onCenterOnPlayer: () => void;
  onJumpToSpawn: () => void;
  onReloadTiles: () => void;
  onExportPng: () => void;
  onOpenWorldPicker: () => void;
}

const TopToolbarInner: React.FC<TopToolbarProps> = ({
  world,
  activeDimension,
  player,
  onSelectDimension,
  toolMode,
  onSelectToolMode,
  settings,
  onChangeSettings,
  showStructures,
  structuresLoading,
  onToggleStructures,
  showGrid,
  onToggleGrid,
  showLabels,
  onToggleLabels,
  onJumpToCoords,
  onCenterOnPlayer,
  onJumpToSpawn,
  onReloadTiles,
  onExportPng,
  onOpenWorldPicker,
}) => {
  const [gotoInput, setGotoInput] = useState("");
  const [showLayerMenu, setShowLayerMenu] = useState(false);

  // Instant 0ms slider feedback + ~30ms throttled render dispatch so dragging never queues backpressure
  const [sliderY, setSliderY] = useState(settings.maxY);
  const sliderTimerRef = useRef<number | null>(null);
  const latestSliderRef = useRef<number>(settings.maxY);
  const lastDispatchedAtRef = useRef<number>(0);

  useEffect(() => {
    setSliderY(settings.maxY);
    latestSliderRef.current = settings.maxY;
  }, [settings.maxY]);

  useEffect(() => {
    return () => {
      if (sliderTimerRef.current !== null) {
        window.clearTimeout(sliderTimerRef.current);
      }
    };
  }, []);

  const handleSliderChange = (val: number) => {
    setSliderY(val);
    latestSliderRef.current = val;
    const now = performance.now();
    const elapsed = now - lastDispatchedAtRef.current;

    if (elapsed >= 32) {
      lastDispatchedAtRef.current = now;
      if (sliderTimerRef.current !== null) {
        window.clearTimeout(sliderTimerRef.current);
        sliderTimerRef.current = null;
      }
      onChangeSettings((s) => (s.maxY === val ? s : { ...s, maxY: val }));
    } else if (sliderTimerRef.current === null) {
      sliderTimerRef.current = window.setTimeout(() => {
        sliderTimerRef.current = null;
        lastDispatchedAtRef.current = performance.now();
        const latest = latestSliderRef.current;
        onChangeSettings((s) =>
          s.maxY === latest ? s : { ...s, maxY: latest },
        );
      }, 32 - elapsed);
    }
  };

  const flushSliderNow = () => {
    if (sliderTimerRef.current !== null) {
      window.clearTimeout(sliderTimerRef.current);
      sliderTimerRef.current = null;
    }
    const latest = latestSliderRef.current;
    onChangeSettings((s) => (s.maxY === latest ? s : { ...s, maxY: latest }));
  };

  const handleGotoSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parts = gotoInput
      .trim()
      .split(/[\s,]+/)
      .map((n) => Number(n))
      .filter((n) => !Number.isNaN(n));
    if (parts.length === 2) {
      onJumpToCoords(parts[0], parts[1]);
    } else if (parts.length >= 3) {
      // Handle `X Y Z` pasted straight from F3 / `/tp`!
      onJumpToCoords(parts[0], parts[2]);
    }
  };

  const playerTooltip = player
    ? `Center on Player (${player.x}, ${player.y}, ${player.z} • ${player.dimension.replace(/^minecraft:/, "")}) — shortcut C`
    : "Center on Player (reads latest saved player position)";

  return (
    <header className="top-toolbar">
      {/* Left: World Identity & Dimension Switcher */}
      <div className="toolbar-group">
        <button
          type="button"
          className="world-pill-btn"
          onClick={onOpenWorldPicker}
          title="Switch or Open Minecraft World"
        >
          <FolderOpen size={15} />
          <span className="world-pill-name">{world.levelName}</span>
          {world.versionName && (
            <span className="version-badge">{world.versionName}</span>
          )}
        </button>

        <div className="dim-tabs" role="tablist" aria-label="Dimensions">
          {world.dimensions.map((dim) => {
            const active = dim.id === activeDimension.id;
            const dotColor = dim.id.endsWith("the_nether")
              ? "#f87171"
              : dim.id.endsWith("the_end")
                ? "#fde047"
                : "#4ade80";
            return (
              <button
                key={dim.id}
                type="button"
                className={`dim-tab ${active ? "active" : ""}`}
                onClick={() => onSelectDimension(dim.id)}
                title={`${dim.name} (${dim.regionCount} region files)`}
              >
                <span
                  className="dim-dot"
                  style={{ backgroundColor: dotColor }}
                />
                {dim.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Center: Interactive Map & Annotation Tools */}
      <div className="toolbar-group tool-palette">
        <button
          type="button"
          className={`tool-btn ${toolMode === "pan" ? "active" : ""}`}
          onClick={() => onSelectToolMode("pan")}
          title="Pan & Select (V)"
        >
          <Hand size={15} />
          <span>Explore</span>
        </button>
        <button
          type="button"
          className={`tool-btn ${toolMode === "pin" ? "active" : ""}`}
          onClick={() => onSelectToolMode("pin")}
          title="Drop Landmark Pin (P)"
        >
          <MapPin size={15} />
          <span>Add Pin</span>
        </button>
        <button
          type="button"
          className={`tool-btn ${toolMode === "route" ? "active" : ""}`}
          onClick={() => onSelectToolMode("route")}
          title="Draw Road / Path / Tunnel Route (R)"
        >
          <Route size={15} />
          <span>Route</span>
        </button>
        <button
          type="button"
          className={`tool-btn ${toolMode === "region" ? "active" : ""}`}
          onClick={() => onSelectToolMode("region")}
          title="Draw Claimed District / Region Polygon (G)"
        >
          <SquareDashedBottom size={15} />
          <span>Region</span>
        </button>
        <button
          type="button"
          className={`tool-btn ${toolMode === "measure" ? "active" : ""}`}
          onClick={() => onSelectToolMode("measure")}
          title="Measure Block & Chunk Distance (M)"
        >
          <Ruler size={15} />
          <span>Ruler</span>
        </button>
      </div>

      {/* Right: Structure Finder, Y-Slicer, Shading, Player/Spawn & Snapshot */}
      <div className="toolbar-group">
        <button
          type="button"
          className={`icon-action-btn structure-toggle-btn ${showStructures ? "active" : ""}`}
          onClick={onToggleStructures}
          title="Toggle Structure Finder Overlay (Villages, Treasure, Shipwrecks, Outposts, Temples, Modded Structures & Spawners — shortcut F)"
        >
          <Castle size={15} />
          <span>{structuresLoading ? "Scanning…" : "Structures"}</span>
        </button>

        <div className="y-slicer-inline" title="Maximum Y Elevation Cutaway">
          <Layers size={14} className="muted-icon" />
          <span className="y-label">Y ≤ {sliderY}</span>
          <input
            type="range"
            min={activeDimension.defaultMinY}
            max={activeDimension.defaultMaxY}
            step={1}
            value={Math.min(
              activeDimension.defaultMaxY,
              Math.max(activeDimension.defaultMinY, sliderY),
            )}
            onChange={(e) => handleSliderChange(Number(e.target.value))}
            onMouseUp={flushSliderNow}
            onKeyUp={flushSliderNow}
          />
          <button
            type="button"
            className={`chip-toggle ${settings.caveMode ? "active" : ""}`}
            onClick={() =>
              onChangeSettings((s) => ({ ...s, caveMode: !s.caveMode }))
            }
            title="Cave & Nether Ceiling Cutaway: skips solid roof blocks above open caverns"
          >
            Cave
          </button>
        </div>

        <div className="popover-anchor">
          <button
            type="button"
            className={`icon-action-btn ${showLayerMenu ? "active" : ""}`}
            onClick={() => setShowLayerMenu((v) => !v)}
            title="Map Shading, Presets & Overlays"
          >
            <Mountain size={15} />
            <span>Render</span>
          </button>

          {showLayerMenu && (
            <div className="render-popover">
              <div className="popover-title">Elevation Slice Presets</div>
              <div className="preset-grid">
                <button
                  type="button"
                  onClick={() =>
                    onChangeSettings((s) => ({
                      ...s,
                      maxY: activeDimension.defaultMaxY,
                      caveMode: activeDimension.id.endsWith("the_nether"),
                    }))
                  }
                >
                  Surface ({activeDimension.defaultMaxY})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeSettings((s) => ({ ...s, maxY: 62, caveMode: false }))
                  }
                >
                  Sea Level (62)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeSettings((s) => ({ ...s, maxY: 38, caveMode: true }))
                  }
                >
                  Upper Caves (38)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeSettings((s) => ({ ...s, maxY: -50, caveMode: true }))
                  }
                >
                  Deep Slate (-50)
                </button>
              </div>

              <div className="popover-title">Cartography & Shading</div>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={settings.hillshade}
                  onChange={(e) =>
                    onChangeSettings((s) => ({
                      ...s,
                      hillshade: e.target.checked,
                    }))
                  }
                />
                <span>NW Elevation Hillshading</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={settings.waterDepth}
                  onChange={(e) =>
                    onChangeSettings((s) => ({
                      ...s,
                      waterDepth: e.target.checked,
                    }))
                  }
                />
                <span>Translucent Water & Bathymetry</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={settings.biomeShading}
                  onChange={(e) =>
                    onChangeSettings((s) => ({
                      ...s,
                      biomeShading: e.target.checked,
                    }))
                  }
                />
                <span>Biome Foliage & Ocean Tinting</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={settings.caveMode}
                  onChange={(e) =>
                    onChangeSettings((s) => ({
                      ...s,
                      caveMode: e.target.checked,
                    }))
                  }
                />
                <span>Cave / Nether Ceiling Cutaway</span>
              </label>
            </div>
          )}
        </div>

        <button
          type="button"
          className={`icon-only-btn ${showGrid ? "active" : ""}`}
          onClick={onToggleGrid}
          title="Toggle Chunk & Region Grid"
        >
          <Grid size={15} />
        </button>

        <button
          type="button"
          className={`icon-only-btn ${showLabels ? "active" : ""}`}
          onClick={onToggleLabels}
          title="Toggle Map Pin & Region Labels"
        >
          <Tag size={15} />
        </button>

        <form className="goto-form" onSubmit={handleGotoSubmit}>
          <input
            type="text"
            placeholder="X, Z"
            value={gotoInput}
            onChange={(e) => setGotoInput(e.target.value)}
            title="Jump to X, Z (or X Y Z) coordinates and press Enter"
          />
        </form>

        <button
          type="button"
          className="icon-action-btn player-btn"
          onClick={onCenterOnPlayer}
          title={playerTooltip}
        >
          <LocateFixed size={15} />
          <span>Player</span>
        </button>

        <button
          type="button"
          className="icon-only-btn"
          onClick={onJumpToSpawn}
          title={`Center on World Spawn (${world.spawnX}, ${world.spawnZ})`}
        >
          <Compass size={15} />
        </button>

        <button
          type="button"
          className="icon-only-btn"
          onClick={onReloadTiles}
          title="Re-read Chunks & Structures from Disk"
        >
          <RefreshCw size={15} />
        </button>

        <button
          type="button"
          className="icon-only-btn"
          onClick={onExportPng}
          title="Export Current Map View as PNG"
        >
          <Camera size={15} />
        </button>
      </div>
    </header>
  );
};

export const TopToolbar = React.memo(TopToolbarInner);
