import React, { useState } from "react";
import { FolderOpen, Globe, Sparkles, X } from "lucide-react";
import type { DiscoveredWorld } from "../types";

interface WorldPickerModalProps {
  discoveredWorlds: DiscoveredWorld[];
  hasActiveWorld: boolean;
  loading: boolean;
  error: string | null;
  onSelectWorldPath: (path: string) => void;
  onBrowseFolder: () => void;
  onOpenDemoWorld: () => void;
  onClose: () => void;
}

export const WorldPickerModal: React.FC<WorldPickerModalProps> = ({
  discoveredWorlds,
  hasActiveWorld,
  loading,
  error,
  onSelectWorldPath,
  onBrowseFolder,
  onOpenDemoWorld,
  onClose,
}) => {
  const [manualPath, setManualPath] = useState("");

  const formatDate = (ms: number | null) => {
    if (!ms || ms <= 0) return "";
    try {
      return new Date(ms).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
    } catch {
      return "";
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="world-modal">
        <div className="world-modal-header">
          <div>
            <h2>Waystone — Minecraft World Atlas</h2>
            <p>
              Open any Java Edition save (1.2 through 1.21+ &amp; 26.x) to explore
              terrain, slice caves, and record landmarks, Markdown notes, routes &amp;
              linked portals.
            </p>
          </div>
          {hasActiveWorld && (
            <button
              type="button"
              className="icon-only-btn"
              onClick={onClose}
              title="Close"
            >
              <X size={18} />
            </button>
          )}
        </div>

        {error && <div className="error-banner">{error}</div>}

        <div className="world-modal-actions">
          <button
            type="button"
            className="btn-primary-lg"
            disabled={loading}
            onClick={onBrowseFolder}
          >
            <FolderOpen size={17} />
            <span>Browse World Folder…</span>
          </button>

          <button
            type="button"
            className="btn-accent-lg"
            disabled={loading}
            onClick={onOpenDemoWorld}
          >
            <Sparkles size={17} />
            <span>Load Interactive Demo World</span>
          </button>
        </div>

        <form
          className="manual-path-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (manualPath.trim()) {
              onSelectWorldPath(manualPath.trim());
            }
          }}
        >
          <input
            type="text"
            placeholder="Or paste world folder path (e.g. ~/Library/Application Support/minecraft/saves/MyWorld)"
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
          />
          <button
            type="submit"
            className="btn-secondary"
            disabled={!manualPath.trim() || loading}
          >
            Open Path
          </button>
        </form>

        <div className="discovered-section">
          <div className="discovered-header">
            <span>Discovered Local Minecraft Saves ({discoveredWorlds.length})</span>
          </div>

          {discoveredWorlds.length === 0 ? (
            <div className="empty-worlds-card">
              <Globe size={28} />
              <p>
                Click <strong>Browse World Folder…</strong> to open any Minecraft
                save directory, or launch the{" "}
                <strong>Interactive Demo World</strong> to try Overworld, Nether,
                End, Y-slicing, and portal links right away.
              </p>
            </div>
          ) : (
            <div className="discovered-list">
              {discoveredWorlds.map((w) => (
                <button
                  key={w.path}
                  type="button"
                  className="discovered-world-row"
                  disabled={loading}
                  onClick={() => onSelectWorldPath(w.path)}
                >
                  {w.iconDataUrl ? (
                    <img
                      src={w.iconDataUrl}
                      alt=""
                      className="world-thumb"
                    />
                  ) : (
                    <div className="world-thumb placeholder">🗺️</div>
                  )}
                  <div className="world-row-meta">
                    <div className="world-row-title">
                      <strong>{w.levelName}</strong>
                      {w.versionName && (
                        <span className="version-badge">{w.versionName}</span>
                      )}
                      <span className="launcher-badge">{w.sourceLabel}</span>
                    </div>
                    <div className="world-row-sub">
                      <span>{w.folderName}</span>
                      {w.lastPlayed ? (
                        <span>• Last played {formatDate(w.lastPlayed)}</span>
                      ) : null}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
