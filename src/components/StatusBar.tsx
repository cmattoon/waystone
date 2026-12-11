import React from "react";
import { cleanMcName, convertPortalCoords } from "../constants";
import type { BlockInspectInfo, CameraState } from "../types";

interface StatusBarProps {
  inspectInfo: BlockInspectInfo | null;
  dimensionId: string;
  camera: CameraState;
  loadingTiles: number;
  loadedTiles: number;
  totalRegions: number;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  inspectInfo,
  dimensionId,
  camera,
  loadingTiles,
  loadedTiles,
  totalRegions,
}) => {
  const portal = inspectInfo
    ? convertPortalCoords(inspectInfo.x, inspectInfo.z, dimensionId)
    : null;

  return (
    <footer className="status-bar">
      <div className="status-left">
        {inspectInfo ? (
          <>
            <span className="status-pill coords-pill">
              <strong>X</strong> {inspectInfo.x}{" "}
              {inspectInfo.y !== null && (
                <>
                  <strong>Y</strong> {inspectInfo.y}{" "}
                </>
              )}
              <strong>Z</strong> {inspectInfo.z}
            </span>

            <span className="status-pill">
              <span className="muted">Block:</span>{" "}
              <strong>{cleanMcName(inspectInfo.block)}</strong>
              {inspectInfo.waterDepth > 0 && (
                <span className="muted"> ({inspectInfo.waterDepth}m deep)</span>
              )}
            </span>

            <span className="status-pill">
              <span className="muted">Biome:</span>{" "}
              <strong>{cleanMcName(inspectInfo.biome)}</strong>
            </span>

            <span className="status-pill mono-small">
              Chunk ({inspectInfo.chunkX}, {inspectInfo.chunkZ}) • r.
              {inspectInfo.regionX}.{inspectInfo.regionZ}.mca
            </span>

            {portal && (
              <span className="status-pill portal-pill">
                🌀 {portal.targetLabel}: {portal.x}, {portal.z}
              </span>
            )}
          </>
        ) : (
          <span className="status-pill muted">
            Hover over the map to inspect block height, surface material, biome &
            region coordinates
          </span>
        )}
      </div>

      <div className="status-right">
        {loadingTiles > 0 ? (
          <span className="status-pill rendering-pill">
            Rendering {loadingTiles} region{loadingTiles === 1 ? "" : "s"}…
          </span>
        ) : (
          <span className="status-pill muted">
            Regions: {loadedTiles}/{totalRegions} cached
          </span>
        )}
        <span className="status-pill mono-small">
          Zoom {camera.zoom >= 1 ? `${camera.zoom.toFixed(1)}×` : `1:${Math.round(1 / camera.zoom)}`}
        </span>
      </div>
    </footer>
  );
};
