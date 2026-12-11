use crate::anvil::{
    parse_chunk_from_nbt, parse_region_from_file, read_raw_chunk_nbt, ParsedChunk, ParsedRegion,
    ResolvedBiome,
};
use crate::palette::BlockKind;
use base64::Engine;
use png::{BitDepth, ColorType, Compression, Encoder};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderSettings {
    pub max_y: i32,
    pub cave_mode: bool,
    pub hillshade: bool,
    pub water_depth: bool,
    pub biome_shading: bool,
}

impl Default for RenderSettings {
    fn default() -> Self {
        Self {
            max_y: 320,
            cave_mode: false,
            hillshade: true,
            water_depth: true,
            biome_shading: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderedRegionTile {
    pub region_x: i32,
    pub region_z: i32,
    pub image_data_url: String,
    pub non_empty_chunks: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockInspectInfo {
    pub x: i32,
    pub y: Option<i32>,
    pub z: i32,
    pub chunk_x: i32,
    pub chunk_z: i32,
    pub region_x: i32,
    pub region_z: i32,
    pub block: Option<String>,
    pub biome: Option<String>,
    pub water_depth: u16,
}

/// Compact 512x512 surface cache for instant (<0.05ms) cursor hover readouts
pub struct CachedRegionSurface {
    pub heights: Vec<i16>,
    pub water_depths: Vec<u8>,
    pub block_palette: Vec<String>,
    pub block_indices: Vec<u16>,
    pub biome_palette: Vec<String>,
    pub biome_indices: Vec<u16>,
}

impl CachedRegionSurface {
    pub fn inspect(&self, local_x: usize, local_z: usize) -> Option<(i32, String, String, u16)> {
        if local_x >= 512 || local_z >= 512 {
            return None;
        }
        let idx = local_z * 512 + local_x;
        let y = self.heights[idx];
        if y == i16::MIN {
            return None;
        }
        let block = self
            .block_palette
            .get(self.block_indices[idx] as usize)
            .cloned()
            .unwrap_or_else(|| "minecraft:air".to_string());
        let biome = self
            .biome_palette
            .get(self.biome_indices[idx] as usize)
            .cloned()
            .unwrap_or_else(|| "minecraft:plains".to_string());
        let wd = self.water_depths[idx] as u16;
        Some((y as i32, block, biome, wd))
    }
}

/// Zero-heap-allocation column sample borrowing `&str` directly from `&ParsedRegion`!
#[derive(Clone, Copy)]
struct ColumnSample<'a> {
    valid: bool,
    surface_y: i16,
    floor_y: i16,
    water_depth: u8,
    rgb: [u8; 3],
    block_name: &'a str,
    biome_name: &'a str,
}

impl<'a> Default for ColumnSample<'a> {
    fn default() -> Self {
        Self {
            valid: false,
            surface_y: i16::MIN,
            floor_y: i16::MIN,
            water_depth: 0,
            rgb: [0, 0, 0],
            block_name: "",
            biome_name: "",
        }
    }
}

#[inline]
fn sample_chunk_column<'a>(
    chunk: &'a ParsedChunk,
    lx: usize,
    lz: usize,
    settings: RenderSettings,
) -> ColumnSample<'a> {
    let mut need_open_air_first = settings.cave_mode;
    let mut checked_ceiling_start = false;

    let mut in_water = false;
    let mut water_surface_y: i32 = 0;
    let mut water_depth: u16 = 0;
    let mut water_biome: Option<&'a ResolvedBiome> = None;
    let mut snow_above = false;

    for sec in &chunk.sections {
        let sec_min_y = sec.section_y * 16;
        if sec_min_y > settings.max_y {
            continue;
        }
        let sec_max_y = sec_min_y + 15;
        let top_ly = if sec_max_y > settings.max_y {
            (settings.max_y - sec_min_y) as usize
        } else {
            15
        };

        for ly in (0..=top_ly).rev() {
            let world_y = sec_min_y + ly as i32;
            let b_entry = sec.get_block_entry(lx, ly, lz);

            if !checked_ceiling_start {
                checked_ceiling_start = true;
                if need_open_air_first && b_entry.is_skipped {
                    need_open_air_first = false;
                }
            }

            if need_open_air_first {
                if b_entry.is_skipped {
                    need_open_air_first = false;
                }
                continue;
            }

            if b_entry.is_snow_layer {
                snow_above = true;
                continue;
            }

            if b_entry.is_skipped {
                continue;
            }

            let vis = if snow_above {
                b_entry.vis_snowy
            } else {
                b_entry.vis
            };

            if vis.kind == BlockKind::Water {
                if !in_water {
                    in_water = true;
                    water_surface_y = world_y;
                    water_biome = Some(
                        sec.get_biome_entry(lx, ly, lz)
                            .unwrap_or_else(|| chunk.biome_entry_at(lx, world_y, lz)),
                    );
                }
                water_depth = water_depth.saturating_add(1);
                if !settings.water_depth && water_depth >= 1 {
                    let wb = water_biome.unwrap_or(&chunk.default_biome);
                    let base_rgb = if settings.biome_shading {
                        wb.water_rgb
                    } else {
                        vis.rgb
                    };
                    return ColumnSample {
                        valid: true,
                        surface_y: water_surface_y as i16,
                        floor_y: water_surface_y as i16,
                        water_depth: 1,
                        rgb: base_rgb,
                        block_name: "minecraft:water",
                        biome_name: &wb.name,
                    };
                }
                continue;
            }

            let biome_entry = sec
                .get_biome_entry(lx, ly, lz)
                .unwrap_or_else(|| chunk.biome_entry_at(lx, world_y, lz));

            let mut base_rgb = match vis.kind {
                BlockKind::GrassTint => {
                    if settings.biome_shading {
                        biome_entry.grass_rgb
                    } else {
                        [124, 189, 89]
                    }
                }
                BlockKind::FoliageTint => {
                    if settings.biome_shading {
                        biome_entry.foliage_rgb
                    } else {
                        [89, 168, 56]
                    }
                }
                _ => vis.rgb,
            };

            if in_water {
                let wb = water_biome.unwrap_or(biome_entry);
                let w_rgb = if settings.biome_shading {
                    wb.water_rgb
                } else {
                    [63, 118, 228]
                };
                let depth_clamped = water_depth.min(36) as f32;
                let water_alpha = (0.48 + (depth_clamped / 36.0) * 0.44).clamp(0.48, 0.92);
                let deep_shade = (1.0 - (depth_clamped / 36.0) * 0.38).clamp(0.58, 1.0);
                for c in 0..3 {
                    let blended =
                        base_rgb[c] as f32 * (1.0 - water_alpha) + w_rgb[c] as f32 * water_alpha;
                    base_rgb[c] = (blended * deep_shade).clamp(0.0, 255.0) as u8;
                }
                return ColumnSample {
                    valid: true,
                    surface_y: water_surface_y as i16,
                    floor_y: world_y as i16,
                    water_depth: water_depth.min(255) as u8,
                    rgb: base_rgb,
                    block_name: "minecraft:water",
                    biome_name: &wb.name,
                };
            }

            return ColumnSample {
                valid: true,
                surface_y: world_y as i16,
                floor_y: world_y as i16,
                water_depth: 0,
                rgb: base_rgb,
                block_name: &b_entry.name,
                biome_name: &biome_entry.name,
            };
        }
    }

    if in_water {
        let wb = water_biome.unwrap_or(&chunk.default_biome);
        let w_rgb = if settings.biome_shading {
            wb.water_rgb
        } else {
            [63, 118, 228]
        };
        return ColumnSample {
            valid: true,
            surface_y: water_surface_y as i16,
            floor_y: (water_surface_y - water_depth as i32) as i16,
            water_depth: water_depth.min(255) as u8,
            rgb: w_rgb,
            block_name: "minecraft:water",
            biome_name: &wb.name,
        };
    }

    ColumnSample::default()
}

/// Ultra-fast (~1.5–3ms) render from an already-parsed `ParsedRegion` into raw 512x512 RGBA bytes + surface cache!
pub fn render_parsed_region_rgba(
    parsed_region: &ParsedRegion,
    settings: RenderSettings,
) -> (Vec<u8>, usize, CachedRegionSurface) {
    let chunk_results: Vec<Option<[ColumnSample<'_>; 256]>> = parsed_region
        .chunks
        .par_iter()
        .map(|maybe_chunk| {
            let chunk = maybe_chunk.as_ref()?;
            let mut cols = [ColumnSample::default(); 256];
            let mut any_valid = false;
            for lz in 0..16 {
                for lx in 0..16 {
                    let s = sample_chunk_column(chunk, lx, lz, settings);
                    if s.valid {
                        any_valid = true;
                    }
                    cols[(lz << 4) | lx] = s;
                }
            }
            if any_valid {
                Some(cols)
            } else {
                None
            }
        })
        .collect();

    let mut non_empty_chunks = 0usize;
    let mut heights = vec![i16::MIN; 512 * 512];
    let mut floor_heights = vec![i16::MIN; 512 * 512];
    let mut water_depths = vec![0u8; 512 * 512];
    let mut base_rgba = vec![0u8; 512 * 512 * 4];

    // Key by `&str` slice during build so we allocate zero Strings for repeated blocks/biomes!
    let mut block_map: HashMap<&str, u16> = HashMap::with_capacity(64);
    let mut block_palette: Vec<String> = vec!["minecraft:air".to_string()];
    block_map.insert("minecraft:air", 0);
    let mut block_indices = vec![0u16; 512 * 512];

    let mut biome_map: HashMap<&str, u16> = HashMap::with_capacity(32);
    let mut biome_palette: Vec<String> = vec!["minecraft:plains".to_string()];
    biome_map.insert("minecraft:plains", 0);
    let mut biome_indices = vec![0u16; 512 * 512];

    for (chunk_idx, maybe_cols) in chunk_results.iter().enumerate() {
        let Some(cols) = maybe_cols else {
            continue;
        };
        non_empty_chunks += 1;
        let cx = chunk_idx & 31;
        let cz = chunk_idx >> 5;

        for lz in 0..16 {
            let py = cz * 16 + lz;
            for lx in 0..16 {
                let sample = &cols[(lz << 4) | lx];
                if !sample.valid {
                    continue;
                }
                let px = cx * 16 + lx;
                let idx = py * 512 + px;
                heights[idx] = sample.surface_y;
                floor_heights[idx] = sample.floor_y;
                water_depths[idx] = sample.water_depth;

                let p4 = idx * 4;
                base_rgba[p4] = sample.rgb[0];
                base_rgba[p4 + 1] = sample.rgb[1];
                base_rgba[p4 + 2] = sample.rgb[2];
                base_rgba[p4 + 3] = 255;

                let b_id = if let Some(&id) = block_map.get(sample.block_name) {
                    id
                } else {
                    let id = block_palette.len() as u16;
                    block_palette.push(sample.block_name.to_string());
                    block_map.insert(sample.block_name, id);
                    id
                };
                block_indices[idx] = b_id;

                let bio_id = if let Some(&id) = biome_map.get(sample.biome_name) {
                    id
                } else {
                    let id = biome_palette.len() as u16;
                    biome_palette.push(sample.biome_name.to_string());
                    biome_map.insert(sample.biome_name, id);
                    id
                };
                biome_indices[idx] = bio_id;
            }
        }
    }

    if settings.hillshade && non_empty_chunks > 0 {
        // Parallel hillshading by row!
        base_rgba
            .par_chunks_exact_mut(512 * 4)
            .enumerate()
            .for_each(|(py, row_rgba)| {
                for px in 0..512usize {
                    let idx = py * 512 + px;
                    let h = floor_heights[idx];
                    if h == i16::MIN {
                        continue;
                    }
                    let is_water = water_depths[idx] > 0;
                    let h_west = if px > 0 && floor_heights[idx - 1] != i16::MIN {
                        floor_heights[idx - 1]
                    } else {
                        h
                    };
                    let h_north = if py > 0 && floor_heights[idx - 512] != i16::MIN {
                        floor_heights[idx - 512]
                    } else {
                        h
                    };
                    let h_east = if px + 1 < 512 && floor_heights[idx + 1] != i16::MIN {
                        floor_heights[idx + 1]
                    } else {
                        h
                    };
                    let h_south = if py + 1 < 512 && floor_heights[idx + 512] != i16::MIN {
                        floor_heights[idx + 512]
                    } else {
                        h
                    };

                    let slope_nw = ((h - h_west) as f32) + ((h - h_north) as f32);
                    let ao_drop = ((h_east - h).max(0) + (h_south - h).max(0)) as f32;

                    let strength = if is_water { 0.025 } else { 0.068 };
                    let shade_delta = (slope_nw * strength).clamp(-0.30, 0.26)
                        - (ao_drop * if is_water { 0.008 } else { 0.022 }).clamp(0.0, 0.14);

                    let elev_factor = ((heights[idx] as f32 - 64.0) / 380.0).clamp(-0.07, 0.07);
                    let mult = (1.0 + shade_delta + elev_factor).clamp(0.55, 1.32);

                    let p4 = px * 4;
                    row_rgba[p4] = (row_rgba[p4] as f32 * mult).clamp(0.0, 255.0) as u8;
                    row_rgba[p4 + 1] = (row_rgba[p4 + 1] as f32 * mult).clamp(0.0, 255.0) as u8;
                    row_rgba[p4 + 2] = (row_rgba[p4 + 2] as f32 * mult).clamp(0.0, 255.0) as u8;
                }
            });
    }

    let surface = CachedRegionSurface {
        heights,
        water_depths,
        block_palette,
        block_indices,
        biome_palette,
        biome_indices,
    };

    (base_rgba, non_empty_chunks, surface)
}

pub fn encode_rgba_to_png_data_url(rgba: &[u8]) -> Result<String, String> {
    let mut png_bytes = Vec::with_capacity(64 * 1024);
    {
        let mut encoder = Encoder::new(&mut png_bytes, 512, 512);
        encoder.set_color(ColorType::Rgba);
        encoder.set_depth(BitDepth::Eight);
        encoder.set_compression(Compression::Fast);
        let mut writer = encoder
            .write_header()
            .map_err(|e| format!("PNG header error: {e}"))?;
        writer
            .write_image_data(rgba)
            .map_err(|e| format!("PNG encode error: {e}"))?;
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
    Ok(format!("data:image/png;base64,{b64}"))
}

pub fn render_region_file(
    mca_path: &Path,
    region_x: i32,
    region_z: i32,
    settings: RenderSettings,
) -> Result<(RenderedRegionTile, CachedRegionSurface), String> {
    let parsed = parse_region_from_file(mca_path)?;
    let (rgba, non_empty_chunks, surface) = render_parsed_region_rgba(&parsed, settings);
    let image_data_url = encode_rgba_to_png_data_url(&rgba)?;
    Ok((
        RenderedRegionTile {
            region_x,
            region_z,
            image_data_url,
            non_empty_chunks,
        },
        surface,
    ))
}

/// Instant single-column inspection directly from a cached `ParsedRegion` if available!
pub fn inspect_from_parsed_region(
    parsed_region: &ParsedRegion,
    world_x: i32,
    world_z: i32,
    settings: RenderSettings,
) -> Option<(i32, String, String, u16)> {
    let chunk_x = world_x.div_euclid(16);
    let chunk_z = world_z.div_euclid(16);
    let cx = chunk_x.rem_euclid(32) as usize;
    let cz = chunk_z.rem_euclid(32) as usize;
    let lx = world_x.rem_euclid(16) as usize;
    let lz = world_z.rem_euclid(16) as usize;

    let chunk = parsed_region.chunks.get(cx + cz * 32)?.as_ref()?;
    let sample = sample_chunk_column(chunk, lx, lz, settings);
    if !sample.valid {
        return None;
    }
    Some((
        sample.surface_y as i32,
        sample.block_name.to_string(),
        sample.biome_name.to_string(),
        sample.water_depth as u16,
    ))
}

pub fn inspect_single_column(
    mca_path: &Path,
    world_x: i32,
    world_z: i32,
    settings: RenderSettings,
) -> Option<(i32, String, String, u16)> {
    let region_bytes = fs::read(mca_path).ok()?;
    let chunk_x = world_x.div_euclid(16);
    let chunk_z = world_z.div_euclid(16);
    let cx = chunk_x.rem_euclid(32) as usize;
    let cz = chunk_z.rem_euclid(32) as usize;
    let lx = world_x.rem_euclid(16) as usize;
    let lz = world_z.rem_euclid(16) as usize;

    let nbt = read_raw_chunk_nbt(&region_bytes, cx, cz)?;
    let parsed = parse_chunk_from_nbt(&nbt)?;
    let sample = sample_chunk_column(&parsed, lx, lz, settings);
    if !sample.valid {
        return None;
    }
    Some((
        sample.surface_y as i32,
        sample.block_name.to_string(),
        sample.biome_name.to_string(),
        sample.water_depth as u16,
    ))
}
