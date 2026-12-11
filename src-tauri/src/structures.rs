use crate::anvil::parse_region_filename;
use crate::nbt::{parse_chunk_structures_slice, RawStructureHit};
use flate2::read::{GzDecoder, ZlibDecoder};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedStructure {
    pub id: String,
    pub structure_id: String,
    pub category: String,
    pub label: String,
    pub x: i32,
    pub y: i32,
    pub z: i32,
}

fn title_case_slug(slug: &str) -> String {
    slug.split(['_', '/', '-'])
        .filter(|w| !w.is_empty())
        .map(|w| {
            let mut chars = w.chars();
            match chars.next() {
                Some(c) => c.to_uppercase().collect::<String>() + chars.as_str(),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn classify_hit(hit: RawStructureHit) -> DetectedStructure {
    if hit.is_spawner {
        let mob_raw = hit
            .structure_id
            .strip_prefix("spawner:")
            .unwrap_or("monster");
        let mob_slug = mob_raw.rsplit(':').next().unwrap_or(mob_raw);
        let label = format!("{} Spawner", title_case_slug(mob_slug));
        return DetectedStructure {
            id: format!("spawner:{}:{}:{}:{}", mob_slug, hit.x, hit.y, hit.z),
            structure_id: hit.structure_id,
            category: "spawner".to_string(),
            label,
            x: hit.x,
            y: hit.y,
            z: hit.z,
        };
    }

    let raw_id = hit.structure_id.as_str();
    let (ns, path) = match raw_id.split_once(':') {
        Some((n, p)) => (n, p),
        None => ("minecraft", raw_id),
    };
    let lower = path.to_ascii_lowercase();
    let is_vanilla = ns == "minecraft";

    let (category, label) = if lower == "village" || lower.starts_with("village_") {
        let variant = lower.strip_prefix("village_").unwrap_or("");
        let lbl = if variant.is_empty() {
            "Village".to_string()
        } else {
            format!("{} Village", title_case_slug(variant))
        };
        ("village", lbl)
    } else if lower == "buried_treasure" || lower.contains("buried_treasure") {
        ("treasure", "Buried Treasure".to_string())
    } else if lower == "shipwreck_beached" {
        ("shipwreck", "Shipwreck (Beached)".to_string())
    } else if lower == "shipwreck" || lower.contains("shipwreck") {
        ("shipwreck", title_case_slug(&lower))
    } else if lower == "pillager_outpost" || lower.contains("pillager_outpost") {
        ("outpost", "Pillager Outpost".to_string())
    } else if lower == "ruined_portal" || lower.starts_with("ruined_portal_") {
        let variant = lower.strip_prefix("ruined_portal_").unwrap_or("");
        let lbl = if variant.is_empty() {
            "Ruined Portal".to_string()
        } else {
            format!("Ruined Portal ({})", title_case_slug(variant))
        };
        ("ruined_portal", lbl)
    } else if lower == "desert_pyramid" {
        ("temple", "Desert Pyramid".to_string())
    } else if lower == "jungle_pyramid" {
        ("temple", "Jungle Temple".to_string())
    } else if lower == "swamp_hut" {
        ("temple", "Witch Hut".to_string())
    } else if lower == "igloo" {
        ("temple", "Igloo".to_string())
    } else if lower == "trail_ruins" {
        ("temple", "Trail Ruins".to_string())
    } else if lower == "temple" {
        ("temple", "Temple / Hut".to_string())
    } else if lower == "monument" {
        ("ocean", "Ocean Monument".to_string())
    } else if lower.starts_with("ocean_ruin") {
        let lbl = if lower.contains("warm") {
            "Warm Ocean Ruins"
        } else if lower.contains("cold") {
            "Cold Ocean Ruins"
        } else {
            "Ocean Ruins"
        };
        ("ocean", lbl.to_string())
    } else if lower == "mansion" {
        ("mansion", "Woodland Mansion".to_string())
    } else if lower == "ancient_city" {
        ("ancient_city", "Ancient City".to_string())
    } else if lower == "trial_chambers" {
        ("trial_chambers", "Trial Chambers".to_string())
    } else if lower == "stronghold" {
        ("stronghold", "Stronghold".to_string())
    } else if lower == "mineshaft" {
        ("mineshaft", "Mineshaft".to_string())
    } else if lower == "mineshaft_mesa" {
        ("mineshaft", "Badlands Mineshaft".to_string())
    } else if lower == "fortress" {
        ("nether", "Nether Fortress".to_string())
    } else if lower == "bastion_remnant" {
        ("nether", "Bastion Remnant".to_string())
    } else if lower == "nether_fossil" {
        ("nether", "Nether Fossil".to_string())
    } else if lower == "end_city" || lower == "endcity" {
        ("end_city", "End City".to_string())
    } else if !is_vanilla {
        // CurseForge / Modded / Datapack structure!
        let pretty = title_case_slug(&lower);
        let mod_label = title_case_slug(ns);
        ("modded", format!("{pretty} ({mod_label})"))
    } else {
        ("modded", title_case_slug(&lower))
    };

    DetectedStructure {
        id: format!("{}:{}:{}:{}", raw_id, hit.x, hit.y, hit.z),
        structure_id: hit.structure_id,
        category: category.to_string(),
        label,
        x: hit.x,
        y: hit.y,
        z: hit.z,
    }
}

fn decompress_chunk_bytes(region_bytes: &[u8], cx: usize, cz: usize) -> Option<Vec<u8>> {
    let header_idx = (cx + cz * 32) * 4;
    if header_idx + 4 > region_bytes.len() {
        return None;
    }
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
    if exact_len <= 1 || byte_offset + 4 + exact_len > region_bytes.len() {
        return None;
    }

    let compression = region_bytes[byte_offset + 4];
    let payload = &region_bytes[byte_offset + 5..byte_offset + 4 + exact_len];

    match compression {
        1 => {
            let mut dec = GzDecoder::new(Cursor::new(payload));
            let mut raw = Vec::with_capacity(payload.len() * 3);
            dec.read_to_end(&mut raw).ok()?;
            Some(raw)
        }
        2 => {
            let mut dec = ZlibDecoder::new(Cursor::new(payload));
            let mut raw = Vec::with_capacity(payload.len() * 3);
            dec.read_to_end(&mut raw).ok()?;
            Some(raw)
        }
        3 => Some(payload.to_vec()),
        _ => None,
    }
}

fn scan_single_region_structures(mca_path: &Path, rx: i32, rz: i32) -> Vec<DetectedStructure> {
    let Ok(region_bytes) = fs::read(mca_path) else {
        return Vec::new();
    };
    if region_bytes.len() < 4096 {
        return Vec::new();
    }

    let mut region_hits = Vec::new();
    for chunk_idx in 0..1024usize {
        let cx = chunk_idx & 31;
        let cz = chunk_idx >> 5;
        let Some(raw) = decompress_chunk_bytes(&region_bytes, cx, cz) else {
            continue;
        };
        let default_wx = (rx * 32 + cx as i32) * 16 + 8;
        let default_wz = (rz * 32 + cz as i32) * 16 + 8;
        if let Ok(hits) = parse_chunk_structures_slice(&raw, default_wx, default_wz) {
            for hit in hits {
                region_hits.push(classify_hit(hit));
            }
        }
    }
    region_hits
}

/// Scans all `.mca` region files in `region_dir` in parallel for generated structures & mob spawners!
pub fn scan_dimension_structures(region_dir: &Path) -> Result<Vec<DetectedStructure>, String> {
    let entries = fs::read_dir(region_dir)
        .map_err(|e| format!("Failed reading region folder {}: {e}", region_dir.display()))?;

    let mut mca_files: Vec<(PathBuf, i32, i32)> = Vec::new();
    for entry in entries.flatten() {
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() || meta.len() < 4096 {
            continue;
        }
        let fname = entry.file_name();
        let Some(fname_str) = fname.to_str() else {
            continue;
        };
        if let Some((rx, rz)) = parse_region_filename(fname_str) {
            mca_files.push((entry.path(), rx, rz));
        }
    }

    let mut all_structures: Vec<DetectedStructure> = mca_files
        .into_par_iter()
        .flat_map(|(path, rx, rz)| scan_single_region_structures(&path, rx, rz))
        .collect();

    all_structures.sort_by(|a, b| {
        a.category
            .cmp(&b.category)
            .then_with(|| a.x.cmp(&b.x))
            .then_with(|| a.z.cmp(&b.z))
    });

    Ok(all_structures)
}
