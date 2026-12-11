use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    /// User-configured arbitrary directories to scan for Minecraft saves / modpack instances
    #[serde(default)]
    pub custom_search_paths: Vec<String>,
}

fn settings_file_path() -> PathBuf {
    let dir = dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("waystone-minecraft-mapper");
    let _ = fs::create_dir_all(&dir);
    dir.join("app-settings.json")
}

pub fn expand_tilde(raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    if trimmed == "~" {
        if let Some(home) = dirs::home_dir() {
            return home;
        }
    } else if let Some(rest) = trimmed.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    }
    PathBuf::from(trimmed)
}

pub fn normalize_search_path(raw: &str) -> Result<String, String> {
    let expanded = expand_tilde(raw);
    if !expanded.exists() {
        return Err(format!("Folder does not exist: {}", expanded.display()));
    }
    if !expanded.is_dir() {
        return Err(format!("Path is not a directory: {}", expanded.display()));
    }
    let canon = expanded.canonicalize().unwrap_or(expanded);
    Ok(canon.to_string_lossy().into_owned())
}

pub fn load_app_settings() -> AppSettings {
    let path = settings_file_path();
    if let Ok(raw) = fs::read_to_string(path) {
        if let Ok(parsed) = serde_json::from_str::<AppSettings>(&raw) {
            return parsed;
        }
    }
    AppSettings::default()
}

pub fn save_app_settings(settings: &AppSettings) -> Result<(), String> {
    let path = settings_file_path();
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Failed serializing settings: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Failed writing {}: {e}", path.display()))
}

pub fn add_custom_search_path(raw_path: &str) -> Result<AppSettings, String> {
    let normalized = normalize_search_path(raw_path)?;
    let mut settings = load_app_settings();
    if !settings.custom_search_paths.iter().any(|p| p == &normalized) {
        settings.custom_search_paths.push(normalized);
        save_app_settings(&settings)?;
    }
    Ok(settings)
}

pub fn remove_custom_search_path(target_path: &str) -> Result<AppSettings, String> {
    let target_expanded = expand_tilde(target_path);
    let target_canon = target_expanded
        .canonicalize()
        .unwrap_or(target_expanded)
        .to_string_lossy()
        .into_owned();

    let mut settings = load_app_settings();
    settings
        .custom_search_paths
        .retain(|p| p != target_path && p != &target_canon);
    save_app_settings(&settings)?;
    Ok(settings)
}

/// Check if a directory name can be skipped when recursively searching for `level.dat` worlds
pub fn should_skip_dir_during_world_scan(name: &str) -> bool {
    if name.starts_with('.') && name != ".minecraft" {
        return true;
    }
    matches!(
        name,
        "region"
            | "entities"
            | "poi"
            | "DIM-1"
            | "DIM1"
            | "dimensions"
            | "data"
            | "datapacks"
            | "playerdata"
            | "players"
            | "advancements"
            | "stats"
            | "mods"
            | "libraries"
            | "assets"
            | "resourcepacks"
            | "shaderpacks"
            | "config"
            | "defaultconfigs"
            | "kubejs"
            | "scripts"
            | "logs"
            | "crash-reports"
            | "backups"
            | "downloads"
            | "caches"
            | "jre"
            | "runtimes"
            | "node_modules"
            | "target"
    )
}

/// Derive a concise context label for a world discovered under `root`
pub fn derive_custom_source_label(root: &Path, world_dir: &Path) -> String {
    let root_name = root
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Custom".to_string());

    if world_dir == root {
        return "Custom World".to_string();
    }

    if let Ok(rel) = world_dir.strip_prefix(root) {
        let comps: Vec<String> = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy().into_owned())
            .collect();
        // e.g. root = `.../Instances`, rel = `wtf/saves/New World` -> `"Instances • wtf"`
        // e.g. root = `.../wtf`, rel = `saves/New World` -> `"wtf"`
        if comps.len() >= 3 && comps[comps.len() - 2].eq_ignore_ascii_case("saves") {
            let instance_name = &comps[comps.len() - 3];
            return format!("{root_name} • {instance_name}");
        }
        if comps.len() == 2 && comps[0].eq_ignore_ascii_case("saves") {
            return root_name;
        }
    }

    root_name
}
