use crate::nbt::{parse_maybe_gzipped_nbt, parse_nbt_slice, NbtTag};
use crate::palette::{is_air_or_invisible, legacy_biome_name, legacy_block_name, strip_ns};
use base64::Engine;
use flate2::read::{GzDecoder, ZlibDecoder};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DimensionSummary {
    pub id: String,
    pub name: String,
    pub region_dir: String,
    pub region_count: usize,
    pub min_region_x: i32,
    pub max_region_x: i32,
    pub min_region_z: i32,
    pub max_region_z: i32,
    pub regions: Vec<[i32; 2]>,
    pub default_min_y: i32,
    pub default_max_y: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldSummary {
    pub path: String,
    pub folder_name: String,
    pub level_name: String,
    pub version_name: Option<String>,
    pub data_version: Option<i32>,
    pub seed: Option<String>,
    pub spawn_x: i32,
    pub spawn_y: i32,
    pub spawn_z: i32,
    pub last_played: Option<i64>,
    pub game_type: Option<i32>,
    pub icon_data_url: Option<String>,
    pub dimensions: Vec<DimensionSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredWorld {
    pub path: String,
    pub folder_name: String,
    pub level_name: String,
    pub version_name: Option<String>,
    pub last_played: Option<i64>,
    pub icon_data_url: Option<String>,
    pub source_label: String,
}

/// Parsed section inside a chunk
pub struct ParsedSection {
    pub section_y: i32,
    pub block_palette: Vec<String>,
    /// Palette index per block (4096 entries: y*256 + z*16 + x), None if uniform `block_palette[0]`
    pub block_indices: Option<Box<[u16; 4096]>>,
    pub biome_palette: Vec<String>,
    /// Palette index per 4x4x4 cell (64 entries: cy*16 + cz*4 + cx), None if uniform `biome_palette[0]`
    pub biome_indices: Option<[u8; 64]>,
}

impl ParsedSection {
    #[inline]
    pub fn is_all_air(&self) -> bool {
        self.block_indices.is_none()
            && self
                .block_palette
                .first()
                .map(|b| is_air_or_invisible(b))
                .unwrap_or(true)
    }

    #[inline]
    pub fn get_block(&self, lx: usize, ly: usize, lz: usize) -> &str {
        let idx = match &self.block_indices {
            None => 0usize,
            Some(arr) => arr[(ly << 8) | (lz << 4) | lx] as usize,
        };
        self.block_palette
            .get(idx)
            .map(|s| s.as_str())
            .unwrap_or("minecraft:air")
    }

    #[inline]
    pub fn get_biome(&self, lx: usize, ly: usize, lz: usize) -> Option<&str> {
        if self.biome_palette.is_empty() {
            return None;
        }
        let idx = match &self.biome_indices {
            None => 0usize,
            Some(arr) => arr[((ly >> 2) << 4) | ((lz >> 2) << 2) | (lx >> 2)] as usize,
        };
        self.biome_palette.get(idx).map(|s| s.as_str())
    }
}

pub struct ParsedChunk {
    /// Sorted descending by `section_y` for fast top-down scanning
    pub sections: Vec<ParsedSection>,
    /// Fallback 2D column biomes (for pre-1.18 chunks)
    pub column_biomes: Option<Box<[String; 256]>>,
}

impl ParsedChunk {
    pub fn biome_at(&self, lx: usize, y: i32, lz: usize) -> &str {
        let sec_y = y.div_euclid(16);
        let ly = y.rem_euclid(16) as usize;
        for sec in &self.sections {
            if sec.section_y == sec_y {
                if let Some(b) = sec.get_biome(lx, ly, lz) {
                    return b;
                }
                break;
            }
        }
        if let Some(cols) = &self.column_biomes {
            return cols[(lz << 4) | lx].as_str();
        }
        if let Some(sec) = self.sections.first() {
            if let Some(b) = sec.get_biome(lx, 0, lz) {
                return b;
            }
        }
        "minecraft:plains"
    }
}

/// Parse `r.<x>.<z>.mca` coordinates from file name
pub fn parse_region_filename(file_name: &str) -> Option<(i32, i32)> {
    let rest = file_name.strip_prefix("r.")?.strip_suffix(".mca")?;
    let mut parts = rest.split('.');
    let rx: i32 = parts.next()?.parse().ok()?;
    let rz: i32 = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((rx, rz))
}

fn scan_region_dir(id: &str, name: &str, region_dir: &Path) -> Option<DimensionSummary> {
    let entries = fs::read_dir(region_dir).ok()?;
    let mut regions = Vec::new();
    let mut min_rx = i32::MAX;
    let mut max_rx = i32::MIN;
    let mut min_rz = i32::MAX;
    let mut max_rz = i32::MIN;

    for entry in entries.flatten() {
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        if !meta.is_file() || meta.len() < 4096 {
            continue;
        }
        let fname = entry.file_name();
        let Some(fname_str) = fname.to_str() else {
            continue;
        };
        if let Some((rx, rz)) = parse_region_filename(fname_str) {
            min_rx = min_rx.min(rx);
            max_rx = max_rx.max(rx);
            min_rz = min_rz.min(rz);
            max_rz = max_rz.max(rz);
            regions.push([rx, rz]);
        }
    }

    if regions.is_empty() {
        return None;
    }
    regions.sort_unstable();

    let (default_min_y, default_max_y) = if id.ends_with("the_nether") {
        (0, 127)
    } else if id.ends_with("the_end") {
        (0, 255)
    } else {
        (-64, 320)
    };

    Some(DimensionSummary {
        id: id.to_string(),
        name: name.to_string(),
        region_dir: region_dir.to_string_lossy().into_owned(),
        region_count: regions.len(),
        min_region_x: min_rx,
        max_region_x: max_rx,
        min_region_z: min_rz,
        max_region_z: max_rz,
        regions,
        default_min_y,
        default_max_y,
    })
}

fn friendly_dimension_name(id: &str) -> String {
    match id {
        "minecraft:overworld" => "Overworld".to_string(),
        "minecraft:the_nether" => "The Nether".to_string(),
        "minecraft:the_end" => "The End".to_string(),
        other => {
            let raw = strip_ns(other);
            raw.split(['_', '/'])
                .filter(|s| !s.is_empty())
                .map(|w| {
                    let mut chars = w.chars();
                    match chars.next() {
                        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                        None => String::new(),
                    }
                })
                .collect::<Vec<_>>()
                .join(" ")
        }
    }
}

pub fn discover_dimensions(world_dir: &Path) -> Vec<DimensionSummary> {
    let mut found: Vec<DimensionSummary> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();

    // 1. Classic Anvil locations (1.2 through 1.21.x)
    let classic = [
        ("minecraft:overworld", "Overworld", world_dir.join("region")),
        (
            "minecraft:the_nether",
            "The Nether",
            world_dir.join("DIM-1").join("region"),
        ),
        (
            "minecraft:the_end",
            "The End",
            world_dir.join("DIM1").join("region"),
        ),
    ];
    for (id, label, dir) in classic {
        if let Some(summary) = scan_region_dir(id, label, &dir) {
            seen_ids.insert(id.to_string());
            found.push(summary);
        }
    }

    // 2. Modern 26.1+ & Datapack dimensions: `<world>/dimensions/<namespace>/<dim_path...>/region`
    let dims_root = world_dir.join("dimensions");
    if let Ok(namespaces) = fs::read_dir(&dims_root) {
        for ns_entry in namespaces.flatten() {
            let ns_path = ns_entry.path();
            if !ns_path.is_dir() {
                continue;
            }
            let ns_name = ns_entry.file_name().to_string_lossy().into_owned();
            scan_nested_dimension_dirs(&ns_name, &ns_path, &ns_path, &mut seen_ids, &mut found, 0);
        }
    }

    // 3. Direct `.mca` folder fallback (if user selected a `region/` folder directly!)
    if found.is_empty() {
        if let Some(summary) = scan_region_dir("minecraft:overworld", "Region Folder", world_dir) {
            found.push(summary);
        }
    }

    // Order Overworld, Nether, End first, then custom dimensions alphabetically
    found.sort_by_key(|d| match d.id.as_str() {
        "minecraft:overworld" => (0, d.name.clone()),
        "minecraft:the_nether" => (1, d.name.clone()),
        "minecraft:the_end" => (2, d.name.clone()),
        _ => (3, d.name.clone()),
    });

    found
}

fn scan_nested_dimension_dirs(
    namespace: &str,
    ns_root: &Path,
    current: &Path,
    seen_ids: &mut HashSet<String>,
    out: &mut Vec<DimensionSummary>,
    depth: usize,
) {
    if depth > 4 {
        return;
    }
    let region_candidate = current.join("region");
    if region_candidate.is_dir() && current != ns_root {
        if let Ok(rel) = current.strip_prefix(ns_root) {
            let dim_key = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            let full_id = format!("{namespace}:{dim_key}");
            if !seen_ids.contains(&full_id) {
                let label = friendly_dimension_name(&full_id);
                if let Some(summary) = scan_region_dir(&full_id, &label, &region_candidate) {
                    seen_ids.insert(full_id);
                    out.push(summary);
                }
            }
        }
    }

    if let Ok(entries) = fs::read_dir(current) {
        for entry in entries.flatten() {
            let p = entry.path();
            let name = entry.file_name();
            if name == "region" || name == "entities" || name == "poi" || name == "data" {
                continue;
            }
            if p.is_dir() {
                scan_nested_dimension_dirs(namespace, ns_root, &p, seen_ids, out, depth + 1);
            }
        }
    }
}

fn read_icon_data_url(world_dir: &Path) -> Option<String> {
    let icon_path = world_dir.join("icon.png");
    let bytes = fs::read(icon_path).ok()?;
    if bytes.len() > 512 * 1024 {
        return None;
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some(format!("data:image/png;base64,{encoded}"))
}

pub fn load_world_summary(world_dir: &Path) -> Result<WorldSummary, String> {
    if !world_dir.exists() {
        return Err(format!("World folder does not exist: {}", world_dir.display()));
    }

    let folder_name = world_dir
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Minecraft World".to_string());

    let mut level_name = folder_name.clone();
    let mut version_name = None;
    let mut data_version = None;
    let mut seed: Option<String> = None;
    let mut spawn_x = 0;
    let mut spawn_y = 64;
    let mut spawn_z = 0;
    let mut last_played = None;
    let mut game_type = None;

    let level_dat_path = world_dir.join("level.dat");
    if let Ok(bytes) = fs::read(&level_dat_path) {
        if let Ok(root) = parse_maybe_gzipped_nbt(&bytes) {
            let data = root.get("Data").unwrap_or(&root);
            if let Some(name) = data.get("LevelName").and_then(|t| t.as_str()) {
                if !name.trim().is_empty() {
                    level_name = name.to_string();
                }
            }
            data_version = data.get("DataVersion").and_then(|t| t.as_i32());
            version_name = data
                .get("Version")
                .and_then(|v| v.get("Name"))
                .and_then(|t| t.as_str())
                .map(|s| s.to_string())
                .or_else(|| {
                    // 26.x stores `version` or `DataVersion`
                    data.get("version")
                        .and_then(|v| v.get("id"))
                        .and_then(|t| t.as_str())
                        .map(|s| s.to_string())
                });
            last_played = data.get("LastPlayed").and_then(|t| t.as_i64());
            game_type = data.get("GameType").and_then(|t| t.as_i32());

            // Classic SpawnX / SpawnY / SpawnZ
            if let Some(sx) = data.get("SpawnX").and_then(|t| t.as_i32()) {
                spawn_x = sx;
            }
            if let Some(sy) = data.get("SpawnY").and_then(|t| t.as_i32()) {
                spawn_y = sy;
            }
            if let Some(sz) = data.get("SpawnZ").and_then(|t| t.as_i32()) {
                spawn_z = sz;
            }

            // Modern 26.x `spawn.pos` IntArray [x, y, z]
            if let Some(pos) = data
                .get("spawn")
                .and_then(|s| s.get("pos"))
                .and_then(|p| p.as_int_array())
            {
                if pos.len() >= 3 {
                    spawn_x = pos[0];
                    spawn_y = pos[1];
                    spawn_z = pos[2];
                }
            }

            // Seed in 1.16–1.21 (`WorldGenSettings.seed`) or pre-1.16 (`RandomSeed`)
            if let Some(s) = data
                .get("WorldGenSettings")
                .and_then(|w| w.get("seed"))
                .and_then(|t| t.as_i64())
            {
                seed = Some(s.to_string());
            } else if let Some(s) = data.get("RandomSeed").and_then(|t| t.as_i64()) {
                seed = Some(s.to_string());
            }
        }
    }

    // Modern 26.1+ stores `seed` inside `data/minecraft/world_gen_settings.dat`
    if seed.is_none() {
        let wgs_path = world_dir
            .join("data")
            .join("minecraft")
            .join("world_gen_settings.dat");
        if let Ok(bytes) = fs::read(wgs_path) {
            if let Ok(root) = parse_maybe_gzipped_nbt(&bytes) {
                let data = root.get("data").or_else(|| root.get("Data")).unwrap_or(&root);
                if let Some(s) = data.get("seed").and_then(|t| t.as_i64()) {
                    seed = Some(s.to_string());
                }
            }
        }
    }

    let dimensions = discover_dimensions(world_dir);
    if dimensions.is_empty() {
        return Err(format!(
            "No Anvil region (.mca) files found in '{}'. Select a Minecraft Java Edition save directory.",
            world_dir.display()
        ));
    }

    Ok(WorldSummary {
        path: world_dir.to_string_lossy().into_owned(),
        folder_name,
        level_name,
        version_name,
        data_version,
        seed,
        spawn_x,
        spawn_y,
        spawn_z,
        last_played,
        game_type,
        icon_data_url: read_icon_data_url(world_dir),
        dimensions,
    })
}

/// Auto-discover local Minecraft Java Edition worlds across macOS, Windows, and Linux launchers
pub fn discover_local_worlds() -> Vec<DiscoveredWorld> {
    let mut candidate_roots: Vec<(PathBuf, &'static str)> = Vec::new();

    if let Some(home) = dirs::home_dir() {
        // macOS vanilla
        candidate_roots.push((
            home.join("Library/Application Support/minecraft/saves"),
            "Minecraft Launcher",
        ));
        // Linux vanilla & Flatpak
        candidate_roots.push((home.join(".minecraft/saves"), "Minecraft Launcher"));
        candidate_roots.push((
            home.join(".var/app/com.mojang.Minecraft/.minecraft/saves"),
            "Flatpak",
        ));
        // Modrinth App (macOS & Linux)
        for mr_root in [
            home.join("Library/Application Support/ModrinthApp/profiles"),
            home.join("Library/Application Support/com.modrinth.theseus/profiles"),
            home.join(".local/share/ModrinthApp/profiles"),
        ] {
            if let Ok(profiles) = fs::read_dir(mr_root) {
                for prof in profiles.flatten() {
                    candidate_roots.push((prof.path().join("saves"), "Modrinth"));
                }
            }
        }
        // PrismLauncher (macOS & Linux)
        for prism_root in [
            home.join("Library/Application Support/PrismLauncher/instances"),
            home.join(".local/share/PrismLauncher/instances"),
        ] {
            if let Ok(instances) = fs::read_dir(prism_root) {
                for inst in instances.flatten() {
                    candidate_roots.push((inst.path().join(".minecraft/saves"), "PrismLauncher"));
                    candidate_roots.push((inst.path().join("minecraft/saves"), "PrismLauncher"));
                }
            }
        }
    }

    if let Some(roaming) = dirs::data_dir() {
        candidate_roots.push((roaming.join(".minecraft/saves"), "Minecraft Launcher"));
        let prism_win = roaming.join("PrismLauncher/instances");
        if let Ok(instances) = fs::read_dir(prism_win) {
            for inst in instances.flatten() {
                candidate_roots.push((inst.path().join(".minecraft/saves"), "PrismLauncher"));
            }
        }
    }

    let mut seen_paths = HashSet::new();
    let mut worlds = Vec::new();

    for (saves_dir, source_label) in candidate_roots {
        let Ok(entries) = fs::read_dir(&saves_dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let world_path = entry.path();
            if !world_path.is_dir() {
                continue;
            }
            let canonical = world_path
                .canonicalize()
                .unwrap_or_else(|_| world_path.clone());
            if !seen_paths.insert(canonical) {
                continue;
            }
            if !world_path.join("level.dat").is_file() {
                continue;
            }
            // Quick check that at least one region dir exists
            if discover_dimensions(&world_path).is_empty() {
                continue;
            }

            let folder_name = entry.file_name().to_string_lossy().into_owned();
            let mut level_name = folder_name.clone();
            let mut version_name = None;
            let mut last_played = None;

            if let Ok(bytes) = fs::read(world_path.join("level.dat")) {
                if let Ok(root) = parse_maybe_gzipped_nbt(&bytes) {
                    let data = root.get("Data").unwrap_or(&root);
                    if let Some(n) = data.get("LevelName").and_then(|t| t.as_str()) {
                        if !n.trim().is_empty() {
                            level_name = n.to_string();
                        }
                    }
                    version_name = data
                        .get("Version")
                        .and_then(|v| v.get("Name"))
                        .and_then(|t| t.as_str())
                        .map(|s| s.to_string());
                    last_played = data.get("LastPlayed").and_then(|t| t.as_i64());
                }
            }

            worlds.push(DiscoveredWorld {
                path: world_path.to_string_lossy().into_owned(),
                folder_name,
                level_name,
                version_name,
                last_played,
                icon_data_url: read_icon_data_url(&world_path),
                source_label: source_label.to_string(),
            });
        }
    }

    worlds.sort_by(|a, b| b.last_played.unwrap_or(0).cmp(&a.last_played.unwrap_or(0)));
    worlds
}

/// Decompress Minecraft LZ4BlockInputStream (compression type 4)
fn decompress_mc_lz4(mut input: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    while input.len() >= 21 {
        if &input[0..4] != b"LZ4Block" {
            return Err("Invalid LZ4Block header".to_string());
        }
        let token = input[8];
        let method = token & 0xF0;
        let comp_len = i32::from_le_bytes([input[9], input[10], input[11], input[12]]) as usize;
        let decomp_len = i32::from_le_bytes([input[13], input[14], input[15], input[16]]) as usize;
        input = &input[21..];
        if comp_len == 0 && decomp_len == 0 {
            break;
        }
        if input.len() < comp_len {
            return Err("Truncated LZ4Block payload".to_string());
        }
        let payload = &input[..comp_len];
        input = &input[comp_len..];
        match method {
            0x10 => out.extend_from_slice(payload),
            0x20 => {
                let block = lz4_flex::block::decompress(payload, decomp_len)
                    .map_err(|e| format!("LZ4 decompress error: {e}"))?;
                out.extend_from_slice(&block);
            }
            _ => return Err(format!("Unsupported LZ4 token method: {method:#x}")),
        }
    }
    Ok(out)
}

pub fn read_raw_chunk_nbt(region_bytes: &[u8], cx: usize, cz: usize) -> Option<NbtTag> {
    if region_bytes.len() < 4096 || cx >= 32 || cz >= 32 {
        return None;
    }
    let header_idx = (cx + cz * 32) * 4;
    let offset_sectors = ((region_bytes[header_idx] as usize) << 16)
        | ((region_bytes[header_idx + 1] as usize) << 8)
        | (region_bytes[header_idx + 2] as usize);
    let sector_count = region_bytes[header_idx + 3] as usize;
    if offset_sectors < 2 || sector_count == 0 {
        return None;
    }

    let byte_offset = offset_sectors * 4096;
    if byte_offset + 5 > region_bytes.len() {
        return None;
    }
    let exact_len = u32::from_be_bytes([
        region_bytes[byte_offset],
        region_bytes[byte_offset + 1],
        region_bytes[byte_offset + 2],
        region_bytes[byte_offset + 3],
    ]) as usize;
    if exact_len < 2 || byte_offset + 4 + exact_len > region_bytes.len() {
        return None;
    }

    let compression = region_bytes[byte_offset + 4];
    let payload = &region_bytes[byte_offset + 5..byte_offset + 4 + exact_len];

    match compression {
        1 => {
            let mut dec = GzDecoder::new(Cursor::new(payload));
            let mut raw = Vec::with_capacity(payload.len() * 3);
            dec.read_to_end(&mut raw).ok()?;
            parse_nbt_slice(&raw).ok()
        }
        2 => {
            let mut dec = ZlibDecoder::new(Cursor::new(payload));
            let mut raw = Vec::with_capacity(payload.len() * 3);
            dec.read_to_end(&mut raw).ok()?;
            parse_nbt_slice(&raw).ok()
        }
        3 => parse_nbt_slice(payload).ok(),
        4 => {
            let raw = decompress_mc_lz4(payload).ok()?;
            parse_nbt_slice(&raw).ok()
        }
        _ => None,
    }
}

/// Unpack 4096 block palette indices from `LongArray`
fn unpack_block_states(
    longs: &[i64],
    palette_len: usize,
    padded_longs: bool,
) -> Option<Box<[u16; 4096]>> {
    if palette_len <= 1 || longs.is_empty() {
        return None;
    }
    let bits = ((palette_len - 1).ilog2() as usize + 1).max(4);
    let mask = (1u64 << bits) - 1;
    let max_idx = (palette_len - 1) as u16;
    let mut out = Box::new([0u16; 4096]);

    if padded_longs {
        let per_long = 64 / bits;
        if per_long == 0 {
            return None;
        }
        let mut block_i = 0usize;
        for &word in longs {
            let uword = word as u64;
            for slot in 0..per_long {
                if block_i >= 4096 {
                    break;
                }
                let val = ((uword >> (slot * bits)) & mask) as u16;
                out[block_i] = val.min(max_idx);
                block_i += 1;
            }
            if block_i >= 4096 {
                break;
            }
        }
    } else {
        // 1.13 - 1.15 spanning bit array
        for (block_i, slot) in out.iter_mut().enumerate() {
            let start_bit = block_i * bits;
            let start_long = start_bit >> 6;
            let bit_offset = start_bit & 63;
            if start_long >= longs.len() {
                break;
            }
            let low = (longs[start_long] as u64) >> bit_offset;
            let raw = if bit_offset + bits <= 64 {
                low & mask
            } else if start_long + 1 < longs.len() {
                let high = (longs[start_long + 1] as u64) << (64 - bit_offset);
                (low | high) & mask
            } else {
                low & mask
            };
            *slot = (raw as u16).min(max_idx);
        }
    }

    Some(out)
}

/// Unpack 64 biome palette indices (4x4x4 cells per section) from 1.18+ `biomes.data`
fn unpack_section_biomes(longs: &[i64], palette_len: usize) -> Option<[u8; 64]> {
    if palette_len <= 1 || longs.is_empty() {
        return None;
    }
    let bits = (palette_len - 1).ilog2() as usize + 1;
    let mask = (1u64 << bits) - 1;
    let per_long = 64 / bits;
    let max_idx = (palette_len - 1) as u8;
    let mut out = [0u8; 64];

    let mut cell = 0usize;
    for &word in longs {
        let uword = word as u64;
        for slot in 0..per_long {
            if cell >= 64 {
                break;
            }
            let val = ((uword >> (slot * bits)) & mask) as u8;
            out[cell] = val.min(max_idx);
            cell += 1;
        }
        if cell >= 64 {
            break;
        }
    }
    Some(out)
}

fn format_palette_entry(entry: &NbtTag) -> String {
    let name = entry
        .get("Name")
        .and_then(|n| n.as_str())
        .unwrap_or("minecraft:air");
    // Preserve snowy grass hint via synthetic suffix? Better: check `Properties.snowy == "true"`!
    if strip_ns(name) == "grass_block" {
        if let Some("true") = entry
            .get("Properties")
            .and_then(|p| p.get("snowy"))
            .and_then(|s| s.as_str())
        {
            return "minecraft:snow_block".to_string();
        }
    }
    name.to_string()
}

pub fn parse_chunk_from_nbt(root: &NbtTag) -> Option<ParsedChunk> {
    let data_version = root.get("DataVersion").and_then(|t| t.as_i32()).unwrap_or(0);

    // Check generation status: skip ungenerated protochunks (`empty`, `structure_starts`, etc.) if no surface blocks exist
    let level = root.get("Level").unwrap_or(root);
    if let Some(status) = level
        .get("Status")
        .or_else(|| root.get("Status"))
        .and_then(|s| s.as_str())
    {
        let st = strip_ns(status);
        if matches!(
            st,
            "empty" | "structure_starts" | "structure_references" | "biomes"
        ) {
            return None;
        }
    }

    let padded_longs = data_version >= 2529 || root.get("sections").is_some();
    let mut sections = Vec::new();

    // Case A: Modern 1.18+ & 26.x (`sections` at root)
    if let Some(sec_list) = root.get("sections").and_then(|s| s.as_list()) {
        for sec in sec_list {
            let Some(sec_y) = sec.get("Y").and_then(|y| y.as_i32()) else {
                continue;
            };
            let Some(bs) = sec.get("block_states") else {
                continue;
            };
            let Some(pal_list) = bs.get("palette").and_then(|p| p.as_list()) else {
                continue;
            };
            if pal_list.is_empty() {
                continue;
            }
            let block_palette: Vec<String> = pal_list.iter().map(format_palette_entry).collect();
            let block_indices = bs
                .get("data")
                .and_then(|d| d.as_long_array())
                .and_then(|longs| unpack_block_states(longs, block_palette.len(), true));

            let (biome_palette, biome_indices) = if let Some(biomes) = sec.get("biomes") {
                let bpal: Vec<String> = biomes
                    .get("palette")
                    .and_then(|p| p.as_list())
                    .map(|list| {
                        list.iter()
                            .filter_map(|t| t.as_str().map(|s| s.to_string()))
                            .collect()
                    })
                    .unwrap_or_default();
                let bind = biomes
                    .get("data")
                    .and_then(|d| d.as_long_array())
                    .and_then(|longs| unpack_section_biomes(longs, bpal.len()));
                (bpal, bind)
            } else {
                (Vec::new(), None)
            };

            let parsed = ParsedSection {
                section_y: sec_y,
                block_palette,
                block_indices,
                biome_palette,
                biome_indices,
            };
            if !parsed.is_all_air() {
                sections.push(parsed);
            }
        }
    } else if let Some(sec_list) = level.get("Sections").and_then(|s| s.as_list()) {
        // Case B & C: 1.13–1.17 (`Palette` + `BlockStates`) OR Pre-1.13 (`Blocks` + `Data`)
        for sec in sec_list {
            let Some(sec_y) = sec.get("Y").and_then(|y| y.as_i32()) else {
                continue;
            };

            if let Some(pal_list) = sec.get("Palette").and_then(|p| p.as_list()) {
                if pal_list.is_empty() {
                    continue;
                }
                let block_palette: Vec<String> =
                    pal_list.iter().map(format_palette_entry).collect();
                let block_indices = sec
                    .get("BlockStates")
                    .and_then(|d| d.as_long_array())
                    .and_then(|longs| {
                        unpack_block_states(longs, block_palette.len(), padded_longs)
                    });
                let parsed = ParsedSection {
                    section_y: sec_y,
                    block_palette,
                    block_indices,
                    biome_palette: Vec::new(),
                    biome_indices: None,
                };
                if !parsed.is_all_air() {
                    sections.push(parsed);
                }
            } else if let Some(blocks) = sec.get("Blocks").and_then(|b| b.as_byte_array()) {
                // Pre-1.13 Legacy Anvil (4096 block IDs + 2048 nibble Data + optional 2048 nibble Add)
                if blocks.len() < 4096 {
                    continue;
                }
                let data_nibbles = sec.get("Data").and_then(|d| d.as_byte_array());
                let add_nibbles = sec.get("Add").and_then(|a| a.as_byte_array());

                let mut palette_map: HashMap<&'static str, u16> = HashMap::new();
                let mut block_palette: Vec<String> = Vec::new();
                let mut indices = Box::new([0u16; 4096]);

                for idx in 0..4096 {
                    let add = add_nibbles
                        .and_then(|arr| arr.get(idx >> 1).copied())
                        .map(|b| if (idx & 1) == 0 { b & 0x0F } else { b >> 4 })
                        .unwrap_or(0) as u16;
                    let id = (blocks[idx] as u16) | (add << 8);
                    let meta = data_nibbles
                        .and_then(|arr| arr.get(idx >> 1).copied())
                        .map(|b| if (idx & 1) == 0 { b & 0x0F } else { b >> 4 })
                        .unwrap_or(0);
                    let name = legacy_block_name(id, meta);
                    let pal_idx = if let Some(&existing) = palette_map.get(name) {
                        existing
                    } else {
                        let next = block_palette.len() as u16;
                        block_palette.push(format!("minecraft:{name}"));
                        palette_map.insert(name, next);
                        next
                    };
                    indices[idx] = pal_idx;
                }

                let block_indices = if block_palette.len() <= 1 {
                    None
                } else {
                    Some(indices)
                };
                let parsed = ParsedSection {
                    section_y: sec_y,
                    block_palette,
                    block_indices,
                    biome_palette: Vec::new(),
                    biome_indices: None,
                };
                if !parsed.is_all_air() {
                    sections.push(parsed);
                }
            }
        }
    }

    if sections.is_empty() {
        return None;
    }

    // Sort sections descending by Y so top-down raycasts touch top sections first
    sections.sort_unstable_by(|a, b| b.section_y.cmp(&a.section_y));

    // Extract legacy 2D column biomes (`Level.Biomes`) when present
    let column_biomes = if let Some(b_bytes) = level.get("Biomes").and_then(|b| b.as_byte_array()) {
        if b_bytes.len() >= 256 {
            let mut arr: Box<[String; 256]> =
                vec![String::new(); 256].into_boxed_slice().try_into().ok()?;
            for i in 0..256 {
                arr[i] = legacy_biome_name(b_bytes[i]).to_string();
            }
            Some(arr)
        } else {
            None
        }
    } else if let Some(b_ints) = level.get("Biomes").and_then(|b| b.as_int_array()) {
        if b_ints.len() >= 256 {
            let mut arr: Box<[String; 256]> =
                vec![String::new(); 256].into_boxed_slice().try_into().ok()?;
            if b_ints.len() >= 1024 {
                // 4x4x4 biome array (1.15 - 1.17): sample near surface (y=64 -> cell_y=16)
                let cell_y = 16usize.min((b_ints.len() / 16).saturating_sub(1));
                for lz in 0..16 {
                    for lx in 0..16 {
                        let cell_idx = cell_y * 16 + (lz >> 2) * 4 + (lx >> 2);
                        let id = b_ints.get(cell_idx).copied().unwrap_or(1).clamp(0, 255) as u8;
                        arr[(lz << 4) | lx] = legacy_biome_name(id).to_string();
                    }
                }
            } else {
                for i in 0..256 {
                    let id = b_ints[i].clamp(0, 255) as u8;
                    arr[i] = legacy_biome_name(id).to_string();
                }
            }
            Some(arr)
        } else {
            None
        }
    } else {
        None
    };

    Some(ParsedChunk {
        sections,
        column_biomes,
    })
}
