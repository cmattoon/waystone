pub mod annotations;
pub mod anvil;
pub mod demo_world;
pub mod nbt;
pub mod palette;
pub mod renderer;
pub mod settings;
pub mod structures;

use annotations::{
    export_atlas_to_file, import_atlas_from_file, load_world_atlas, save_png_data_url,
    save_world_atlas, WorldAtlasData,
};
use anvil::{
    discover_local_worlds_with_custom, load_world_summary, parse_region_from_file,
    read_player_position, DiscoveredWorld, ParsedRegion, PlayerPosition, WorldSummary,
};
use demo_world::generate_demo_world;
use renderer::{
    encode_rgba_to_png_data_url, inspect_from_parsed_region, inspect_single_column,
    render_parsed_region_rgba, BlockInspectInfo, CachedRegionSurface, RenderSettings,
    RenderedRegionTile,
};
use serde::Serialize;
use settings::{
    add_custom_search_path, load_app_settings, remove_custom_search_path, AppSettings,
};
use structures::{scan_dimension_structures, DetectedStructure};
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::Response;
use tauri::State;

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct RegionCoordKey {
    region_dir: String,
    region_x: i32,
    region_z: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct RegionRenderKey {
    region_dir: String,
    region_x: i32,
    region_z: i32,
    settings: RenderSettings,
}

struct CachedRenderEntry {
    rgba: Arc<Vec<u8>>,
    non_empty_chunks: usize,
    surface: Arc<CachedRegionSurface>,
}

struct LruMap<K, V> {
    entries: HashMap<K, V>,
    order: VecDeque<K>,
    max_entries: usize,
}

impl<K: Clone + Eq + std::hash::Hash, V> LruMap<K, V> {
    fn new(max_entries: usize) -> Self {
        Self {
            entries: HashMap::new(),
            order: VecDeque::new(),
            max_entries,
        }
    }

    fn get(&self, key: &K) -> Option<&V> {
        self.entries.get(key)
    }

    fn insert(&mut self, key: K, val: V) {
        if !self.entries.contains_key(&key) {
            if self.entries.len() >= self.max_entries {
                if let Some(oldest) = self.order.pop_front() {
                    self.entries.remove(&oldest);
                }
            }
            self.order.push_back(key.clone());
        }
        self.entries.insert(key, val);
    }

    fn clear(&mut self) {
        self.entries.clear();
        self.order.clear();
    }
}

pub struct AppState {
    /// Tier 1: Parsed & unpacked chunks in RAM (40 regions) — zero disk/Zlib/NBT work during Y-slicing!
    parsed_regions: Arc<Mutex<LruMap<RegionCoordKey, Arc<ParsedRegion>>>>,
    /// Tier 2: Rendered RGBA + surface hover metadata (160 tiles)
    rendered_tiles: Arc<Mutex<LruMap<RegionRenderKey, CachedRenderEntry>>>,
    /// Cached structure scan results per dimension `region_dir`
    structures_cache: Arc<Mutex<HashMap<String, Vec<DetectedStructure>>>>,
    /// Dedicated 16 MB-stack Rayon worker pool
    pub render_pool: Arc<rayon::ThreadPool>,
    /// Serializes region jobs onto `render_pool` so 1024 chunks saturate all cores cleanly
    pub render_gate: Arc<Mutex<()>>,
    /// Monotonic generation token to immediately cancel superseded Y-slice requests
    pub latest_generation: Arc<AtomicU64>,
}

impl Default for AppState {
    fn default() -> Self {
        let pool = rayon::ThreadPoolBuilder::new()
            .thread_name(|idx| format!("waystone-worker-{idx}"))
            .stack_size(16 * 1024 * 1024)
            .build()
            .expect("failed creating Waystone render thread pool");

        Self {
            parsed_regions: Arc::new(Mutex::new(LruMap::new(40))),
            rendered_tiles: Arc::new(Mutex::new(LruMap::new(160))),
            structures_cache: Arc::new(Mutex::new(HashMap::new())),
            render_pool: Arc::new(pool),
            render_gate: Arc::new(Mutex::new(())),
            latest_generation: Arc::new(AtomicU64::new(0)),
        }
    }
}

impl AppState {
    fn clear_all_caches(&self) {
        if let Ok(mut p) = self.parsed_regions.lock() {
            p.clear();
        }
        if let Ok(mut r) = self.rendered_tiles.lock() {
            r.clear();
        }
        if let Ok(mut s) = self.structures_cache.lock() {
            s.clear();
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenWorldResponse {
    pub world: WorldSummary,
    pub atlas: WorldAtlasData,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveryBundle {
    pub settings: AppSettings,
    pub worlds: Vec<DiscoveredWorld>,
}

#[tauri::command]
fn get_app_settings() -> AppSettings {
    load_app_settings()
}

#[tauri::command]
fn list_discovered_worlds() -> Vec<DiscoveredWorld> {
    let settings = load_app_settings();
    discover_local_worlds_with_custom(&settings.custom_search_paths)
}

#[tauri::command]
fn add_search_path(path: String) -> Result<DiscoveryBundle, String> {
    let settings = add_custom_search_path(&path)?;
    let worlds = discover_local_worlds_with_custom(&settings.custom_search_paths);
    Ok(DiscoveryBundle { settings, worlds })
}

#[tauri::command]
fn remove_search_path(path: String) -> Result<DiscoveryBundle, String> {
    let settings = remove_custom_search_path(&path)?;
    let worlds = discover_local_worlds_with_custom(&settings.custom_search_paths);
    Ok(DiscoveryBundle { settings, worlds })
}

#[tauri::command]
fn get_player_position(world_path: String) -> Option<PlayerPosition> {
    let path = settings::expand_tilde(&world_path);
    read_player_position(&path)
}

#[tauri::command]
fn open_world(world_path: String, state: State<'_, AppState>) -> Result<OpenWorldResponse, String> {
    let path = settings::expand_tilde(&world_path);
    let world = load_world_summary(&path)?;
    let atlas = load_world_atlas(&path, &world.level_name)?;
    state.clear_all_caches();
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
    state.clear_all_caches();
    Ok(OpenWorldResponse { world, atlas })
}

#[tauri::command]
fn set_render_generation(generation: u64, state: State<'_, AppState>) {
    state
        .latest_generation
        .fetch_max(generation, Ordering::Release);
}

fn get_or_render_entry(
    region_dir: String,
    region_x: i32,
    region_z: i32,
    settings: RenderSettings,
    generation: Option<u64>,
    parsed_cache: &Arc<Mutex<LruMap<RegionCoordKey, Arc<ParsedRegion>>>>,
    rendered_cache: &Arc<Mutex<LruMap<RegionRenderKey, CachedRenderEntry>>>,
    pool: &Arc<rayon::ThreadPool>,
    gate: &Arc<Mutex<()>>,
    latest_gen: &Arc<AtomicU64>,
) -> Result<CachedRenderEntry, String> {
    if let Some(g) = generation {
        if g < latest_gen.load(Ordering::Acquire) {
            return Err("STALE".to_string());
        }
    }

    let render_key = RegionRenderKey {
        region_dir: region_dir.clone(),
        region_x,
        region_z,
        settings,
    };

    if let Ok(guard) = rendered_cache.lock() {
        if let Some(hit) = guard.get(&render_key) {
            return Ok(CachedRenderEntry {
                rgba: Arc::clone(&hit.rgba),
                non_empty_chunks: hit.non_empty_chunks,
                surface: Arc::clone(&hit.surface),
            });
        }
    }

    let _gate = gate.lock().unwrap_or_else(|e| e.into_inner());

    // Re-check staleness & cache after acquiring gate!
    if let Some(g) = generation {
        if g < latest_gen.load(Ordering::Acquire) {
            return Err("STALE".to_string());
        }
    }
    if let Ok(guard) = rendered_cache.lock() {
        if let Some(hit) = guard.get(&render_key) {
            return Ok(CachedRenderEntry {
                rgba: Arc::clone(&hit.rgba),
                non_empty_chunks: hit.non_empty_chunks,
                surface: Arc::clone(&hit.surface),
            });
        }
    }

    let coord_key = RegionCoordKey {
        region_dir: region_dir.clone(),
        region_x,
        region_z,
    };

    let parsed_region = {
        let existing = parsed_cache
            .lock()
            .ok()
            .and_then(|g| g.get(&coord_key).cloned());
        if let Some(hit) = existing {
            hit
        } else {
            let mca_path = Path::new(&region_dir).join(format!("r.{region_x}.{region_z}.mca"));
            if !mca_path.is_file() {
                return Err(format!("Region file not found: {}", mca_path.display()));
            }
            let parsed = Arc::new(pool.install(|| parse_region_from_file(&mca_path))?);
            if let Ok(mut guard) = parsed_cache.lock() {
                guard.insert(coord_key, Arc::clone(&parsed));
            }
            parsed
        }
    };

    let (rgba_vec, non_empty_chunks, surface) =
        pool.install(|| render_parsed_region_rgba(&parsed_region, settings));

    let entry = CachedRenderEntry {
        rgba: Arc::new(rgba_vec),
        non_empty_chunks,
        surface: Arc::new(surface),
    };

    if let Ok(mut guard) = rendered_cache.lock() {
        guard.insert(
            render_key,
            CachedRenderEntry {
                rgba: Arc::clone(&entry.rgba),
                non_empty_chunks: entry.non_empty_chunks,
                surface: Arc::clone(&entry.surface),
            },
        );
    }

    Ok(entry)
}

/// Fast raw-binary RGBA IPC endpoint (`512 * 512 * 4 = 1,048,576` bytes directly to JS `ArrayBuffer`!)
#[tauri::command]
async fn render_region_rgba(
    region_dir: String,
    region_x: i32,
    region_z: i32,
    settings: RenderSettings,
    generation: Option<u64>,
    state: State<'_, AppState>,
) -> Result<Response, String> {
    if let Some(g) = generation {
        state.latest_generation.fetch_max(g, Ordering::Release);
    }

    let parsed_cache = Arc::clone(&state.parsed_regions);
    let rendered_cache = Arc::clone(&state.rendered_tiles);
    let pool = Arc::clone(&state.render_pool);
    let gate = Arc::clone(&state.render_gate);
    let latest_gen = Arc::clone(&state.latest_generation);

    let entry = tauri::async_runtime::spawn_blocking(move || {
        get_or_render_entry(
            region_dir,
            region_x,
            region_z,
            settings,
            generation,
            &parsed_cache,
            &rendered_cache,
            &pool,
            &gate,
            &latest_gen,
        )
    })
    .await
    .map_err(|e| format!("Render worker join error: {e}"))??;

    // Avoid cloning the 1 MB Vec if we hold the sole transient reference, else copy slice
    let bytes = match Arc::try_unwrap(entry.rgba) {
        Ok(vec) => vec,
        Err(arc) => (*arc).clone(),
    };
    Ok(Response::new(bytes))
}

#[tauri::command]
async fn render_region_tile(
    region_dir: String,
    region_x: i32,
    region_z: i32,
    settings: RenderSettings,
    state: State<'_, AppState>,
) -> Result<RenderedRegionTile, String> {
    let parsed_cache = Arc::clone(&state.parsed_regions);
    let rendered_cache = Arc::clone(&state.rendered_tiles);
    let pool = Arc::clone(&state.render_pool);
    let gate = Arc::clone(&state.render_gate);
    let latest_gen = Arc::clone(&state.latest_generation);

    tauri::async_runtime::spawn_blocking(move || {
        let entry = get_or_render_entry(
            region_dir,
            region_x,
            region_z,
            settings,
            None,
            &parsed_cache,
            &rendered_cache,
            &pool,
            &gate,
            &latest_gen,
        )?;
        let image_data_url = encode_rgba_to_png_data_url(&entry.rgba)?;
        Ok(RenderedRegionTile {
            region_x,
            region_z,
            image_data_url,
            non_empty_chunks: entry.non_empty_chunks,
        })
    })
    .await
    .map_err(|e| format!("Render worker join error: {e}"))?
}

#[tauri::command]
async fn scan_structures(
    region_dir: String,
    state: State<'_, AppState>,
) -> Result<Vec<DetectedStructure>, String> {
    if let Ok(guard) = state.structures_cache.lock() {
        if let Some(cached) = guard.get(&region_dir) {
            return Ok(cached.clone());
        }
    }

    let cache = Arc::clone(&state.structures_cache);
    let pool = Arc::clone(&state.render_pool);

    tauri::async_runtime::spawn_blocking(move || {
        let found = pool.install(|| scan_dimension_structures(Path::new(&region_dir)))?;
        if let Ok(mut guard) = cache.lock() {
            guard.insert(region_dir, found.clone());
        }
        Ok(found)
    })
    .await
    .map_err(|e| format!("Structure scanner worker error: {e}"))?
}

#[tauri::command]
fn clear_tile_cache(state: State<'_, AppState>) -> Result<(), String> {
    state.clear_all_caches();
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

    let render_key = RegionRenderKey {
        region_dir: region_dir.clone(),
        region_x,
        region_z,
        settings,
    };

    let cached_surface = state
        .rendered_tiles
        .lock()
        .ok()
        .and_then(|g| g.get(&render_key).map(|e| Arc::clone(&e.surface)));

    let found = if let Some(surface) = cached_surface {
        surface.inspect(local_x, local_z)
    } else {
        let coord_key = RegionCoordKey {
            region_dir: region_dir.clone(),
            region_x,
            region_z,
        };
        let cached_parsed = state
            .parsed_regions
            .lock()
            .ok()
            .and_then(|g| g.get(&coord_key).cloned());

        if let Some(parsed) = cached_parsed {
            inspect_from_parsed_region(&parsed, world_x, world_z, settings)
        } else {
            let mca_path = Path::new(&region_dir).join(format!("r.{region_x}.{region_z}.mca"));
            if mca_path.is_file() {
                state
                    .render_pool
                    .install(|| inspect_single_column(&mca_path, world_x, world_z, settings))
            } else {
                None
            }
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
            get_app_settings,
            list_discovered_worlds,
            add_search_path,
            remove_search_path,
            get_player_position,
            open_world,
            create_and_open_demo_world,
            set_render_generation,
            render_region_rgba,
            render_region_tile,
            scan_structures,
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
