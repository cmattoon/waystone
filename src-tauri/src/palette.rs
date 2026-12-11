/// Rich uNmINeD-inspired block color & biome tinting palette for Java Edition (1.2 through 26.x+).

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BlockKind {
    Air,
    Water,
    Lava,
    FoliageTint,
    GrassTint,
    Translucent,
    Solid,
}

#[derive(Debug, Clone, Copy)]
pub struct BlockVisual {
    pub rgb: [u8; 3],
    pub kind: BlockKind,
}

impl BlockVisual {
    pub const fn solid(r: u8, g: u8, b: u8) -> Self {
        Self {
            rgb: [r, g, b],
            kind: BlockKind::Solid,
        }
    }
    pub const fn grass(r: u8, g: u8, b: u8) -> Self {
        Self {
            rgb: [r, g, b],
            kind: BlockKind::GrassTint,
        }
    }
    pub const fn foliage(r: u8, g: u8, b: u8) -> Self {
        Self {
            rgb: [r, g, b],
            kind: BlockKind::FoliageTint,
        }
    }
}

/// Strip `minecraft:` namespace for fast matching
#[inline]
pub fn strip_ns(name: &str) -> &str {
    name.strip_prefix("minecraft:").unwrap_or(name)
}

#[inline]
pub fn is_air_or_invisible(name: &str) -> bool {
    matches!(
        strip_ns(name),
        "air"
            | "cave_air"
            | "void_air"
            | "barrier"
            | "light"
            | "structure_void"
            | "moving_piston"
    )
}

/// Short non-occluding clutter (grass tufts, torches, buttons) can either be skipped or tinted lightly;
/// skipping pure air/decor clutter lets terrain contours read cleanly like uNmINeD!
#[inline]
pub fn is_skipped_clutter(name: &str) -> bool {
    let n = strip_ns(name);
    is_air_or_invisible(n)
        || matches!(
            n,
            "short_grass"
                | "grass"
                | "tall_grass"
                | "fern"
                | "large_fern"
                | "dead_bush"
                | "seagrass"
                | "tall_seagrass"
                | "kelp"
                | "kelp_plant"
                | "vine"
                | "cave_vines"
                | "cave_vines_plant"
                | "glow_lichen"
                | "hanging_roots"
                | "Pale_hanging_moss"
                | "pale_hanging_moss"
                | "tripwire"
                | "string"
        )
}

/// Biome climate tinting for grass, foliage, and water!
pub fn biome_tint(biome: &str, kind: BlockKind) -> [u8; 3] {
    let b = strip_ns(biome);
    match kind {
        BlockKind::GrassTint => {
            if b.contains("swamp") || b.contains("mangrove") {
                [106, 112, 57]
            } else if b.contains("badlands") || b.contains("mesa") {
                [144, 129, 77]
            } else if b.contains("desert") || b.contains("savanna") {
                [191, 183, 85]
            } else if b.contains("jungle") || b.contains("bamboo") {
                [89, 201, 60]
            } else if b.contains("dark_forest") {
                [80, 122, 50]
            } else if b.contains("pale_garden") {
                [119, 130, 114]
            } else if b.contains("cherry") {
                [182, 219, 97]
            } else if b.contains("mushroom") {
                [85, 201, 63]
            } else if b.contains("taiga") || b.contains("grove") || b.contains(" jagged") {
                [134, 183, 131]
            } else if b.contains("snow") || b.contains("ice") || b.contains("frozen") {
                [128, 180, 151]
            } else if b.contains("meadow") {
                [131, 187, 109]
            } else {
                // Classic lush plains/forest green
                [124, 189, 89]
            }
        }
        BlockKind::FoliageTint => {
            if b.contains("swamp") || b.contains("mangrove") {
                [106, 112, 57]
            } else if b.contains("badlands") || b.contains("mesa") {
                [158, 129, 77]
            } else if b.contains("desert") || b.contains("savanna") {
                [174, 164, 42]
            } else if b.contains("jungle") || b.contains("bamboo") {
                [48, 187, 11]
            } else if b.contains("dark_forest") {
                [59, 109, 34]
            } else if b.contains("pale_garden") {
                [135, 141, 118]
            } else if b.contains("taiga") || b.contains("snow") || b.contains("frozen") {
                [96, 161, 123]
            } else {
                [89, 168, 56]
            }
        }
        BlockKind::Water => {
            if b.contains("warm_ocean") {
                [67, 213, 238]
            } else if b.contains("lukewarm_ocean") {
                [69, 173, 242]
            } else if b.contains("cold_ocean") {
                [61, 87, 214]
            } else if b.contains("frozen") {
                [57, 56, 201]
            } else if b.contains("swamp") || b.contains("mangrove") {
                [97, 123, 100]
            } else {
                [63, 118, 228]
            }
        }
        _ => [255, 255, 255],
    }
}

pub fn block_visual(raw_name: &str, snow_covered_hint: bool) -> BlockVisual {
    let n = strip_ns(raw_name);
    if snow_covered_hint && n == "grass_block" {
        return BlockVisual::solid(246, 251, 252);
    }

    match n {
        // Fluids
        "water" | "bubble_column" | "flowing_water" => BlockVisual {
            rgb: [63, 118, 228],
            kind: BlockKind::Water,
        },
        "lava" | "flowing_lava" => BlockVisual {
            rgb: [234, 92, 15],
            kind: BlockKind::Lava,
        },

        // Grass & Turf
        "grass_block" => BlockVisual::grass(255, 255, 255),
        "podzol" => BlockVisual::solid(122, 87, 57),
        "mycelium" => BlockVisual::solid(111, 99, 105),
        "dirt_path" | "grass_path" => BlockVisual::solid(148, 121, 65),
        "dirt" | "coarse_dirt" | "rooted_dirt" => BlockVisual::solid(134, 96, 67),
        "farmland" => BlockVisual::solid(115, 78, 48),
        "mud" => BlockVisual::solid(60, 57, 61),
        "packed_mud" => BlockVisual::solid(142, 106, 79),
        "mud_bricks" | "mud_brick_slab" | "mud_brick_stairs" | "mud_brick_wall" => {
            BlockVisual::solid(137, 104, 79)
        }
        "moss_block" | "moss_carpet" => BlockVisual::solid(89, 109, 45),
        "pale_moss_block" | "pale_moss_carpet" => BlockVisual::solid(107, 112, 105),

        // Leaves & Trees
        "spruce_leaves" => BlockVisual::solid(97, 153, 97),
        "birch_leaves" => BlockVisual::solid(128, 167, 85),
        "cherry_leaves" | "pink_petals" => BlockVisual::solid(236, 167, 195),
        "azalea_leaves" => BlockVisual::solid(93, 144, 52),
        "flowering_azalea_leaves" => BlockVisual::solid(138, 116, 134),
        "pale_oak_leaves" => BlockVisual::solid(122, 128, 118),
        "oak_leaves" | "jungle_leaves" | "acacia_leaves" | "dark_oak_leaves"
        | "mangrove_leaves" => BlockVisual::foliage(255, 255, 255),

        // Sand, Gravel, Clay
        "sand" | "sandstone" | "smooth_sandstone" | "cut_sandstone" | "chiseled_sandstone"
        | "sandstone_slab" | "sandstone_stairs" | "sandstone_wall" | "suspicious_sand" => {
            BlockVisual::solid(219, 207, 163)
        }
        "red_sand" | "red_sandstone" | "smooth_red_sandstone" | "cut_red_sandstone"
        | "red_sandstone_slab" | "red_sandstone_stairs" | "red_sandstone_wall" => {
            BlockVisual::solid(190, 102, 33)
        }
        "gravel" | "suspicious_gravel" => BlockVisual::solid(131, 127, 126),
        "clay" => BlockVisual::solid(160, 166, 179),

        // Snow & Ice
        "snow" | "snow_block" | "powder_snow" => BlockVisual::solid(246, 251, 252),
        "ice" | "frosted_ice" => BlockVisual {
            rgb: [145, 183, 253],
            kind: BlockKind::Translucent,
        },
        "packed_ice" => BlockVisual::solid(141, 180, 250),
        "blue_ice" => BlockVisual::solid(116, 167, 253),

        // Stone & Underground
        "bedrock" => BlockVisual::solid(83, 83, 83),
        "stone" | "stone_slab" | "stone_stairs" | "infested_stone" => {
            BlockVisual::solid(125, 125, 125)
        }
        "cobblestone" | "cobblestone_slab" | "cobblestone_stairs" | "cobblestone_wall" => {
            BlockVisual::solid(118, 118, 118)
        }
        "mossy_cobblestone" | "mossy_stone_bricks" => BlockVisual::solid(104, 121, 98),
        "smooth_stone" | "smooth_stone_slab" => BlockVisual::solid(158, 158, 158),
        "stone_bricks" | "stone_brick_slab" | "stone_brick_stairs" | "stone_brick_wall"
        | "cracked_stone_bricks" | "chiseled_stone_bricks" => BlockVisual::solid(122, 121, 122),
        "granite" | "polished_granite" | "granite_slab" | "granite_stairs" => {
            BlockVisual::solid(149, 103, 85)
        }
        "diorite" | "polished_diorite" | "diorite_slab" | "diorite_stairs" => {
            BlockVisual::solid(188, 188, 189)
        }
        "andesite" | "polished_andesite" | "andesite_slab" | "andesite_stairs" => {
            BlockVisual::solid(136, 136, 136)
        }
        "deepslate" | "cobbled_deepslate" | "polished_deepslate" | "deepslate_bricks"
        | "deepslate_tiles" | "chiseled_deepslate" | "reinforced_deepslate" => {
            BlockVisual::solid(80, 80, 84)
        }
        "tuff" | "polished_tuff" | "tuff_bricks" | "chiseled_tuff" => {
            BlockVisual::solid(108, 109, 102)
        }
        "calcite" => BlockVisual::solid(223, 224, 220),
        "cinnabar" | "polished_cinnabar" | "cinnabar_bricks" | "chiseled_cinnabar" => {
            BlockVisual::solid(184, 62, 51)
        }
        "dripstone_block" | "pointed_dripstone" => BlockVisual::solid(134, 107, 92),
        "amethyst_block" | "budding_amethyst" | "amethyst_cluster" => {
            BlockVisual::solid(133, 97, 191)
        }
        "sculk" | "sculk_vein" | "sculk_catalyst" | "sculk_sensor" | "sculk_shrieker" => {
            BlockVisual::solid(13, 30, 36)
        }
        "obsidian" | "crying_obsidian" => BlockVisual::solid(28, 18, 43),

        // Ores
        "coal_ore" | "deepslate_coal_ore" => BlockVisual::solid(86, 86, 86),
        "iron_ore" | "deepslate_iron_ore" | "raw_iron_block" => BlockVisual::solid(154, 129, 114),
        "copper_ore" | "deepslate_copper_ore" | "raw_copper_block" | "copper_block" => {
            BlockVisual::solid(182, 107, 79)
        }
        "gold_ore" | "deepslate_gold_ore" | "nether_gold_ore" | "raw_gold_block" | "gold_block" => {
            BlockVisual::solid(225, 191, 61)
        }
        "redstone_ore" | "deepslate_redstone_ore" | "redstone_block" => {
            BlockVisual::solid(170, 39, 32)
        }
        "emerald_ore" | "deepslate_emerald_ore" | "emerald_block" => {
            BlockVisual::solid(43, 186, 98)
        }
        "lapis_ore" | "deepslate_lapis_ore" | "lapis_block" => BlockVisual::solid(47, 81, 165),
        "diamond_ore" | "deepslate_diamond_ore" | "diamond_block" => {
            BlockVisual::solid(93, 219, 213)
        }
        "nether_quartz_ore" => BlockVisual::solid(148, 97, 90),
        "ancient_debris" => BlockVisual::solid(101, 71, 64),

        // Wood Logs & Planks
        "oak_log" | "oak_wood" => BlockVisual::solid(109, 85, 50),
        "oak_planks" | "oak_slab" | "oak_stairs" | "oak_fence" | "bookshelf" | "crafting_table"
        | "chest" | "barrel" => BlockVisual::solid(162, 130, 78),
        "spruce_log" | "spruce_wood" => BlockVisual::solid(58, 37, 16),
        "spruce_planks" | "spruce_slab" | "spruce_stairs" | "spruce_fence" => {
            BlockVisual::solid(114, 84, 48)
        }
        "birch_log" | "birch_wood" => BlockVisual::solid(216, 215, 210),
        "birch_planks" | "birch_slab" | "birch_stairs" | "birch_fence" => {
            BlockVisual::solid(192, 175, 121)
        }
        "jungle_log" | "jungle_wood" => BlockVisual::solid(85, 67, 25),
        "jungle_planks" | "jungle_slab" | "jungle_stairs" => BlockVisual::solid(160, 115, 80),
        "acacia_log" | "acacia_wood" => BlockVisual::solid(103, 96, 86),
        "acacia_planks" | "acacia_slab" | "acacia_stairs" => BlockVisual::solid(168, 90, 50),
        "dark_oak_log" | "dark_oak_wood" => BlockVisual::solid(60, 46, 26),
        "dark_oak_planks" | "dark_oak_slab" | "dark_oak_stairs" => BlockVisual::solid(66, 43, 20),
        "mangrove_log" | "mangrove_roots" | "muddy_mangrove_roots" | "mangrove_planks" => {
            BlockVisual::solid(117, 54, 48)
        }
        "cherry_log" | "cherry_wood" => BlockVisual::solid(54, 33, 44),
        "cherry_planks" | "cherry_slab" | "cherry_stairs" => BlockVisual::solid(226, 178, 172),
        "pale_oak_log" | "pale_oak_wood" => BlockVisual::solid(87, 79, 74),
        "pale_oak_planks" | "pale_oak_slab" | "pale_oak_stairs" => {
            BlockVisual::solid(227, 217, 210)
        }
        "bamboo_block" | "bamboo" => BlockVisual::solid(109, 144, 35),
        "bamboo_planks" | "bamboo_mosaic" => BlockVisual::solid(193, 173, 80),

        // Nether Blocks
        "netherrack" => BlockVisual::solid(97, 38, 38),
        "crimson_nylium" | "crimson_wart_block" | "nether_wart_block" => {
            BlockVisual::solid(130, 31, 31)
        }
        "crimson_stem" | "crimson_planks" => BlockVisual::solid(101, 48, 70),
        "warped_nylium" | "warped_wart_block" => BlockVisual::solid(22, 126, 134),
        "warped_stem" | "warped_planks" => BlockVisual::solid(43, 104, 99),
        "soul_sand" | "soul_soil" => BlockVisual::solid(81, 62, 50),
        "basalt" | "polished_basalt" | "smooth_basalt" => BlockVisual::solid(73, 72, 77),
        "blackstone" | "polished_blackstone" | "polished_blackstone_bricks"
        | "gilded_blackstone" => BlockVisual::solid(42, 35, 40),
        "nether_bricks" | "red_nether_bricks" | "nether_brick_fence" | "nether_brick_stairs" => {
            BlockVisual::solid(44, 21, 26)
        }
        "glowstone" | "shroomlight" => BlockVisual::solid(228, 177, 101),
        "magma_block" => BlockVisual::solid(142, 63, 31),
        "quartz_block" | "smooth_quartz" | "quartz_bricks" | "quartz_pillar"
        | "quartz_stairs" | "quartz_slab" => BlockVisual::solid(235, 229, 222),
        "nether_portal" => BlockVisual::solid(141, 46, 214),

        // The End Blocks
        "end_stone" | "end_stone_bricks" | "end_stone_brick_stairs" | "end_stone_brick_slab" => {
            BlockVisual::solid(219, 222, 158)
        }
        "purpur_block" | "purpur_pillar" | "purpur_stairs" | "purpur_slab" => {
            BlockVisual::solid(169, 125, 169)
        }
        "chorus_plant" | "chorus_flower" => BlockVisual::solid(112, 75, 112),
        "end_portal" | "end_gateway" => BlockVisual::solid(15, 22, 34),

        // Building / Terracotta / Concrete / Bricks / Prismarine
        "bricks" | "brick_slab" | "brick_stairs" | "brick_wall" => {
            BlockVisual::solid(150, 97, 83)
        }
        "terracotta" | "hardened_clay" => BlockVisual::solid(152, 94, 67),
        "prismarine" => BlockVisual::solid(99, 156, 151),
        "prismarine_bricks" => BlockVisual::solid(99, 171, 158),
        "dark_prismarine" => BlockVisual::solid(51, 91, 75),
        "sea_lantern" => BlockVisual::solid(172, 199, 190),
        "hay_block" | "wheat" => BlockVisual::solid(181, 153, 38),
        "melon" => BlockVisual::solid(114, 146, 30),
        "pumpkin" | "carved_pumpkin" | "jack_o_lantern" => BlockVisual::solid(198, 118, 24),
        "cactus" | "sugar_cane" => BlockVisual::solid(88, 138, 44),
        "lily_pad" => BlockVisual::solid(32, 128, 48),
        "rail" | "powered_rail" | "detector_rail" | "activator_rail" => {
            BlockVisual::solid(156, 134, 98)
        }
        "iron_block" | "iron_bars" | "anvil" | "cauldron" => BlockVisual::solid(216, 216, 216),
        "bell" => BlockVisual::solid(246, 215, 76),

        // Fallback pattern matching for colored blocks, slabs, stairs, copper, corals, etc.
        other => fallback_block_color(other),
    }
}

fn color_prefix_rgb(name: &str) -> Option<[u8; 3]> {
    let prefixes: [(&str, [u8; 3]); 16] = [
        ("light_blue_", [58, 175, 217]),
        ("light_gray_", [142, 142, 134]),
        ("white_", [233, 236, 236]),
        ("orange_", [240, 118, 19]),
        ("magenta_", [189, 68, 179]),
        ("yellow_", [248, 198, 39]),
        ("lime_", [112, 185, 25]),
        ("pink_", [237, 141, 172]),
        ("gray_", [62, 68, 71]),
        ("cyan_", [21, 137, 145]),
        ("purple_", [121, 42, 172]),
        ("blue_", [53, 57, 157]),
        ("brown_", [114, 71, 40]),
        ("green_", [84, 109, 27]),
        ("red_", [161, 39, 34]),
        ("black_", [25, 25, 29]),
    ];

    for (prefix, base) in prefixes {
        if name.starts_with(prefix) {
            if name.contains("terracotta") {
                // Terracotta is warmer and slightly muted compared to wool/concrete
                return Some([
                    ((base[0] as u16 * 3 + 152 * 2) / 5) as u8,
                    ((base[1] as u16 * 3 + 94 * 2) / 5) as u8,
                    ((base[2] as u16 * 3 + 67 * 2) / 5) as u8,
                ]);
            }
            return Some(base);
        }
    }
    None
}

fn fallback_block_color(n: &str) -> BlockVisual {
    if let Some(rgb) = color_prefix_rgb(n) {
        if n.contains("glass") {
            return BlockVisual {
                rgb,
                kind: BlockKind::Translucent,
            };
        }
        return BlockVisual::solid(rgb[0], rgb[1], rgb[2]);
    }
    if n.contains("glass") {
        return BlockVisual {
            rgb: [195, 224, 232],
            kind: BlockKind::Translucent,
        };
    }
    if n.contains("oxidized_copper") || n.contains("weathered_copper") {
        return BlockVisual::solid(82, 162, 132);
    }
    if n.contains("copper") {
        return BlockVisual::solid(182, 107, 79);
    }
    if n.contains("leaves") {
        return BlockVisual::foliage(255, 255, 255);
    }
    if n.contains("log") || n.contains("wood") || n.contains("planks") || n.contains("fence") {
        return BlockVisual::solid(148, 116, 72);
    }
    if n.contains("deepslate") {
        return BlockVisual::solid(80, 80, 84);
    }
    if n.contains("blackstone") {
        return BlockVisual::solid(42, 35, 40);
    }
    if n.contains("sand") {
        return BlockVisual::solid(214, 202, 158);
    }
    if n.contains("coral") {
        if n.contains("tube") {
            return BlockVisual::solid(49, 88, 207);
        } else if n.contains("brain") {
            return BlockVisual::solid(207, 75, 159);
        } else if n.contains("bubble") {
            return BlockVisual::solid(165, 36, 167);
        } else if n.contains("fire") {
            return BlockVisual::solid(197, 42, 47);
        } else if n.contains("horn") {
            return BlockVisual::solid(216, 199, 47);
        }
        return BlockVisual::solid(130, 124, 120);
    }
    if n.contains("stone") || n.contains("cobble") || n.contains("brick") || n.contains("wall") {
        return BlockVisual::solid(126, 125, 125);
    }
    if n.contains("flower")
        || n.contains("tulip")
        || n.contains("poppy")
        || n.contains("rose")
        || n.contains("dandelion")
        || n.contains("orchid")
        || n.contains("allium")
        || n.contains("bluet")
        || n.contains("daisy")
        || n.contains("cornflower")
        || n.contains("sunflower")
        || n.contains("lilac")
        || n.contains("peony")
    {
        return BlockVisual::solid(218, 98, 108);
    }
    // Deterministic subtle earthy/stone hash color for modded/unknown blocks
    let mut hash: u32 = 2166136261;
    for b in n.bytes() {
        hash ^= b as u32;
        hash = hash.wrapping_mul(16777619);
    }
    let r = 95 + ((hash & 0x3F) as u8);
    let g = 95 + (((hash >> 6) & 0x3F) as u8);
    let b = 95 + (((hash >> 12) & 0x3F) as u8);
    BlockVisual::solid(r, g, b)
}

/// Legacy pre-1.13 numeric block ID + 4-bit data metadata -> modern block identifier
pub fn legacy_block_name(id: u16, meta: u8) -> &'static str {
    const DYE_WOOL: [&str; 16] = [
        "white_wool",
        "orange_wool",
        "magenta_wool",
        "light_blue_wool",
        "yellow_wool",
        "lime_wool",
        "pink_wool",
        "gray_wool",
        "light_gray_wool",
        "cyan_wool",
        "purple_wool",
        "blue_wool",
        "brown_wool",
        "green_wool",
        "red_wool",
        "black_wool",
    ];
    const DYE_TERRACOTTA: [&str; 16] = [
        "white_terracotta",
        "orange_terracotta",
        "magenta_terracotta",
        "light_blue_terracotta",
        "yellow_terracotta",
        "lime_terracotta",
        "pink_terracotta",
        "gray_terracotta",
        "light_gray_terracotta",
        "cyan_terracotta",
        "purple_terracotta",
        "blue_terracotta",
        "brown_terracotta",
        "green_terracotta",
        "red_terracotta",
        "black_terracotta",
    ];

    match id {
        0 => "air",
        1 => match meta {
            1 | 2 => "granite",
            3 | 4 => "diorite",
            5 | 6 => "andesite",
            _ => "stone",
        },
        2 => "grass_block",
        3 => match meta {
            1 => "coarse_dirt",
            2 => "podzol",
            _ => "dirt",
        },
        4 => "cobblestone",
        5 => match meta {
            1 => "spruce_planks",
            2 => "birch_planks",
            3 => "jungle_planks",
            4 => "acacia_planks",
            5 => "dark_oak_planks",
            _ => "oak_planks",
        },
        7 => "bedrock",
        8 | 9 => "water",
        10 | 11 => "lava",
        12 => {
            if meta == 1 {
                "red_sand"
            } else {
                "sand"
            }
        }
        13 => "gravel",
        14 => "gold_ore",
        15 => "iron_ore",
        16 => "coal_ore",
        17 => match meta & 0x3 {
            1 => "spruce_log",
            2 => "birch_log",
            3 => "jungle_log",
            _ => "oak_log",
        },
        18 => match meta & 0x3 {
            1 => "spruce_leaves",
            2 => "birch_leaves",
            3 => "jungle_leaves",
            _ => "oak_leaves",
        },
        20 => "glass",
        21 => "lapis_ore",
        22 => "lapis_block",
        24 => "sandstone",
        31 => "short_grass",
        32 => "dead_bush",
        35 | 171 => DYE_WOOL[(meta & 0xF) as usize],
        37 => "dandelion",
        38 => "poppy",
        41 => "gold_block",
        42 => "iron_block",
        43 | 44 => "smooth_stone",
        45 => "bricks",
        48 => "mossy_cobblestone",
        49 => "obsidian",
        56 => "diamond_ore",
        57 => "diamond_block",
        60 => "farmland",
        73 | 74 => "redstone_ore",
        78 | 80 => "snow_block",
        79 => "ice",
        81 => "cactus",
        82 => "clay",
        83 => "sugar_cane",
        86 | 91 => "pumpkin",
        87 => "netherrack",
        88 => "soul_sand",
        89 => "glowstone",
        90 => "nether_portal",
        98 => "stone_bricks",
        103 => "melon",
        106 => "vine",
        110 => "mycelium",
        111 => "lily_pad",
        112 => "nether_bricks",
        121 => "end_stone",
        129 => "emerald_ore",
        133 => "emerald_block",
        153 => "nether_quartz_ore",
        155 => "quartz_block",
        159 => DYE_TERRACOTTA[(meta & 0xF) as usize],
        161 => {
            if (meta & 0x1) == 1 {
                "dark_oak_leaves"
            } else {
                "acacia_leaves"
            }
        }
        162 => {
            if (meta & 0x1) == 1 {
                "dark_oak_log"
            } else {
                "acacia_log"
            }
        }
        168 => "prismarine",
        169 => "sea_lantern",
        170 => "hay_block",
        172 => "terracotta",
        174 => "packed_ice",
        179 => "red_sandstone",
        201 | 202 => "purpur_block",
        206 => "end_stone_bricks",
        208 => "dirt_path",
        213 => "magma_block",
        214 => "nether_wart_block",
        215 => "red_nether_bricks",
        251 => DYE_WOOL[(meta & 0xF) as usize],
        _ => "stone",
    }
}

/// Legacy numeric biome ID -> biome name
pub fn legacy_biome_name(id: u8) -> &'static str {
    match id {
        0 => "minecraft:ocean",
        1 | 129 => "minecraft:plains",
        2 | 17 | 130 => "minecraft:desert",
        3 | 20 | 34 | 131 | 162 => "minecraft:windswept_hills",
        4 | 18 | 132 => "minecraft:forest",
        5 | 19 | 32 | 33 | 133 | 160 | 161 => "minecraft:taiga",
        6 | 134 => "minecraft:swamp",
        7 => "minecraft:river",
        8 => "minecraft:nether_wastes",
        9 => "minecraft:the_end",
        10 | 11 => "minecraft:frozen_ocean",
        12 | 13 | 140 => "minecraft:snowy_plains",
        14 | 15 => "minecraft:mushroom_fields",
        16 => "minecraft:beach",
        21 | 22 | 23 | 149 | 151 => "minecraft:jungle",
        24 => "minecraft:deep_ocean",
        27 | 28 | 155 | 156 => "minecraft:birch_forest",
        29 | 157 => "minecraft:dark_forest",
        30 | 31 | 158 => "minecraft:snowy_taiga",
        35 | 36 | 163 | 164 => "minecraft:savanna",
        37 | 38 | 39 | 165 | 166 | 167 => "minecraft:badlands",
        _ => "minecraft:plains",
    }
}
