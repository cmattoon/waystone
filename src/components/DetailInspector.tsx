import React, { useMemo, useState } from "react";
import { marked } from "marked";
import {
  ArrowRightLeft,
  Copy,
  Crosshair,
  Link2,
  Star,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import {
  COLOR_PALETTE,
  convertPortalCoords,
  DEFAULT_CATEGORIES,
  LANDMARK_ICONS,
  polygonAreaBlocks,
  polygonCentroid,
  routeLengthBlocks,
} from "../constants";
import type { DimensionSummary, Landmark, MapShape } from "../types";

interface DetailInspectorProps {
  landmark: Landmark | null;
  shape: MapShape | null;
  allLandmarks: Landmark[];
  dimensions: DimensionSummary[];
  onUpdateLandmark: (updated: Landmark) => void;
  onDeleteLandmark: (id: string) => void;
  onUpdateShape: (updated: MapShape) => void;
  onDeleteShape: (id: string) => void;
  onCreateLinkedPortal: (source: Landmark) => void;
  onJumpToLandmark: (lm: Landmark) => void;
  onFlyToCoords: (dimensionId: string, x: number, z: number) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

const DetailInspectorInner: React.FC<DetailInspectorProps> = ({
  landmark,
  shape,
  allLandmarks,
  dimensions,
  onUpdateLandmark,
  onDeleteLandmark,
  onUpdateShape,
  onDeleteShape,
  onCreateLinkedPortal,
  onJumpToLandmark,
  onFlyToCoords,
  onClose,
  onToast,
}) => {
  const [notesTab, setNotesTab] = useState<"write" | "preview">("write");

  const activeNotes = landmark?.notes ?? shape?.notes ?? "";
  const renderedNotesHtml = useMemo(() => {
    if (!activeNotes.trim()) {
      return "<p class='empty-md'>No Markdown notes yet. Switch to <strong>Write</strong> to add notes, checklists, or farm specs.</p>";
    }
    return marked.parse(activeNotes) as string;
  }, [activeNotes]);

  if (!landmark && !shape) return null;

  if (landmark) {
    const linkedTarget = landmark.linkedLandmarkId
      ? allLandmarks.find((l) => l.id === landmark.linkedLandmarkId) ?? null
      : null;
    const portalSuggestion = convertPortalCoords(
      landmark.x,
      landmark.z,
      landmark.dimension,
    );

    const linkCandidates = allLandmarks.filter((l) => l.id !== landmark.id);

    return (
      <aside className="detail-inspector">
        <div className="inspector-header">
          <div className="inspector-title-row">
            <button
              type="button"
              className={`star-toggle ${landmark.pinned ? "active" : ""}`}
              title={landmark.pinned ? "Unpin favorite" : "Pin to top"}
              onClick={() =>
                onUpdateLandmark({
                  ...landmark,
                  pinned: !landmark.pinned,
                  updatedAt: new Date().toISOString(),
                })
              }
            >
              <Star size={16} fill={landmark.pinned ? "currentColor" : "none"} />
            </button>
            <input
              type="text"
              className="inspector-title-input"
              value={landmark.title}
              placeholder="Landmark Title"
              onChange={(e) =>
                onUpdateLandmark({
                  ...landmark,
                  title: e.target.value,
                  updatedAt: new Date().toISOString(),
                })
              }
            />
          </div>
          <button
            type="button"
            className="icon-only-btn"
            onClick={onClose}
            title="Close Inspector"
          >
            <X size={16} />
          </button>
        </div>

        <div className="inspector-scroll">
          {/* Quick Actions */}
          <div className="inspector-quick-actions">
            <button
              type="button"
              className="btn-xs"
              onClick={() =>
                onFlyToCoords(landmark.dimension, landmark.x, landmark.z)
              }
            >
              <Crosshair size={12} /> Center Map
            </button>
            <button
              type="button"
              className="btn-xs"
              onClick={() => {
                const cmd = `/tp @s ${landmark.x} ${landmark.y} ${landmark.z}`;
                void navigator.clipboard?.writeText(cmd);
                onToast(`Copied: ${cmd}`);
              }}
            >
              <Copy size={12} /> Copy /tp
            </button>
            <button
              type="button"
              className="btn-xs danger"
              onClick={() => onDeleteLandmark(landmark.id)}
            >
              <Trash2 size={12} /> Delete
            </button>
          </div>

          {/* Completed Toggle + Optional 5-Star Village Rating */}
          <div className="field-section status-rating-box">
            <label className="check-row completed-check-row">
              <input
                type="checkbox"
                checked={Boolean(landmark.completed)}
                onChange={(e) =>
                  onUpdateLandmark({
                    ...landmark,
                    completed: e.target.checked,
                    updatedAt: new Date().toISOString(),
                  })
                }
              />
              <span>Completed</span>
            </label>

            {(landmark.icon === "village" ||
              landmark.category.toLowerCase().includes("village") ||
              (landmark.rating ?? 0) > 0) && (
              <div className="village-rating-row">
                <span className="vr-label">Village Rating:</span>
                <div className="star-rating-group" role="group" aria-label="Village 5-star rating">
                  {[1, 2, 3, 4, 5].map((starVal) => {
                    const active = (landmark.rating ?? 0) >= starVal;
                    return (
                      <button
                        key={starVal}
                        type="button"
                        className={`rating-star-btn ${active ? "filled" : ""}`}
                        title={`Rate ${starVal} star${starVal > 1 ? "s" : ""} (click again to clear)`}
                        onClick={() =>
                          onUpdateLandmark({
                            ...landmark,
                            rating:
                              landmark.rating === starVal ? null : starVal,
                            updatedAt: new Date().toISOString(),
                          })
                        }
                      >
                        ★
                      </button>
                    );
                  })}
                  {(landmark.rating ?? 0) > 0 && (
                    <span className="rating-num">{landmark.rating}/5</span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Coordinates & Dimension */}
          <div className="field-section">
            <label className="field-label">Coordinates &amp; Dimension</label>
            <div className="xyz-grid">
              <label>
                <span>X</span>
                <input
                  type="number"
                  value={landmark.x}
                  onChange={(e) =>
                    onUpdateLandmark({
                      ...landmark,
                      x: Number(e.target.value) || 0,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                />
              </label>
              <label>
                <span>Y</span>
                <input
                  type="number"
                  value={landmark.y}
                  onChange={(e) =>
                    onUpdateLandmark({
                      ...landmark,
                      y: Number(e.target.value) || 0,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                />
              </label>
              <label>
                <span>Z</span>
                <input
                  type="number"
                  value={landmark.z}
                  onChange={(e) =>
                    onUpdateLandmark({
                      ...landmark,
                      z: Number(e.target.value) || 0,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                />
              </label>
            </div>

            <select
              className="full-select"
              value={landmark.dimension}
              onChange={(e) =>
                onUpdateLandmark({
                  ...landmark,
                  dimension: e.target.value,
                  updatedAt: new Date().toISOString(),
                })
              }
            >
              {dimensions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.id})
                </option>
              ))}
            </select>
          </div>

          {/* Icon & Color */}
          <div className="field-section">
            <label className="field-label">Icon &amp; Marker Color</label>
            <div className="icon-picker-grid">
              {LANDMARK_ICONS.map((ic) => (
                <button
                  key={ic.id}
                  type="button"
                  title={ic.label}
                  className={`icon-choice ${landmark.icon === ic.id ? "selected" : ""}`}
                  onClick={() =>
                    onUpdateLandmark({
                      ...landmark,
                      icon: ic.id,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                >
                  {ic.glyph}
                </button>
              ))}
            </div>

            <div className="color-swatches">
              {COLOR_PALETTE.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  className={`swatch ${landmark.color === hex ? "selected" : ""}`}
                  style={{ backgroundColor: hex }}
                  onClick={() =>
                    onUpdateLandmark({
                      ...landmark,
                      color: hex,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                />
              ))}
            </div>
          </div>

          {/* Category & Tags */}
          <div className="field-section">
            <label className="field-label">Category &amp; Tags</label>
            <input
              type="text"
              list="waystone-categories"
              className="full-input"
              placeholder="Category (e.g. Base, Portal, Farm / Mine)"
              value={landmark.category}
              onChange={(e) =>
                onUpdateLandmark({
                  ...landmark,
                  category: e.target.value,
                  updatedAt: new Date().toISOString(),
                })
              }
            />
            <datalist id="waystone-categories">
              {DEFAULT_CATEGORIES.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>

            <input
              type="text"
              className="full-input"
              placeholder="Comma-separated tags (e.g. villagers, iron-farm, portal)"
              value={landmark.tags.join(", ")}
              onChange={(e) => {
                const tags = e.target.value
                  .split(",")
                  .map((s) => s.trim().replace(/^#/, ""))
                  .filter(Boolean);
                onUpdateLandmark({
                  ...landmark,
                  tags,
                  updatedAt: new Date().toISOString(),
                });
              }}
            />
          </div>

          {/* Nether <-> Overworld Portal Linker */}
          <div className="field-section portal-card">
            <div className="portal-card-header">
              <span>🌀 Portal / Waypoint Link</span>
            </div>

            {linkedTarget ? (
              <div className="linked-portal-box">
                <div className="linked-meta">
                  <strong>{linkedTarget.title}</strong>
                  <span>
                    ({linkedTarget.x}, {linkedTarget.y}, {linkedTarget.z}) •{" "}
                    {linkedTarget.dimension.replace(/^minecraft:/, "")}
                  </span>
                </div>
                <div className="linked-actions">
                  <button
                    type="button"
                    className="btn-xs primary"
                    onClick={() => onJumpToLandmark(linkedTarget)}
                  >
                    <ArrowRightLeft size={12} /> Jump Through Portal
                  </button>
                  <button
                    type="button"
                    className="btn-xs"
                    title="Unlink"
                    onClick={() =>
                      onUpdateLandmark({
                        ...landmark,
                        linkedLandmarkId: null,
                        updatedAt: new Date().toISOString(),
                      })
                    }
                  >
                    <Unlink size={12} />
                  </button>
                </div>
              </div>
            ) : (
              <div className="unlinked-portal-box">
                {portalSuggestion && (
                  <button
                    type="button"
                    className="btn-portal-create"
                    onClick={() => onCreateLinkedPortal(landmark)}
                  >
                    <Link2 size={13} />
                    <span>
                      Create 8:1 Portal in {portalSuggestion.targetLabel} (
                      {portalSuggestion.x}, {portalSuggestion.z})
                    </span>
                  </button>
                )}

                {linkCandidates.length > 0 && (
                  <select
                    className="full-select"
                    value=""
                    onChange={(e) => {
                      if (!e.target.value) return;
                      onUpdateLandmark({
                        ...landmark,
                        linkedLandmarkId: e.target.value,
                        updatedAt: new Date().toISOString(),
                      });
                    }}
                  >
                    <option value="">Or link to an existing landmark…</option>
                    {linkCandidates.map((cand) => (
                      <option key={cand.id} value={cand.id}>
                        {cand.title} ({cand.x}, {cand.z})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>

          {/* Markdown Notes */}
          <div className="field-section notes-section">
            <div className="notes-header">
              <label className="field-label">Markdown Notes</label>
              <div className="seg-toggle">
                <button
                  type="button"
                  className={notesTab === "write" ? "active" : ""}
                  onClick={() => setNotesTab("write")}
                >
                  Write
                </button>
                <button
                  type="button"
                  className={notesTab === "preview" ? "active" : ""}
                  onClick={() => setNotesTab("preview")}
                >
                  Preview
                </button>
              </div>
            </div>

            {notesTab === "write" ? (
              <textarea
                className="notes-textarea"
                rows={7}
                placeholder="Write Markdown notes, chest inventories, villager trades, or redstone instructions…"
                value={landmark.notes}
                onChange={(e) =>
                  onUpdateLandmark({
                    ...landmark,
                    notes: e.target.value,
                    updatedAt: new Date().toISOString(),
                  })
                }
              />
            ) : (
              <div
                className="markdown-body notes-preview"
                dangerouslySetInnerHTML={{ __html: renderedNotesHtml }}
              />
            )}
          </div>
        </div>
      </aside>
    );
  }

  // Shape Inspector (Route or Claimed Region)
  const s = shape!;
  const center = polygonCentroid(s.points);
  const length = routeLengthBlocks(s.points);
  const area = polygonAreaBlocks(s.points);

  return (
    <aside className="detail-inspector">
      <div className="inspector-header">
        <div className="inspector-title-row">
          <span className="shape-type-pill">
            {s.kind === "route" ? "Route" : "Region"}
          </span>
          <input
            type="text"
            className="inspector-title-input"
            value={s.title}
            placeholder="Overlay Name"
            onChange={(e) =>
              onUpdateShape({
                ...s,
                title: e.target.value,
                updatedAt: new Date().toISOString(),
              })
            }
          />
        </div>
        <button type="button" className="icon-only-btn" onClick={onClose}>
          <X size={16} />
        </button>
      </div>

      <div className="inspector-scroll">
        <div className="inspector-quick-actions">
          <button
            type="button"
            className="btn-xs"
            onClick={() => onFlyToCoords(s.dimension, center.x, center.z)}
          >
            <Crosshair size={12} /> Center Map
          </button>
          <button
            type="button"
            className="btn-xs danger"
            onClick={() => onDeleteShape(s.id)}
          >
            <Trash2 size={12} /> Delete
          </button>
        </div>

        <div className="shape-stats-box">
          <div>
            <span className="muted">Vertices:</span> <strong>{s.points.length}</strong>
          </div>
          {s.kind === "route" ? (
            <div>
              <span className="muted">Length:</span>{" "}
              <strong>
                {length.toLocaleString()} blocks ({(length / 16).toFixed(1)} chunks)
              </strong>
            </div>
          ) : (
            <div>
              <span className="muted">Area:</span>{" "}
              <strong>
                {area.toLocaleString()} blocks² ({(area / 256).toFixed(1)} chunks)
              </strong>
            </div>
          )}
        </div>

        <div className="field-section">
          <label className="field-label">Stroke &amp; Fill Color</label>
          <div className="color-swatches">
            {COLOR_PALETTE.map((hex) => (
              <button
                key={hex}
                type="button"
                className={`swatch ${s.color === hex ? "selected" : ""}`}
                style={{ backgroundColor: hex }}
                onClick={() =>
                  onUpdateShape({
                    ...s,
                    color: hex,
                    updatedAt: new Date().toISOString(),
                  })
                }
              />
            ))}
          </div>

          <label className="check-row" style={{ marginTop: 8 }}>
            <input
              type="checkbox"
              checked={s.dashed}
              onChange={(e) =>
                onUpdateShape({
                  ...s,
                  dashed: e.target.checked,
                  updatedAt: new Date().toISOString(),
                })
              }
            />
            <span>Dashed border / planned route line</span>
          </label>
        </div>

        <div className="field-section">
          <label className="field-label">Category &amp; Tags</label>
          <input
            type="text"
            className="full-input"
            value={s.category}
            placeholder="Category (e.g. Infrastructure, District)"
            onChange={(e) =>
              onUpdateShape({
                ...s,
                category: e.target.value,
                updatedAt: new Date().toISOString(),
              })
            }
          />
          <input
            type="text"
            className="full-input"
            placeholder="Comma-separated tags"
            value={s.tags.join(", ")}
            onChange={(e) =>
              onUpdateShape({
                ...s,
                tags: e.target.value
                  .split(",")
                  .map((t) => t.trim().replace(/^#/, ""))
                  .filter(Boolean),
                updatedAt: new Date().toISOString(),
              })
            }
          />
        </div>

        <div className="field-section notes-section">
          <div className="notes-header">
            <label className="field-label">Markdown Notes</label>
            <div className="seg-toggle">
              <button
                type="button"
                className={notesTab === "write" ? "active" : ""}
                onClick={() => setNotesTab("write")}
              >
                Write
              </button>
              <button
                type="button"
                className={notesTab === "preview" ? "active" : ""}
                onClick={() => setNotesTab("preview")}
              >
                Preview
              </button>
            </div>
          </div>

          {notesTab === "write" ? (
            <textarea
              className="notes-textarea"
              rows={6}
              placeholder="Add route construction notes, ice block counts, or claim rules…"
              value={s.notes}
              onChange={(e) =>
                onUpdateShape({
                  ...s,
                  notes: e.target.value,
                  updatedAt: new Date().toISOString(),
                })
              }
            />
          ) : (
            <div
              className="markdown-body notes-preview"
              dangerouslySetInnerHTML={{ __html: renderedNotesHtml }}
            />
          )}
        </div>
      </div>
    </aside>
  );
};

export const DetailInspector = React.memo(DetailInspectorInner);
