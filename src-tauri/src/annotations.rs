use base64::Engine;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

pub const SIDECAR_FILENAME: &str = "waystone-atlas.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StructureUserState {
    #[serde(default)]
    pub completed: bool,
    /// Optional 1..=5 star rating (e.g., for Villages!)
    #[serde(default)]
    pub rating: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Coord3D {
    pub x: i32,
    pub y: i32,
    pub z: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Coord2D {
    pub x: f64,
    pub z: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Landmark {
    pub id: String,
    pub title: String,
    pub dimension: String,
    pub x: i32,
    pub y: i32,
    pub z: i32,
    pub icon: String,
    pub color: String,
    pub category: String,
    pub tags: Vec<String>,
    pub notes: String,
    pub visible: bool,
    pub pinned: bool,
    /// Optional ID of a paired landmark (e.g., Nether <-> Overworld portal link!)
    pub linked_landmark_id: Option<String>,
    #[serde(default)]
    pub completed: bool,
    #[serde(default)]
    pub rating: Option<u8>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapShape {
    pub id: String,
    /// `"route"` (polyline path/road/rail/tunnel) or `"region"` (claimed area / district / perimeter polygon)
    pub kind: String,
    pub title: String,
    pub dimension: String,
    pub points: Vec<Coord2D>,
    pub color: String,
    pub dashed: bool,
    pub category: String,
    pub tags: Vec<String>,
    pub notes: String,
    pub visible: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldAtlasData {
    pub schema_version: u32,
    pub world_name: String,
    pub world_notes: String,
    pub landmarks: Vec<Landmark>,
    pub shapes: Vec<MapShape>,
    #[serde(default)]
    pub structure_states: HashMap<String, StructureUserState>,
    #[serde(default)]
    pub storage_location: Option<String>,
}

impl WorldAtlasData {
    pub fn empty(world_name: &str) -> Self {
        Self {
            schema_version: 1,
            world_name: world_name.to_string(),
            world_notes: String::new(),
            landmarks: Vec::new(),
            shapes: Vec::new(),
            structure_states: HashMap::new(),
            storage_location: None,
        }
    }
}

fn fallback_sidecar_path(world_dir: &Path) -> PathBuf {
    let mut hash: u64 = 14695981039346656037;
    for b in world_dir.to_string_lossy().bytes() {
        hash ^= b as u64;
        hash = hash.wrapping_mul(1099511628211);
    }
    let base = dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("waystone-minecraft-mapper")
        .join("sidecars");
    let _ = fs::create_dir_all(&base);
    base.join(format!("atlas-{hash:016x}.json"))
}

pub fn load_world_atlas(world_dir: &Path, world_name: &str) -> Result<WorldAtlasData, String> {
    let primary = world_dir.join(SIDECAR_FILENAME);
    if primary.is_file() {
        let raw = fs::read_to_string(&primary)
            .map_err(|e| format!("Failed reading {}: {e}", primary.display()))?;
        let mut parsed: WorldAtlasData = serde_json::from_str(&raw)
            .map_err(|e| format!("Invalid JSON in {}: {e}", primary.display()))?;
        parsed.storage_location = Some(primary.to_string_lossy().into_owned());
        return Ok(parsed);
    }

    let fallback = fallback_sidecar_path(world_dir);
    if fallback.is_file() {
        let raw = fs::read_to_string(&fallback)
            .map_err(|e| format!("Failed reading {}: {e}", fallback.display()))?;
        let mut parsed: WorldAtlasData = serde_json::from_str(&raw)
            .map_err(|e| format!("Invalid JSON in {}: {e}", fallback.display()))?;
        parsed.storage_location = Some(fallback.to_string_lossy().into_owned());
        return Ok(parsed);
    }

    let mut fresh = WorldAtlasData::empty(world_name);
    fresh.storage_location = Some(primary.to_string_lossy().into_owned());
    Ok(fresh)
}

pub fn save_world_atlas(world_dir: &Path, mut data: WorldAtlasData) -> Result<String, String> {
    data.storage_location = None;
    let pretty = serde_json::to_string_pretty(&data)
        .map_err(|e| format!("Failed serializing atlas JSON: {e}"))?;

    let primary = world_dir.join(SIDECAR_FILENAME);
    match fs::write(&primary, &pretty) {
        Ok(()) => Ok(primary.to_string_lossy().into_owned()),
        Err(_) => {
            let fallback = fallback_sidecar_path(world_dir);
            fs::write(&fallback, &pretty).map_err(|e| {
                format!(
                    "Failed writing sidecar to both world folder and app data ({}): {e}",
                    fallback.display()
                )
            })?;
            Ok(fallback.to_string_lossy().into_owned())
        }
    }
}

pub fn export_atlas_to_file(dest_path: &Path, mut data: WorldAtlasData) -> Result<String, String> {
    data.storage_location = None;
    let pretty = serde_json::to_string_pretty(&data)
        .map_err(|e| format!("Failed serializing atlas JSON: {e}"))?;
    fs::write(dest_path, pretty)
        .map_err(|e| format!("Failed exporting atlas to {}: {e}", dest_path.display()))?;
    Ok(dest_path.to_string_lossy().into_owned())
}

pub fn import_atlas_from_file(src_path: &Path) -> Result<WorldAtlasData, String> {
    let raw = fs::read_to_string(src_path)
        .map_err(|e| format!("Failed reading {}: {e}", src_path.display()))?;
    let parsed: WorldAtlasData = serde_json::from_str(&raw)
        .map_err(|e| format!("Invalid Waystone JSON file: {e}"))?;
    Ok(parsed)
}

pub fn save_png_data_url(dest_path: &Path, data_url: &str) -> Result<String, String> {
    let b64 = data_url
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(data_url);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| format!("Invalid PNG base64 payload: {e}"))?;
    fs::write(dest_path, bytes)
        .map_err(|e| format!("Failed writing PNG to {}: {e}", dest_path.display()))?;
    Ok(dest_path.to_string_lossy().into_owned())
}
