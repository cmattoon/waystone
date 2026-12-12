import React, { useMemo, useState } from "react";
import { marked } from "marked";
import {
  BookOpen,
  Copy,
  Download,
  Eye,
  EyeOff,
  MapPin,
  Plus,
  Route,
  Search,
  Star,
  Upload,
} from "lucide-react";
import {
  iconGlyph,
  polygonAreaBlocks,
  polygonCentroid,
  routeLengthBlocks,
} from "../constants";
import type {
  Landmark,
  MapShape,
  ToolMode,
  WorldAtlasData,
  WorldSummary,
} from "../types";

interface SidebarProps {
  world: WorldSummary;
  atlas: WorldAtlasData;
  activeDimensionId: string;
  selectedLandmarkId: string | null;
  selectedShapeId: string | null;
  saveStatusText: string;
  onSelectLandmark: (lm: Landmark, flyTo: boolean) => void;
  onSelectShape: (shape: MapShape, flyTo: boolean) => void;
  onToggleLandmarkVisible: (id: string) => void;
  onToggleShapeVisible: (id: string) => void;
  onUpdateWorldNotes: (notes: string) => void;
  onActivateTool: (mode: ToolMode) => void;
  onCreateLandmarkAtCenter: () => void;
  onImportJson: () => void;
  onExportJson: () => void;
  onToast: (msg: string) => void;
}

const SidebarInner: React.FC<SidebarProps> = ({
  world,
  atlas,
  activeDimensionId,
  selectedLandmarkId,
  selectedShapeId,
  saveStatusText,
  onSelectLandmark,
  onSelectShape,
  onToggleLandmarkVisible,
  onToggleShapeVisible,
  onUpdateWorldNotes,
  onActivateTool,
  onCreateLandmarkAtCenter,
  onImportJson,
  onExportJson,
  onToast,
}) => {
  const [tab, setTab] = useState<"landmarks" | "shapes" | "journal">("landmarks");
  const [search, setSearch] = useState("");
  const [allDimensions, setAllDimensions] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [journalMode, setJournalMode] = useState<"preview" | "write">("preview");

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const lm of atlas.landmarks) {
      if (lm.category.trim()) set.add(lm.category.trim());
    }
    for (const sh of atlas.shapes) {
      if (sh.category.trim()) set.add(sh.category.trim());
    }
    return ["ALL", ...Array.from(set).sort()];
  }, [atlas.landmarks, atlas.shapes]);

  const filteredLandmarks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return atlas.landmarks
      .filter((lm) => {
        if (!allDimensions && lm.dimension !== activeDimensionId) return false;
        if (selectedCategory !== "ALL" && lm.category !== selectedCategory) {
          return false;
        }
        if (!q) return true;
        const coordText = `${lm.x} ${lm.y} ${lm.z}`;
        return (
          lm.title.toLowerCase().includes(q) ||
          lm.notes.toLowerCase().includes(q) ||
          lm.category.toLowerCase().includes(q) ||
          lm.tags.some((t) => t.toLowerCase().includes(q)) ||
          coordText.includes(q)
        );
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return a.title.localeCompare(b.title);
      });
  }, [atlas.landmarks, allDimensions, activeDimensionId, selectedCategory, search]);

  const filteredShapes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return atlas.shapes.filter((sh) => {
      if (!allDimensions && sh.dimension !== activeDimensionId) return false;
      if (selectedCategory !== "ALL" && sh.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        sh.title.toLowerCase().includes(q) ||
        sh.notes.toLowerCase().includes(q) ||
        sh.category.toLowerCase().includes(q) ||
        sh.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [atlas.shapes, allDimensions, activeDimensionId, selectedCategory, search]);

  const renderedJournalHtml = useMemo(() => {
    return marked.parse(atlas.worldNotes || "*No world notes yet. Switch to Write to add field notes!*") as string;
  }, [atlas.worldNotes]);

  const shortDimBadge = (dimId: string) => {
    if (dimId.endsWith("overworld")) return "OW";
    if (dimId.endsWith("the_nether")) return "Nether";
    if (dimId.endsWith("the_end")) return "End";
    return dimId.replace(/^minecraft:/, "");
  };

  return (
    <aside className="left-sidebar">
      {/* Sidebar Primary Tabs */}
      <div className="sidebar-tabs">
        <button
          type="button"
          className={tab === "landmarks" ? "active" : ""}
          onClick={() => setTab("landmarks")}
        >
          <MapPin size={14} />
          <span>Pins ({atlas.landmarks.length})</span>
        </button>
        <button
          type="button"
          className={tab === "shapes" ? "active" : ""}
          onClick={() => setTab("shapes")}
        >
          <Route size={14} />
          <span>Overlays ({atlas.shapes.length})</span>
        </button>
        <button
          type="button"
          className={tab === "journal" ? "active" : ""}
          onClick={() => setTab("journal")}
        >
          <BookOpen size={14} />
          <span>Journal</span>
        </button>
      </div>

      {tab !== "journal" ? (
        <>
          {/* Search & Filter Controls */}
          <div className="sidebar-controls">
            <div className="search-input-wrap">
              <Search size={14} className="search-icon" />
              <input
                type="text"
                placeholder="Search title, #tag, notes, coords…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className="filter-subrow">
              <label className="dim-scope-toggle">
                <input
                  type="checkbox"
                  checked={allDimensions}
                  onChange={(e) => setAllDimensions(e.target.checked)}
                />
                <span>All dimensions</span>
              </label>

              {tab === "landmarks" ? (
                <button
                  type="button"
                  className="btn-xs primary"
                  onClick={onCreateLandmarkAtCenter}
                  title="Create Landmark at Current Map Center"
                >
                  <Plus size={12} /> New Pin
                </button>
              ) : (
                <div className="inline-btns">
                  <button
                    type="button"
                    className="btn-xs primary"
                    onClick={() => onActivateTool("route")}
                  >
                    + Route
                  </button>
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() => onActivateTool("region")}
                  >
                    + Region
                  </button>
                </div>
              )}
            </div>

            {categories.length > 2 && (
              <div className="category-chips">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`cat-chip ${selectedCategory === cat ? "active" : ""}`}
                    onClick={() => setSelectedCategory(cat)}
                  >
                    {cat === "ALL" ? "All" : cat}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* List Body */}
          <div className="sidebar-list">
            {tab === "landmarks" && (
              <>
                {filteredLandmarks.length === 0 ? (
                  <div className="sidebar-empty">
                    <p>No landmarks match the current filter.</p>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => onActivateTool("pin")}
                    >
                      Click on Map to Drop a Pin
                    </button>
                  </div>
                ) : (
                  filteredLandmarks.map((lm) => {
                    const selected = lm.id === selectedLandmarkId;
                    return (
                      <div
                        key={lm.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`Select landmark ${lm.title}`}
                        className={`item-card ${selected ? "selected" : ""} ${!lm.visible || lm.completed ? "dimmed" : ""}`}
                        onClick={() => onSelectLandmark(lm, true)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onSelectLandmark(lm, true);
                          }
                        }}
                      >
                        <span
                          className="item-glyph-badge"
                          style={{ backgroundColor: `${lm.color}26`, borderColor: lm.color }}
                        >
                          {iconGlyph(lm.icon)}
                        </span>
                        <div className="item-card-body">
                          <div className="item-card-title">
                            {lm.pinned && (
                              <Star size={11} className="pin-star" fill="currentColor" />
                            )}
                            <span>{lm.title}</span>
                            {lm.completed && (
                              <span className="completed-mini-tag" title="Completed">
                                ✓
                              </span>
                            )}
                            {lm.linkedLandmarkId && (
                              <span className="portal-mini-tag" title="Linked Portal">
                                🌀
                              </span>
                            )}
                          </div>
                          <div className="item-card-meta">
                            <span className="mono-coords">
                              {lm.x}, {lm.y}, {lm.z}
                            </span>
                            {(lm.rating ?? 0) > 0 && (
                              <span
                                className="sidebar-stars"
                                title={`Rated ${lm.rating}/5 stars`}
                              >
                                {"★".repeat(lm.rating!)}
                              </span>
                            )}
                            {allDimensions && (
                              <span className="mini-badge">
                                {shortDimBadge(lm.dimension)}
                              </span>
                            )}
                            <span className="mini-cat">{lm.category}</span>
                          </div>
                          {lm.tags.length > 0 && (
                            <div className="item-tags-row">
                              {lm.tags.slice(0, 4).map((t) => (
                                <span key={t} className="tag-pill">
                                  #{t}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          className="vis-btn"
                          title={lm.visible ? "Hide on map" : "Show on map"}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleLandmarkVisible(lm.id);
                          }}
                        >
                          {lm.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                        </button>
                      </div>
                    );
                  })
                )}
              </>
            )}

            {tab === "shapes" && (
              <>
                {filteredShapes.length === 0 ? (
                  <div className="sidebar-empty">
                    <p>
                      Draw roads, Nether ice-boat tunnels, or base perimeters using
                      the <strong>Route</strong> and <strong>Region</strong> tools.
                    </p>
                  </div>
                ) : (
                  filteredShapes.map((sh) => {
                    const selected = sh.id === selectedShapeId;
                    const metric =
                      sh.kind === "route"
                        ? `${routeLengthBlocks(sh.points)} blocks`
                        : `${polygonAreaBlocks(sh.points).toLocaleString()} blk²`;
                    const center = polygonCentroid(sh.points);
                    return (
                      <div
                        key={sh.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`Select overlay ${sh.title}`}
                        className={`item-card ${selected ? "selected" : ""} ${!sh.visible ? "dimmed" : ""}`}
                        onClick={() => onSelectShape(sh, true)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onSelectShape(sh, true);
                          }
                        }}
                      >
                        <span
                          className="item-glyph-badge"
                          style={{
                            backgroundColor: `${sh.color}26`,
                            borderColor: sh.color,
                          }}
                        >
                          {sh.kind === "route" ? "〰️" : "⬡"}
                        </span>
                        <div className="item-card-body">
                          <div className="item-card-title">
                            <span>{sh.title}</span>
                          </div>
                          <div className="item-card-meta">
                            <span className="mono-coords">
                              {Math.round(center.x)}, {Math.round(center.z)}
                            </span>
                            <span>• {metric}</span>
                            {allDimensions && (
                              <span className="mini-badge">
                                {shortDimBadge(sh.dimension)}
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="vis-btn"
                          title={sh.visible ? "Hide overlay" : "Show overlay"}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleShapeVisible(sh.id);
                          }}
                        >
                          {sh.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                        </button>
                      </div>
                    );
                  })
                )}
              </>
            )}
          </div>
        </>
      ) : (
        <div className="journal-pane">
          <div className="world-meta-box">
            <div className="meta-line">
              <span className="muted">World Folder:</span>
              <span className="mono-trunc" title={world.path}>
                {world.folderName}
              </span>
            </div>
            {world.seed && (
              <div className="meta-line">
                <span className="muted">World Seed:</span>
                <span className="mono-coords">{world.seed}</span>
                <button
                  type="button"
                  className="icon-tiny-btn"
                  title="Copy Seed"
                  onClick={() => {
                    void navigator.clipboard?.writeText(world.seed!);
                    onToast(`Copied seed: ${world.seed}`);
                  }}
                >
                  <Copy size={12} />
                </button>
              </div>
            )}
            <div className="meta-line">
              <span className="muted">Spawn:</span>
              <span className="mono-coords">
                {world.spawnX}, {world.spawnY}, {world.spawnZ}
              </span>
            </div>
          </div>

          <div className="journal-header-row">
            <span>World Markdown Notes</span>
            <div className="seg-toggle">
              <button
                type="button"
                className={journalMode === "preview" ? "active" : ""}
                onClick={() => setJournalMode("preview")}
              >
                Preview
              </button>
              <button
                type="button"
                className={journalMode === "write" ? "active" : ""}
                onClick={() => setJournalMode("write")}
              >
                Write
              </button>
            </div>
          </div>

          {journalMode === "write" ? (
            <textarea
              className="journal-textarea"
              placeholder="# World Notes&#10;Record project Todo lists, farm rates, trade halls, or coordinate tables…"
              value={atlas.worldNotes}
              onChange={(e) => onUpdateWorldNotes(e.target.value)}
            />
          ) : (
            <div
              className="markdown-body journal-preview"
              dangerouslySetInnerHTML={{ __html: renderedJournalHtml }}
            />
          )}
        </div>
      )}

      {/* Sidecar Persistence & Portable Import/Export Footer */}
      <div className="sidebar-footer">
        <div className="save-indicator" title={atlas.storageLocation ?? undefined}>
          <span className="save-dot" />
          <span>{saveStatusText}</span>
        </div>
        <div className="footer-io-btns">
          <button
            type="button"
            className="btn-xs"
            onClick={onImportJson}
            title="Import Landmarks & Notes from a JSON file"
          >
            <Upload size={12} /> Import
          </button>
          <button
            type="button"
            className="btn-xs"
            onClick={onExportJson}
            title="Export Portable JSON Sidecar Backup"
          >
            <Download size={12} /> Export
          </button>
        </div>
      </div>
    </aside>
  );
};

export const Sidebar = React.memo(SidebarInner);
