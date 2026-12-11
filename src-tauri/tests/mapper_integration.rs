use minecraft_mapper_lib::annotations::{
    export_atlas_to_file, import_atlas_from_file, load_world_atlas, save_world_atlas,
};
use minecraft_mapper_lib::anvil::{
    discover_local_worlds, load_world_summary, parse_chunk_from_nbt,
};
use minecraft_mapper_lib::demo_world::generate_demo_world;
use minecraft_mapper_lib::nbt::{
    encode_gzipped_nbt, encode_zlib_nbt, parse_maybe_gzipped_nbt, NbtTag,
};
use minecraft_mapper_lib::renderer::{render_region_file, RenderSettings};
use std::collections::HashMap;
use std::fs;
use tempfile::tempdir;

#[test]
fn test_nbt_roundtrip_gzip_and_zlib() {
    let mut inner = HashMap::new();
    inner.insert("Title".to_string(), NbtTag::String("Hello Waystone".to_string()));
    inner.insert("Answer".to_string(), NbtTag::Int(42));
    inner.insert("Coords".to_string(), NbtTag::IntArray(vec![-128, 64, 512]));
    inner.insert("Longs".to_string(), NbtTag::LongArray(vec![123456789012345, -99]));

    let root = NbtTag::Compound(inner);
    let gz = encode_gzipped_nbt("", &root).expect("gzip encode");
    let decoded_gz = parse_maybe_gzipped_nbt(&gz).expect("gzip decode");
    assert_eq!(root, decoded_gz);

    let zl = encode_zlib_nbt("", &root).expect("zlib encode");
    let decoded_zl = parse_maybe_gzipped_nbt(&zl).expect("zlib decode");
    assert_eq!(root, decoded_zl);
}

#[test]
fn test_demo_world_rendering_y_slice_and_nether_cutaway() {
    let dir = tempdir().expect("tempdir");
    generate_demo_world(dir.path()).expect("generate demo world");

    let summary = load_world_summary(dir.path()).expect("load world summary");
    assert_eq!(summary.level_name, "Waystone Citadel (Demo)");
    assert_eq!(summary.dimensions.len(), 3);
    assert_eq!(summary.dimensions[0].id, "minecraft:overworld");
    assert_eq!(summary.dimensions[1].id, "minecraft:the_nether");
    assert_eq!(summary.dimensions[2].id, "minecraft:the_end");

    // 1. Overworld surface render at (24, 24) sees citadel plaza planks/walls near Y~70
    let ow_mca = dir.path().join("region").join("r.0.0.mca");
    let (tile_surface, surf_surface) =
        render_region_file(&ow_mca, 0, 0, RenderSettings::default()).expect("render surface");
    assert!(tile_surface.non_empty_chunks > 0);
    assert!(tile_surface.image_data_url.starts_with("data:image/png;base64,"));
    let (y_top, block_top, _, _) = surf_surface.inspect(16, 16).expect("inspect (16,16)");
    assert!(y_top >= 60, "expected surface y >= 60, got {y_top}");
    assert_eq!(block_top, "minecraft:gold_block");

    // 2. Overworld Cave Cutaway at Max Y = 38 reveals the underground Amethyst cavern at (24, 24)!
    let cave_settings = RenderSettings {
        max_y: 38,
        cave_mode: true,
        hillshade: true,
        water_depth: true,
        biome_shading: true,
    };
    let (_, surf_cave) = render_region_file(&ow_mca, 0, 0, cave_settings).expect("render cave");
    let (y_cave, block_cave, _, _) = surf_cave.inspect(24, 24).expect("inspect cave (24,24)");
    assert_eq!(y_cave, 26);
    assert!(
        block_cave == "minecraft:amethyst_block" || block_cave == "minecraft:diamond_ore",
        "unexpected cave floor block: {block_cave}"
    );

    // 3. Nether roof cutaway: without cave_mode sees Y=127 bedrock; with cave_mode sees Crimson/Warped/Blackstone floor!
    let nether_mca = dir.path().join("DIM-1").join("region").join("r.0.0.mca");
    let (_, nether_roof) = render_region_file(
        &nether_mca,
        0,
        0,
        RenderSettings {
            max_y: 127,
            cave_mode: false,
            ..RenderSettings::default()
        },
    )
    .expect("nether roof");
    let (ry, rblock, _, _) = nether_roof.inspect(10, 10).expect("inspect roof");
    assert_eq!(ry, 127);
    assert_eq!(rblock, "minecraft:bedrock");

    let (_, nether_cutaway) = render_region_file(
        &nether_mca,
        0,
        0,
        RenderSettings {
            max_y: 127,
            cave_mode: true,
            ..RenderSettings::default()
        },
    )
    .expect("nether cutaway");
    let (cy, cblock, _, _) = nether_cutaway.inspect(62, 62).expect("inspect bastion");
    assert_eq!(cy, 46);
    assert_eq!(cblock, "minecraft:polished_blackstone_bricks");

    // 4. Sidecar persistence & JSON export/import roundtrip
    let mut atlas = load_world_atlas(dir.path(), &summary.level_name).expect("load sidecar");
    assert_eq!(atlas.landmarks.len(), 6);
    assert_eq!(atlas.shapes.len(), 2);
    atlas.world_notes = "Updated note!".to_string();
    save_world_atlas(dir.path(), atlas.clone()).expect("save sidecar");

    let export_file = dir.path().join("exported.json");
    export_atlas_to_file(&export_file, atlas).expect("export");
    let reimported = import_atlas_from_file(&export_file).expect("import");
    assert_eq!(reimported.world_notes, "Updated note!");
    assert_eq!(reimported.landmarks.len(), 6);
}

#[test]
fn test_legacy_pre_1_13_and_spanning_1_14_chunks() {
    // 1. Legacy 1.12 Anvil chunk (`Blocks` + `Data` nibbles + `Biomes` byte array)
    let mut blocks = vec![0u8; 4096];
    let mut data = vec![0u8; 2048];
    // Set y=4, z=2, x=3 -> idx = 4*256 + 2*16 + 3 = 1059 (odd nibble!) to Orange Wool (id=35, meta=1)
    let idx = (4 << 8) | (2 << 4) | 3;
    blocks[idx] = 35;
    data[idx >> 1] = 1 << 4; // odd index -> upper nibble

    let mut sec = HashMap::new();
    sec.insert("Y".to_string(), NbtTag::Byte(4));
    sec.insert("Blocks".to_string(), NbtTag::ByteArray(blocks));
    sec.insert("Data".to_string(), NbtTag::ByteArray(data));

    let mut level = HashMap::new();
    level.insert("Sections".to_string(), NbtTag::List(vec![NbtTag::Compound(sec)]));
    level.insert("Biomes".to_string(), NbtTag::ByteArray(vec![2u8; 256])); // 2 = Desert

    let mut root = HashMap::new();
    root.insert("DataVersion".to_string(), NbtTag::Int(1343)); // 1.12.2
    root.insert("Level".to_string(), NbtTag::Compound(level));

    let parsed = parse_chunk_from_nbt(&NbtTag::Compound(root)).expect("parse 1.12 chunk");
    assert_eq!(parsed.sections.len(), 1);
    assert_eq!(parsed.sections[0].get_block(3, 4, 2), "minecraft:orange_wool");
    assert_eq!(parsed.biome_at(3, 68, 2), "minecraft:desert");

    // 2. Minecraft 26.1+ `dimensions/minecraft/overworld/region` directory layout & `spawn.pos`
    let dir26 = tempdir().expect("tempdir 26.x");
    let ow26 = dir26
        .path()
        .join("dimensions")
        .join("minecraft")
        .join("overworld")
        .join("region");
    fs::create_dir_all(&ow26).unwrap();
    // Write minimal valid 8KB `.mca` placeholder header
    fs::write(ow26.join("r.0.0.mca"), vec![0u8; 8192]).unwrap();

    let mut spawn_compound = HashMap::new();
    spawn_compound.insert("pos".to_string(), NbtTag::IntArray(vec![42, 80, -99]));
    let mut d26 = HashMap::new();
    d26.insert("spawn".to_string(), NbtTag::Compound(spawn_compound));
    let mut r26 = HashMap::new();
    r26.insert("Data".to_string(), NbtTag::Compound(d26));
    fs::write(
        dir26.path().join("level.dat"),
        encode_gzipped_nbt("", &NbtTag::Compound(r26)).unwrap(),
    )
    .unwrap();

    let summary26 = load_world_summary(dir26.path()).expect("load 26.x layout");
    assert_eq!(summary26.spawn_x, 42);
    assert_eq!(summary26.spawn_y, 80);
    assert_eq!(summary26.spawn_z, -99);
    assert_eq!(summary26.dimensions[0].id, "minecraft:overworld");
}

#[test]
fn test_minecraft_26_palette_variants() {
    // Test DataVersion 5023 (Minecraft 26.x) palette encodings:
    // 1. Bare String `"minecraft:stone"`
    // 2. Heterogeneous list wrapper `{"": "minecraft:grass_block"}`
    // 3. Compound with `"id"` + lowercase `"properties"` `{"id": "minecraft:grass_block", "properties": {"snowy": "true"}}`
    let mut wrapped = HashMap::new();
    wrapped.insert("".to_string(), NbtTag::String("minecraft:grass_block".to_string()));

    let mut props = HashMap::new();
    props.insert("snowy".to_string(), NbtTag::String("true".to_string()));
    let mut id_prop = HashMap::new();
    id_prop.insert("id".to_string(), NbtTag::String("minecraft:grass_block".to_string()));
    id_prop.insert("properties".to_string(), NbtTag::Compound(props));

    let palette = NbtTag::List(vec![
        NbtTag::Compound(wrapped),
        NbtTag::Compound(id_prop),
        NbtTag::String("minecraft:cinnabar".to_string()),
    ]);

    // 4 bits per entry -> 256 longs; set block 0 = idx 0, block 1 = idx 1, block 2 = idx 2
    let mut longs = vec![0i64; 256];
    longs[0] = (0) | (1 << 4) | (2 << 8);

    let mut bs = HashMap::new();
    bs.insert("palette".to_string(), palette);
    bs.insert("data".to_string(), NbtTag::LongArray(longs));

    let mut sec = HashMap::new();
    sec.insert("Y".to_string(), NbtTag::Byte(4));
    sec.insert("block_states".to_string(), NbtTag::Compound(bs));

    let mut root = HashMap::new();
    root.insert("DataVersion".to_string(), NbtTag::Int(5023));
    root.insert("Status".to_string(), NbtTag::String("minecraft:full".to_string()));
    root.insert("sections".to_string(), NbtTag::List(vec![NbtTag::Compound(sec)]));

    let parsed = parse_chunk_from_nbt(&NbtTag::Compound(root)).expect("parse 26.x chunk");
    assert_eq!(parsed.sections[0].get_block(0, 0, 0), "minecraft:grass_block");
    assert_eq!(parsed.sections[0].get_block(1, 0, 0), "minecraft:snow_block");
    assert_eq!(parsed.sections[0].get_block(2, 0, 0), "minecraft:cinnabar");
}

#[test]
fn test_local_worlds_readonly_smoke_if_available() {
    let pool = rayon::ThreadPoolBuilder::new()
        .stack_size(16 * 1024 * 1024)
        .build()
        .unwrap();
    let worlds = discover_local_worlds();
    for w in worlds.iter().take(6) {
        let summary = load_world_summary(std::path::Path::new(&w.path))
            .expect("should load discovered local world summary");
        assert!(!summary.dimensions.is_empty());
        let first_dim = &summary.dimensions[0];
        // Pick r.0.0 if available, otherwise first region
        let [rx, rz] = first_dim
            .regions
            .iter()
            .copied()
            .find(|&[x, z]| x == 0 && z == 0)
            .unwrap_or(first_dim.regions[0]);
        let mca = std::path::Path::new(&first_dim.region_dir).join(format!("r.{rx}.{rz}.mca"));
        let (tile, _) = pool
            .install(|| render_region_file(&mca, rx, rz, RenderSettings::default()))
            .expect("should render real local Minecraft region file");
        assert!(tile.image_data_url.starts_with("data:image/png;base64,"));
        assert!(
            tile.non_empty_chunks > 0,
            "expected non_empty_chunks > 0 for world '{}' region r.{rx}.{rz}.mca",
            w.level_name
        );
    }
}
