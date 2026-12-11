Waystone
========

I love [uNmINeD](https://unmined.net/) but wanted a place to keep notes and drop pins for my various bases/shelters, so I asked Cursor (Gemini 4 Carbon - Medium) to create this.

It's very much a "vibe coded" app without any pretensions of AIDLC or anything like that. I just wanted a basic tool to help me remember what I was doing as I sometimes go weeks or months without playing.

Dev Mode
--------

Fire it up with hot reloading:

    $ npm run tauri dev
	
Build
-----

     $ npm run tauri build


# Run the Rust test suite (NBT, 1.12–26.x chunks, Y-slicer, Nether roof cutaway & sidecar JSON)

    $ cargo test --manifest-path src-tauri/Cargo.toml

