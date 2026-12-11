pub mod annotations;
pub mod anvil;
pub mod demo_world;
pub mod nbt;
pub mod palette;
pub mod renderer;

use annotations::{
    export_atlas_to_file, import_atlas_from_file, load_world_atlas, save_png_data_url,
    save_world_atlas, WorldAtlasData,
};
use anvil::{discover_local_worlds, load_world_summary, DiscoveredWorld, WorldSummary};
use demo_world::generate_demo_world;
use renderer::{
    inspect_single_column, render_region_file, BlockInspectInfo, CachedRegionSurface,
    RenderSettings, RenderedRegionTile,
};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::State;

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct RegionCacheKey {
    region_dir: String,
    region_x: i32,
    region_z: i32,
    settings: RenderSettings,
}

struct CachedEntry {
    tile: RenderedRegionTile,
    surface: Arc<CachedRegionSurface>,
}

pub struct MapperCache {
    entries: HashMap<RegionCacheKey, CachedEntry>,
    order: VecDeque<RegionCacheKey>,
    max_entries: usize,
}

impl MapperCache {
    pub fn new(max_entries: usize) -> Self {
        Self {
            entries: HashMap::new(),
            order: VecDeque::new(),
            max_entries,
        }
    }

    fn insert(&mut self, key: RegionCacheKey, entry: CachedEntry) {
        if !self.entries.contains_key(&key) {
            if self.entries.len() >= self.max_entries {
                if let Some(oldest) = self.order.pop_front() {
                    self.entries.remove(&oldest);
                }
            }
            self.order.push_back(key.clone());
        }
        self.entries.insert(key, entry);
    }

    fn clear(&mut self) {
        self.entries.clear();
        self.order.clear();
    }
}

pub struct AppState {
    pub cache: Arc<Mutex<MapperCache>>,
    /// Dedicated Rayon pool with 16 MB per-thread stack (macOS secondary pthreads default to 512 KB!)
    pub render_pool: Arc<rayon::ThreadPool>,
    /// Serialize region jobs onto `render_pool` so 1024 chunks saturate all cores without cross-region work-stealing stack nesting
    pub render_gate: Arc<Mutex<()>>,
}

impl Default for AppState {
    fn default() -> Self {
        let pool = rayon::ThreadPoolBuilder::new()
            .thread_name(|idx| format!("waystone-worker-{idx}"))
            .stack_size(16 * 1024 * 1024)
            .build()
            .expect("failed creating Waystone render thread pool");

        Self {
            cache: Arc::new(Mutex::new(MapperCache::new(256))),
            render_pool: Arc::new(pool),
            render_gate: Arc::new(Mutex::new(())),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenWorldResponse {
    pub world: WorldSummary,
    pub atlas: WorldAtlasData,
}

#[tauri::command]
fn list_discovered_worlds() -> Vec<DiscoveredWorld> {
    discover_local_worlds()
}

#[tauri::command]
fn open_world(world_path: String, state: State<'_, AppState>) -> Result<OpenWorldResponse, String> {
    let path = PathBuf::from(&world_path);
    let world = load_world_summary(&path)?;
    let atlas = load_world_atlas(&path, &world.level_name)?;
    if let Ok(mut guard) = state.cache.lock() {
        guard.clear();
    }
    Ok(OpenWorldResponse { world, atlas })
}

#[tauri::command]
fn create_and_open_demo_world(state: State<'_, AppState>) -> Result<OpenWorldResponse, String> {
    let demo_dir = dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("waystone-minecraft-mapper")
        .join("demo-world");
    let pool = Arc::clone(&state.render_pool);
    let dir_clone = demo_dir.clone();
    pool.install(|| generate_demo_world(&dir_clone))?;
    let world = load_world_summary(&demo_dir)?;
    let atlas = load_world_atlas(&demo_dir, &world.level_name)?;
    if let Ok(mut guard) = state.cache.lock() {
        guard.clear();
    }
    Ok(OpenWorldResponse { world, atlas })
}

#[tauri::command]
async fn render_region_tile(
    region_dir: String,
    region_x: i32,
    region_z: i32,
    settings: RenderSettings,
    state: State<'_, AppState>,
) -> Result<RenderedRegionTile, String> {
    let key = RegionCacheKey {
        region_dir: region_dir.clone(),
        region_x,
        region_z,
        settings,
    };

    {
        let guard = state.cache.lock().map_err(|e| e.to_string())?;
        if let Some(hit) = guard.entries.get(&key) {
            return Ok(hit.tile.clone());
        }
    }

    let cache_arc = Arc::clone(&state.cache);
    let pool_arc = Arc::clone(&state.render_pool);
    let gate_arc = Arc::clone(&state.render_gate);

    tauri::async_runtime::spawn_blocking(move || {
        // Re-check cache after acquiring gate in case a duplicate request arrived
        let _gate = gate_arc.lock().unwrap_or_else(|e| e.into_inner());
        if let Ok(guard) = cache_arc.lock() {
            if let Some(hit) = guard.entries.get(&key) {
                return Ok(hit.tile.clone());
            }
        }

        let mca_path = Path::new(&region_dir).join(format!("r.{region_x}.{region_z}.mca"));
        if !mca_path.is_file() {
            return Err(format!("Region file not found: {}", mca_path.display()));
        }

        let (tile, surface) =
            pool_arc.install(|| render_region_file(&mca_path, region_x, region_z, settings))?;

        if let Ok(mut guard) = cache_arc.lock() {
            guard.insert(
                key,
                CachedEntry {
                    tile: tile.clone(),
                    surface: Arc::new(surface),
                },
            );
        }
        Ok(tile)
    })
    .await
    .map_err(|e| format!("Render worker join error: {e}"))?
}

#[tauri::command]
fn clear_tile_cache(state: State<'_, AppState>) -> Result<(), String> {
    let mut guard = state.cache.lock().map_err(|e| e.to_string())?;
    guard.clear();
    Ok(())
}

#[tauri::command]
fn inspect_block(
    region_dir: String,
    world_x: i32,
    world_z: i32,
    settings: RenderSettings,
    state: State<'_, AppState>,
) -> Result<BlockInspectInfo, String> {
    let region_x = world_x.div_euclid(512);
    let region_z = world_z.div_euclid(512);
    let chunk_x = world_x.div_euclid(16);
    let chunk_z = world_z.div_euclid(16);
    let local_x = world_x.rem_euclid(512) as usize;
    let local_z = world_z.rem_euclid(512) as usize;

    let key = RegionCacheKey {
        region_dir: region_dir.clone(),
        region_x,
        region_z,
        settings,
    };

    let cached_surface = {
        let guard = state.cache.lock().map_err(|e| e.to_string())?;
        guard.entries.get(&key).map(|e| Arc::clone(&e.surface))
    };

    let found = if let Some(surface) = cached_surface {
        surface.inspect(local_x, local_z)
    } else {
        let mca_path = Path::new(&region_dir).join(format!("r.{region_x}.{region_z}.mca"));
        if mca_path.is_file() {
            state
                .render_pool
                .install(|| inspect_single_column(&mca_path, world_x, world_z, settings))
        } else {
            None
        }
    };

    match found {
        Some((y, block, biome, water_depth)) => Ok(BlockInspectInfo {
            x: world_x,
            y: Some(y),
            z: world_z,
            chunk_x,
            chunk_z,
            region_x,
            region_z,
            block: Some(block),
            biome: Some(biome),
            water_depth,
        }),
        None => Ok(BlockInspectInfo {
            x: world_x,
            y: None,
            z: world_z,
            chunk_x,
            chunk_z,
            region_x,
            region_z,
            block: None,
            biome: None,
        water_depth: 0,
        }),
    }
}

#[tauri::command]
fn save_atlas(world_path: String, atlas: WorldAtlasData) -> Result<String, String> {
    save_world_atlas(Path::new(&world_path), atlas)
}

#[tauri::command]
fn export_atlas_json(dest_path: String, atlas: WorldAtlasData) -> Result<String, String> {
    export_atlas_to_file(Path::new(&dest_path), atlas)
}

#[tauri::command]
fn import_atlas_json(src_path: String) -> Result<WorldAtlasData, String> {
    import_atlas_from_file(Path::new(&src_path))
}

#[tauri::command]
fn export_map_png(dest_path: String, data_url: String) -> Result<String, String> {
    save_png_data_url(Path::new(&dest_path), &data_url)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            list_discovered_worlds,
            open_world,
            create_and_open_demo_world,
            render_region_tile,
            clear_tile_cache,
            inspect_block,
            save_atlas,
            export_atlas_json,
            import_atlas_json,
            export_map_png,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Waystone application");
}
