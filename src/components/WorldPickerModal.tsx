import React, { useState } from "react";
import { FolderOpen, FolderPlus, Globe, Sparkles, Trash2, X } from "lucide-react";
import type { DiscoveredWorld } from "../types";

interface WorldPickerModalProps {
  discoveredWorlds: DiscoveredWorld[];
  customSearchPaths: string[];
  hasActiveWorld: boolean;
  loading: boolean;
  error: string | null;
  onSelectWorldPath: (path: string) => void;
  onBrowseFolder: () => void;
  onBrowseSearchFolder: () => void;
  onAddSearchPath: (path: string) => void;
  onRemoveSearchPath: (path: string) => void;
  onOpenDemoWorld: () => void;
  onClose: () => void;
}

export const WorldPickerModal: React.FC<WorldPickerModalProps> = ({
  discoveredWorlds,
  customSearchPaths,
  hasActiveWorld,
  loading,
  error,
  onSelectWorldPath,
  onBrowseFolder,
  onBrowseSearchFolder,
  onAddSearchPath,
  onRemoveSearchPath,
  onOpenDemoWorld,
  onClose,
}) => {
  const [manualPath, setManualPath] = useState("");
  const [searchFolderInput, setSearchFolderInput] = useState("");
  const [showManageFolders, setShowManageFolders] = useState(
    customSearchPaths.length > 0,
  );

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
              Open any Java Edition save (1.2 through 1.21+ &amp; 26.x) from
              Minecraft, CurseForge, Prism, Modrinth, or custom folders.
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
            <span>Open Single World…</span>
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
            placeholder="Paste a world path to open immediately (e.g. .../Instances/wtf/saves/New World)"
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
          />
          <button
            type="submit"
            className="btn-secondary"
            disabled={!manualPath.trim() || loading}
          >
            Open World
          </button>
        </form>

        {/* Persistent Custom Save / Modpack Instance Search Folders */}
        <div className="search-roots-panel">
          <div className="search-roots-header">
            <div className="search-roots-title">
              <span>
                Custom Save &amp; Modpack Folders ({customSearchPaths.length})
              </span>
              <button
                type="button"
                className="link-btn"
                onClick={() => setShowManageFolders((v) => !v)}
              >
                {showManageFolders ? "Hide" : "Manage"}
              </button>
            </div>
            <button
              type="button"
              className="btn-xs primary"
              disabled={loading}
              onClick={() => {
                setShowManageFolders(true);
                onBrowseSearchFolder();
              }}
              title="Add any CurseForge Instances folder, saves directory, or custom world folder"
            >
              <FolderPlus size={13} />
              <span>Add Saves / Instances Folder…</span>
            </button>
          </div>

          {showManageFolders && (
            <div className="search-roots-body">
              <form
                className="manual-path-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  const trimmed = searchFolderInput.trim();
                  if (trimmed) {
                    onAddSearchPath(trimmed);
                    setSearchFolderInput("");
                  }
                }}
              >
                <input
                  type="text"
                  placeholder="Add folder to scan (e.g. ~/Documents/curseforge/minecraft/Instances or any saves dir)"
                  value={searchFolderInput}
                  onChange={(e) => setSearchFolderInput(e.target.value)}
                />
                <button
                  type="submit"
                  className="btn-secondary"
                  disabled={!searchFolderInput.trim() || loading}
                >
                  Add Folder
                </button>
              </form>

              {customSearchPaths.length > 0 ? (
                <div className="custom-roots-list">
                  {customSearchPaths.map((rootPath) => (
                    <div key={rootPath} className="custom-root-chip">
                      <span className="custom-root-path" title={rootPath}>
                        {rootPath}
                      </span>
                      <button
                        type="button"
                        className="root-remove-btn"
                        title={`Remove ${rootPath} from watched folders`}
                        onClick={() => onRemoveSearchPath(rootPath)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="search-roots-hint">
                  Default Minecraft, CurseForge, Prism, MultiMC, and Modrinth
                  paths are scanned automatically. Add any extra drives or custom
                  modpack folders above!
                </div>
              )}
            </div>
          )}
        </div>

        <div className="discovered-section">
          <div className="discovered-header">
            <span>Discovered Local Minecraft Saves ({discoveredWorlds.length})</span>
          </div>

          {discoveredWorlds.length === 0 ? (
            <div className="empty-worlds-card">
              <Globe size={28} />
              <p>
                Click <strong>Open Single World…</strong> or{" "}
                <strong>Add Saves / Instances Folder…</strong> to scan custom
                locations, or launch the <strong>Interactive Demo World</strong>.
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
