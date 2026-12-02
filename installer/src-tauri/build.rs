use flate2::write::GzEncoder;
use flate2::Compression;
use sha2::{Digest, Sha256};
use std::env;
use std::fs;
use std::io::Write;
use std::path::PathBuf;

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let payload_path = manifest_dir
        .join("..")
        .join("..")
        .join("src-tauri")
        .join("target")
        .join("release")
        .join("obsidian-rbx.exe");

    println!("cargo:rerun-if-changed={}", payload_path.display());

    let raw_bytes = fs::read(&payload_path).unwrap_or_else(|e| {
        panic!(
            "Failed to read compiled ObsidianRBX payload at {}: {e}\nBuild the main app release binary first!",
            payload_path.display()
        )
    });

    let sha256_hex = hex::encode(Sha256::digest(&raw_bytes));
    let raw_size = raw_bytes.len();

    let mut encoder = GzEncoder::new(Vec::new(), Compression::best());
    encoder
        .write_all(&raw_bytes)
        .expect("Failed to compress payload");
    let compressed = encoder.finish().expect("Failed to finish gzip compression");
    let gz_size = compressed.len();

    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let out_payload = out_dir.join("obsidian-rbx.exe.gz");
    fs::write(&out_payload, &compressed).expect("Failed to write compressed payload to OUT_DIR");

    // Copy official app icons into OUT_DIR so the installer deploys real resources/
    let icons_dir = manifest_dir.join("..").join("..").join("src-tauri").join("icons");
    let ico_src = icons_dir.join("icon.ico");
    let png_src = icons_dir.join("icon.png");
    println!("cargo:rerun-if-changed={}", ico_src.display());
    println!("cargo:rerun-if-changed={}", png_src.display());
    fs::copy(&ico_src, out_dir.join("icon.ico")).expect("Failed to copy icon.ico to OUT_DIR");
    fs::copy(&png_src, out_dir.join("logo.png")).expect("Failed to copy icon.png to OUT_DIR");

    println!("cargo:rustc-env=OBSIDIAN_PAYLOAD_SHA256={sha256_hex}");
    println!("cargo:rustc-env=OBSIDIAN_PAYLOAD_RAW_SIZE={raw_size}");
    println!("cargo:rustc-env=OBSIDIAN_PAYLOAD_GZ_SIZE={gz_size}");

    tauri_build::build();
}
