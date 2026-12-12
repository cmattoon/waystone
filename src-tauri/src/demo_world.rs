use crate::annotations::{save_world_atlas, Coord2D, Landmark, MapShape, WorldAtlasData};
use crate::nbt::{encode_gzipped_nbt, encode_zlib_nbt, NbtTag};
use std::collections::HashMap;
use std::fs;
use std::path::Path;

fn pack_padded_block_states(indices: &[u16], palette_len: usize) -> Vec<i64> {
    if palette_len <= 1 {
        return Vec::new();
    }
    let bits = ((palette_len - 1).ilog2() as usize + 1).max(4);
    let per_long = 64 / bits;
    let num_longs = 4096usize.div_ceil(per_long);
    let mut longs = vec![0u64; num_longs];

    for (i, &val) in indices.iter().enumerate() {
        let l_idx = i / per_long;
        let bit_off = (i % per_long) * bits;
        longs[l_idx] |= (val as u64) << bit_off;
    }
    longs.into_iter().map(|u| u as i64).collect()
}

fn build_section_nbt(sec_y: i32, blocks: &[&str], biome: &str) -> NbtTag {
    let mut pal_map: HashMap<&str, u16> = HashMap::new();
    let mut pal_tags: Vec<NbtTag> = Vec::new();
    let mut indices = vec![0u16; 4096];

    for (i, &b) in blocks.iter().enumerate() {
        let id = if let Some(&existing) = pal_map.get(b) {
            existing
        } else {
            let next = pal_tags.len() as u16;
            let mut entry = HashMap::new();
            entry.insert("Name".to_string(), NbtTag::String(b.to_string()));
            pal_tags.push(NbtTag::Compound(entry));
            pal_map.insert(b, next);
            next
        };
        indices[i] = id;
    }

    let mut bs = HashMap::new();
    bs.insert("palette".to_string(), NbtTag::List(pal_tags.clone()));
    if pal_tags.len() > 1 {
        let packed = pack_padded_block_states(&indices, pal_tags.len());
        bs.insert("data".to_string(), NbtTag::LongArray(packed));
    }

    let mut biomes_map = HashMap::new();
    biomes_map.insert(
        "palette".to_string(),
        NbtTag::List(vec![NbtTag::String(biome.to_string())]),
    );

    let mut sec = HashMap::new();
    sec.insert("Y".to_string(), NbtTag::Byte(sec_y as i8));
    sec.insert("block_states".to_string(), NbtTag::Compound(bs));
    sec.insert("biomes".to_string(), NbtTag::Compound(biomes_map));
    NbtTag::Compound(sec)
}

fn write_mca_file(path: &Path, chunks: Vec<(usize, usize, NbtTag)>) -> Result<(), String> {
    let mut header_locs = vec![0u8; 4096];
    let header_times = vec![0u8; 4096];
    let mut body: Vec<u8> = Vec::new();
    let mut current_sector = 2usize;

    for (cx, cz, chunk_nbt) in chunks {
        let compressed = encode_zlib_nbt("", &chunk_nbt)?;
        let exact_len = compressed.len() + 1;
        let total_bytes = exact_len + 4;
        let sectors = total_bytes.div_ceil(4096);

        let idx = (cx + cz * 32) * 4;
        header_locs[idx] = ((current_sector >> 16) & 0xFF) as u8;
        header_locs[idx + 1] = ((current_sector >> 8) & 0xFF) as u8;
        header_locs[idx + 2] = (current_sector & 0xFF) as u8;
        header_locs[idx + 3] = (sectors.min(255)) as u8;

        body.extend_from_slice(&(exact_len as u32).to_be_bytes());
        body.push(2u8);
        body.extend_from_slice(&compressed);
        let pad = sectors * 4096 - total_bytes;
        body.resize(body.len() + pad, 0u8);
        current_sector += sectors;
    }

    let mut full = Vec::with_capacity(8192 + body.len());
    full.extend_from_slice(&header_locs);
    full.extend_from_slice(&header_times);
    full.extend_from_slice(&body);
    fs::write(path, full).map_err(|e| format!("Failed writing {}: {e}", path.display()))
}

fn build_demo_structures_compound(entries: &[(&str, i32, i32, i32)]) -> NbtTag {
    let mut starts = HashMap::new();
    for &(id, x, y, z) in entries {
        let mut child = HashMap::new();
        child.insert(
            "BB".to_string(),
            NbtTag::IntArray(vec![x - 2, y, z - 2, x + 2, y + 4, z + 2]),
        );
        let mut start = HashMap::new();
        start.insert("id".to_string(), NbtTag::String(id.to_string()));
        start.insert("ChunkX".to_string(), NbtTag::Int(x.div_euclid(16)));
        start.insert("ChunkZ".to_string(), NbtTag::Int(z.div_euclid(16)));
        start.insert("Children".to_string(), NbtTag::List(vec![NbtTag::Compound(child)]));
        starts.insert(id.to_string(), NbtTag::Compound(start));
    }
    let mut structures = HashMap::new();
    structures.insert("starts".to_string(), NbtTag::Compound(starts));
    NbtTag::Compound(structures)
}

fn terrain_height(wx: i32, wz: i32) -> i32 {
    let fx = wx as f64 * 0.022;
    let fz = wz as f64 * 0.022;
    let ridge = ((fx * 1.1).sin() * (fz * 0.9).cos()) * 18.0;
    let detail = ((fx * 2.7 + 1.2).cos() * (fz * 2.4 - 0.6).sin()) * 7.5;
    let peak_dist = (((wx - 110) as f64).hypot((wz + 95) as f64)) / 72.0;
    let mountain = if peak_dist < 1.3 {
        (1.3 - peak_dist).powi(2) * 34.0
    } else {
        0.0
    };
    let basin_dist = (((wx + 95) as f64).hypot((wz - 80) as f64)) / 85.0;
    let lake = if basin_dist < 1.2 {
        -(1.2 - basin_dist).powi(2) * 20.0
    } else {
        0.0
    };
    (66.0 + ridge + detail + mountain + lake).round() as i32
}

/// Generate a rich multi-dimension Java 1.21 Anvil demo world with landmarks, routes, regions & portal links!
pub fn generate_demo_world(target_dir: &Path) -> Result<String, String> {
    let ow_region_dir = target_dir.join("region");
    let nether_region_dir = target_dir.join("DIM-1").join("region");
    let end_region_dir = target_dir.join("DIM1").join("region");
    fs::create_dir_all(&ow_region_dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(&nether_region_dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(&end_region_dir).map_err(|e| e.to_string())?;

    let mut version_tag = HashMap::new();
    version_tag.insert(
        "Name".to_string(),
        NbtTag::String("1.21.4 (Waystone Demo)".to_string()),
    );
    version_tag.insert("Id".to_string(), NbtTag::Int(4189));

    let mut wgs_tag = HashMap::new();
    wgs_tag.insert("seed".to_string(), NbtTag::Long(867530942026));

    let mut player_tag = HashMap::new();
    player_tag.insert(
        "Pos".to_string(),
        NbtTag::List(vec![
            NbtTag::Double(52.5),
            NbtTag::Double(78.0),
            NbtTag::Double(-18.5),
        ]),
    );
    player_tag.insert(
        "Rotation".to_string(),
        NbtTag::List(vec![NbtTag::Float(-145.0), NbtTag::Float(0.0)]),
    );
    player_tag.insert(
        "Dimension".to_string(),
        NbtTag::String("minecraft:overworld".to_string()),
    );

    let mut data_tag = HashMap::new();
    data_tag.insert(
        "LevelName".to_string(),
        NbtTag::String("Waystone Citadel (Demo)".to_string()),
    );
    data_tag.insert("DataVersion".to_string(), NbtTag::Int(4189));
    data_tag.insert("Version".to_string(), NbtTag::Compound(version_tag));
    data_tag.insert("WorldGenSettings".to_string(), NbtTag::Compound(wgs_tag));
    data_tag.insert("Player".to_string(), NbtTag::Compound(player_tag));
    data_tag.insert("SpawnX".to_string(), NbtTag::Int(16));
    data_tag.insert("SpawnY".to_string(), NbtTag::Int(72));
    data_tag.insert("SpawnZ".to_string(), NbtTag::Int(16));
    data_tag.insert("GameType".to_string(), NbtTag::Int(0));
    data_tag.insert("LastPlayed".to_string(), NbtTag::Long(1797020000000));

    let mut root_level = HashMap::new();
    root_level.insert("Data".to_string(), NbtTag::Compound(data_tag));
    let level_bytes = encode_gzipped_nbt("", &NbtTag::Compound(root_level))?;
    fs::write(target_dir.join("level.dat"), level_bytes).map_err(|e| e.to_string())?;

    let sea_level = 62;
    for &(rx, rz) in &[(-1i32, -1i32), (0, -1), (-1, 0), (0, 0)] {
        let start_cx = if rx < 0 { 16 } else { 0 };
        let end_cx = if rx < 0 { 32 } else { 16 };
        let start_cz = if rz < 0 { 16 } else { 0 };
        let end_cz = if rz < 0 { 32 } else { 16 };

        let mut chunks = Vec::new();
        for cz in start_cz..end_cz {
            for cx in start_cx..end_cx {
                let base_wx = rx * 512 + (cx as i32) * 16;
                let base_wz = rz * 512 + (cz as i32) * 16;

                let biome = if base_wx > 64 && base_wz < -32 {
                    "minecraft:jagged_peaks"
                } else if base_wx < -80 && base_wz < -40 {
                    "minecraft:desert"
                } else if base_wx > 70 && base_wz > 60 {
                    "minecraft:cherry_grove"
                } else if base_wx < -50 && base_wz > 30 {
                    "minecraft:warm_ocean"
                } else {
                    "minecraft:plains"
                };

                let mut sec_tags = Vec::new();
                for sec_y in 1..=7 {
                    let mut blocks = vec!["minecraft:air"; 4096];
                    let mut has_any = false;
                    let y0 = sec_y * 16;

                    for lz in 0..16usize {
                        let wz = base_wz + lz as i32;
                        for lx in 0..16usize {
                            let wx = base_wx + lx as i32;
                            let h = terrain_height(wx, wz);
                            let cave_dist = ((wx - 24) as f64).hypot((wz - 24) as f64);

                            for ly in 0..16usize {
                                let wy = y0 + ly as i32;
                                let idx = (ly << 8) | (lz << 4) | lx;

                                if wy == 16 {
                                    blocks[idx] = "minecraft:deepslate";
                                    has_any = true;
                                    continue;
                                }

                                if cave_dist < 42.0 && (26..=40).contains(&wy) {
                                    if wy == 26 {
                                        blocks[idx] = if ((wx + wz) & 7) == 0 {
                                            "minecraft:diamond_ore"
                                        } else if cave_dist < 14.0 {
                                            "minecraft:amethyst_block"
                                        } else {
                                            "minecraft:moss_block"
                                        };
                                        has_any = true;
                                    } else if wy == 27 && cave_dist > 28.0 && cave_dist < 36.0 {
                                        blocks[idx] = "minecraft:lava";
                                        has_any = true;
                                    }
                                    continue;
                                }

                                if wy <= h {
                                    has_any = true;
                                    blocks[idx] = if wy == h {
                                        if (4..=28).contains(&wx) && (4..=28).contains(&wz) {
                                            if wx == 4 || wx == 28 || wz == 4 || wz == 28 {
                                                "minecraft:stone_bricks"
                                            } else if (14..=18).contains(&wx)
                                                && (14..=18).contains(&wz)
                                            {
                                                "minecraft:gold_block"
                                            } else {
                                                "minecraft:oak_planks"
                                            }
                                        } else if wy > 94 {
                                            "minecraft:snow_block"
                                        } else if wy > 84 {
                                            "minecraft:stone"
                                        } else if wy <= sea_level + 2 {
                                            "minecraft:sand"
                                        } else if biome == "minecraft:desert" {
                                            "minecraft:sand"
                                        } else if biome == "minecraft:cherry_grove"
                                            && ((wx * 13 + wz * 7).rem_euclid(19) < 4)
                                        {
                                            "minecraft:cherry_leaves"
                                        } else {
                                            "minecraft:grass_block"
                                        }
                                    } else if wy > h - 3 {
                                        if biome == "minecraft:desert" {
                                            "minecraft:sandstone"
                                        } else {
                                            "minecraft:dirt"
                                        }
                                    } else if wy < 32 {
                                        "minecraft:deepslate"
                                    } else {
                                        "minecraft:stone"
                                    };
                                } else if wy <= sea_level {
                                    has_any = true;
                                    blocks[idx] = "minecraft:water";
                                }
                            }
                        }
                    }

                    if has_any {
                        sec_tags.push(build_section_nbt(sec_y, &blocks, biome));
                    }
                }

                let gcx = rx * 32 + cx as i32;
                let gcz = rz * 32 + cz as i32;
                let mut chunk = HashMap::new();
                chunk.insert("DataVersion".to_string(), NbtTag::Int(4189));
                chunk.insert(
                    "Status".to_string(),
                    NbtTag::String("minecraft:full".to_string()),
                );
                chunk.insert("xPos".to_string(), NbtTag::Int(gcx));
                chunk.insert("yPos".to_string(), NbtTag::Int(1));
                chunk.insert("zPos".to_string(), NbtTag::Int(gcz));
                chunk.insert("sections".to_string(), NbtTag::List(sec_tags));

                let demo_struct = match (gcx, gcz) {
                    (1, 1) => Some(("minecraft:village_plains", 18, 72, 18)),
                    (-6, 5) => Some(("minecraft:shipwreck", -92, 58, 84)),
                    (-4, 2) => Some(("minecraft:buried_treasure", -58, 63, 36)),
                    (6, -5) => Some(("minecraft:pillager_outpost", 102, 98, -76)),
                    (-8, -5) => Some(("minecraft:desert_pyramid", -122, 68, -74)),
                    (3, 5) => Some(("minecraft:ruined_portal", 54, 70, 86)),
                    (2, 2) => Some(("minecraft:ancient_city", 34, 26, 34)),
                    _ => None,
                };
                if let Some((sid, sx, sy, sz)) = demo_struct {
                    chunk.insert(
                        "structures".to_string(),
                        build_demo_structures_compound(&[(sid, sx, sy, sz)]),
                    );
                }
                if (gcx, gcz) == (-2, -3) {
                    let mut spawner = HashMap::new();
                    spawner.insert(
                        "id".to_string(),
                        NbtTag::String("minecraft:mob_spawner".to_string()),
                    );
                    spawner.insert("x".to_string(), NbtTag::Int(-26));
                    spawner.insert("y".to_string(), NbtTag::Int(42));
                    spawner.insert("z".to_string(), NbtTag::Int(-42));
                    let mut ent = HashMap::new();
                    ent.insert(
                        "id".to_string(),
                        NbtTag::String("minecraft:skeleton".to_string()),
                    );
                    let mut sd = HashMap::new();
                    sd.insert("entity".to_string(), NbtTag::Compound(ent));
                    spawner.insert("SpawnData".to_string(), NbtTag::Compound(sd));
                    chunk.insert(
                        "block_entities".to_string(),
                        NbtTag::List(vec![NbtTag::Compound(spawner)]),
                    );
                }

                chunks.push((cx, cz, NbtTag::Compound(chunk)));
            }
        }
        write_mca_file(&ow_region_dir.join(format!("r.{rx}.{rz}.mca")), chunks)?;
    }

    {
        let mut chunks = Vec::new();
        for cz in 0..8usize {
            for cx in 0..8usize {
                let base_wx = (cx as i32) * 16;
                let base_wz = (cz as i32) * 16;
                let biome = if cx + cz > 7 {
                    "minecraft:warped_forest"
                } else {
                    "minecraft:crimson_forest"
                };

                let mut sec_tags = Vec::new();
                for sec_y in [2, 3, 4, 7] {
                    let mut blocks = vec!["minecraft:air"; 4096];
                    let y0 = sec_y * 16;
                    for lz in 0..16usize {
                        let wz = base_wz + lz as i32;
                        for lx in 0..16usize {
                            let wx = base_wx + lx as i32;
                            let nh = 34
                                + (((wx as f64 * 0.07).sin() * (wz as f64 * 0.07).cos()) * 14.0)
                                    as i32;
                            for ly in 0..16usize {
                                let wy = y0 + ly as i32;
                                let idx = (ly << 8) | (lz << 4) | lx;
                                if wy >= 124 {
                                    blocks[idx] = if wy == 127 {
                                        "minecraft:bedrock"
                                    } else {
                                        "minecraft:netherrack"
                                    };
                                } else if (56..=68).contains(&wx)
                                    && (56..=68).contains(&wz)
                                    && wy <= 46
                                {
                                    blocks[idx] = "minecraft:polished_blackstone_bricks";
                                } else if wy <= nh {
                                    blocks[idx] = if wy == nh {
                                        if biome == "minecraft:warped_forest" {
                                            "minecraft:warped_nylium"
                                        } else {
                                            "minecraft:crimson_nylium"
                                        }
                                    } else {
                                        "minecraft:netherrack"
                                    };
                                } else if wy <= 31 {
                                    blocks[idx] = "minecraft:lava";
                                }
                            }
                        }
                    }
                    sec_tags.push(build_section_nbt(sec_y, &blocks, biome));
                }

                let mut chunk = HashMap::new();
                chunk.insert("DataVersion".to_string(), NbtTag::Int(4189));
                chunk.insert(
                    "Status".to_string(),
                    NbtTag::String("minecraft:full".to_string()),
                );
                chunk.insert("xPos".to_string(), NbtTag::Int(cx as i32));
                chunk.insert("yPos".to_string(), NbtTag::Int(0));
                chunk.insert("zPos".to_string(), NbtTag::Int(cz as i32));
                chunk.insert("sections".to_string(), NbtTag::List(sec_tags));
                if (cx, cz) == (3, 3) {
                    chunk.insert(
                        "structures".to_string(),
                        build_demo_structures_compound(&[("minecraft:bastion_remnant", 62, 42, 62)]),
                    );
                }
                chunks.push((cx, cz, NbtTag::Compound(chunk)));
            }
        }
        write_mca_file(&nether_region_dir.join("r.0.0.mca"), chunks)?;
    }

    {
        let mut chunks = Vec::new();
        for cz in 0..6usize {
            for cx in 0..6usize {
                let base_wx = (cx as i32) * 16;
                let base_wz = (cz as i32) * 16;
                let mut blocks = vec!["minecraft:air"; 4096];
                let mut any = false;
                for lz in 0..16usize {
                    let wz = base_wz + lz as i32;
                    for lx in 0..16usize {
                        let wx = base_wx + lx as i32;
                        let dist = ((wx - 48) as f64).hypot((wz - 48) as f64);
                        if dist < 40.0 {
                            any = true;
                            let top_ly = (12.0 - (dist / 40.0) * 6.0).round() as usize;
                            for ly in 2..=top_ly {
                                let idx = (ly << 8) | (lz << 4) | lx;
                                blocks[idx] = if dist < 6.0 && ly == top_ly {
                                    "minecraft:obsidian"
                                } else if (wx - 28).abs() <= 4 && (wz - 28).abs() <= 4 && ly == top_ly
                                {
                                    "minecraft:purpur_block"
                                } else {
                                    "minecraft:end_stone"
                                };
                            }
                        }
                    }
                }
                if any {
                    let sec = build_section_nbt(3, &blocks, "minecraft:the_end");
                    let mut chunk = HashMap::new();
                    chunk.insert("DataVersion".to_string(), NbtTag::Int(4189));
                    chunk.insert(
                        "Status".to_string(),
                        NbtTag::String("minecraft:full".to_string()),
                    );
                    chunk.insert("xPos".to_string(), NbtTag::Int(cx as i32));
                    chunk.insert("yPos".to_string(), NbtTag::Int(0));
                    chunk.insert("zPos".to_string(), NbtTag::Int(cz as i32));
                    chunk.insert("sections".to_string(), NbtTag::List(vec![sec]));
                    chunks.push((cx, cz, NbtTag::Compound(chunk)));
                }
            }
        }
        write_mca_file(&end_region_dir.join("r.0.0.mca"), chunks)?;
    }

    let now = "2026-12-11T17:00:00Z".to_string();
    let atlas = WorldAtlasData {
        schema_version: 1,
        world_name: "Waystone Citadel (Demo)".to_string(),
        world_notes: "# Waystone Citadel Field Journal\n\nWelcome to the demo world! Try:\n- Dragging the **Max Y** slider down to `Y = 38` + enabling **Cave Cutaway** to reveal the **Amethyst Geode Cavern** under Spawn.\n- Switching to **The Nether** (`DIM-1`) to test automatic ceiling cutaway & linked portals.".to_string(),
        landmarks: vec![
            Landmark {
                id: "lm-citadel-spawn".to_string(),
                title: "Citadel Keep (Main Base)".to_string(),
                dimension: "minecraft:overworld".to_string(),
                x: 16,
                y: 72,
                z: 16,
                icon: "castle".to_string(),
                color: "#f59e0b".to_string(),
                category: "Base".to_string(),
                tags: vec!["spawn".to_string(), "storage".to_string(), "portal".to_string()],
                notes: "## Citadel Keep\n- **Storage hall** on B1\n- Nether portal in courtyard linked to `Nether Hub (2, 2)`\n- Try slicing below `Y = 40` to inspect the **Amethyst Cavern** directly underneath!".to_string(),
                visible: true,
                pinned: true,
                linked_landmark_id: Some("lm-nether-hub".to_string()),
                completed: false,
                rating: None,
                created_at: now.clone(),
                updated_at: now.clone(),
            },
            Landmark {
                id: "lm-frost-peak".to_string(),
                title: "Frostcrown Lookout".to_string(),
                dimension: "minecraft:overworld".to_string(),
                x: 110,
                y: 112,
                z: -95,
                icon: "mountain".to_string(),
                color: "#38bdf8".to_string(),
                category: "Exploration".to_string(),
                tags: vec!["peaks".to_string(), "elytra-tower".to_string()],
                notes: "Highest summit in the quadrant (`Y = 112`). Great spot for an **Elytra launch tower** and emerald mining.".to_string(),
                visible: true,
                pinned: true,
                linked_landmark_id: None,
                completed: false,
                rating: None,
                created_at: now.clone(),
                updated_at: now.clone(),
            },
            Landmark {
                id: "lm-amethyst-cave".to_string(),
                title: "Deep Amethyst & Diamond Cavern".to_string(),
                dimension: "minecraft:overworld".to_string(),
                x: 24,
                y: 27,
                z: 24,
                icon: "gem".to_string(),
                color: "#a855f7".to_string(),
                category: "Farm / Mine".to_string(),
                tags: vec!["amethyst".to_string(), "diamonds".to_string(), "cave".to_string()],
                notes: "Set **Max Y** to `38` and turn on **Cave Cutaway** to view the underground mossy floor, lava rim, and amethyst cluster!".to_string(),
                visible: true,
                pinned: false,
                linked_landmark_id: None,
                completed: false,
                rating: None,
                created_at: now.clone(),
                updated_at: now.clone(),
            },
            Landmark {
                id: "lm-cherry-blossom".to_string(),
                title: "Sakura Ridge Outpost".to_string(),
                dimension: "minecraft:overworld".to_string(),
                x: 115,
                y: 78,
                z: 110,
                icon: "tree".to_string(),
                color: "#f472b6".to_string(),
                category: "Outpost".to_string(),
                tags: vec!["cherry".to_string(), "bees".to_string()],
                notes: "Cherry wood farm and bee apiary.".to_string(),
                visible: true,
                pinned: false,
                linked_landmark_id: None,
                completed: false,
                rating: None,
                created_at: now.clone(),
                updated_at: now.clone(),
            },
            Landmark {
                id: "lm-nether-hub".to_string(),
                title: "Crimson Portal Hub".to_string(),
                dimension: "minecraft:the_nether".to_string(),
                x: 2,
                y: 42,
                z: 2,
                icon: "portal".to_string(),
                color: "#c084fc".to_string(),
                category: "Portal".to_string(),
                tags: vec!["nether-hub".to_string(), "ice-boat".to_string()],
                notes: "Paired `1:8` with **Citadel Keep** `(16, 16)` in the Overworld. Click **Jump to Linked Portal** to switch dimensions cleanly!".to_string(),
                visible: true,
                pinned: true,
                linked_landmark_id: Some("lm-citadel-spawn".to_string()),
                completed: false,
                rating: None,
                created_at: now.clone(),
                updated_at: now.clone(),
            },
            Landmark {
                id: "lm-bastion".to_string(),
                title: "Blackstone Bastion Remnant".to_string(),
                dimension: "minecraft:the_nether".to_string(),
                x: 62,
                y: 46,
                z: 62,
                icon: "skull".to_string(),
                color: "#ef4444".to_string(),
                category: "Danger / Loot".to_string(),
                tags: vec!["bastion".to_string(), "piglins".to_string(), "netherite".to_string()],
                notes: "Bring gold boots! Upgrade templates still unlooted in central bridge.".to_string(),
                visible: true,
                pinned: false,
                linked_landmark_id: None,
                completed: false,
                rating: None,
                created_at: now.clone(),
                updated_at: now.clone(),
            },
        ],
        shapes: vec![
            MapShape {
                id: "shape-northern-trail".to_string(),
                kind: "route".to_string(),
                title: "Summit Pack-Ice Road".to_string(),
                dimension: "minecraft:overworld".to_string(),
                points: vec![
                    Coord2D { x: 16.0, z: 16.0 },
                    Coord2D { x: 52.0, z: -18.0 },
                    Coord2D { x: 84.0, z: -55.0 },
                    Coord2D { x: 110.0, z: -95.0 },
                ],
                color: "#fbbf24".to_string(),
                dashed: true,
                category: "Infrastructure".to_string(),
                tags: vec!["road".to_string()],
                notes: "Planned cobblestone & lantern path up to Frostcrown Lookout.".to_string(),
                visible: true,
                created_at: now.clone(),
                updated_at: now.clone(),
            },
            MapShape {
                id: "shape-citadel-claim".to_string(),
                kind: "region".to_string(),
                title: "Citadel Spawn District".to_string(),
                dimension: "minecraft:overworld".to_string(),
                points: vec![
                    Coord2D { x: -12.0, z: -12.0 },
                    Coord2D { x: 46.0, z: -12.0 },
                    Coord2D { x: 46.0, z: 46.0 },
                    Coord2D { x: -12.0, z: 46.0 },
                ],
                color: "#34d399".to_string(),
                dashed: false,
                category: "District".to_string(),
                tags: vec!["spawn-protection".to_string()],
                notes: "Mob-proofed perimeter around main keep.".to_string(),
                visible: true,
                created_at: now.clone(),
                updated_at: now,
            },
        ],
        structure_states: HashMap::new(),
        storage_location: None,
    };
    save_world_atlas(target_dir, atlas)?;

    Ok(target_dir.to_string_lossy().into_owned())
}
