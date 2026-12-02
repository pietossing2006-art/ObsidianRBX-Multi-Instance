use flate2::write::GzEncoder;
use flate2::Compression;
use sha2::{Digest, Sha256};
use std::env;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

fn compress_binary(src: &Path, out_path: &Path, label: &str) -> (String, usize, usize) {
    println!("cargo:rerun-if-changed={}", src.display());
    let raw_bytes = fs::read(src).unwrap_or_else(|e| {
        panic!("Failed to read compiled {label} at {}: {e}", src.display())
    });
    let sha256_hex = hex::encode(Sha256::digest(&raw_bytes));
    let raw_size = raw_bytes.len();

    let mut encoder = GzEncoder::new(Vec::new(), Compression::best());
    encoder
        .write_all(&raw_bytes)
        .expect("Failed to compress binary");
    let compressed = encoder.finish().expect("Failed to finish gzip compression");
    let gz_size = compressed.len();

    fs::write(out_path, &compressed).expect("Failed to write compressed payload to OUT_DIR");
    (sha256_hex, raw_size, gz_size)
}

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let repo_root = manifest_dir.join("..").join("..");
    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());

    let app_bin = repo_root
        .join("src-tauri")
        .join("target")
        .join("release")
        .join("obsidian-rbx.exe");
    let cli_bin = repo_root
        .join("cli")
        .join("target")
        .join("release")
        .join("obsidian-cli.exe");
    let guard_dll = repo_root
        .join("native-guard")
        .join("target")
        .join("release")
        .join("obsidian_guard.dll");

    let (app_sha, app_raw, app_gz) = compress_binary(
        &app_bin,
        &out_dir.join("obsidian-rbx.exe.gz"),
        "ObsidianRBX main executable",
    );
    let (cli_sha, cli_raw, cli_gz) = compress_binary(
        &cli_bin,
        &out_dir.join("obsidian-cli.exe.gz"),
        "obsidian-cli companion tool",
    );
    let (dll_sha, dll_raw, dll_gz) = compress_binary(
        &guard_dll,
        &out_dir.join("obsidian_guard.dll.gz"),
        "obsidian_guard native Win32 DLL",
    );

    // Copy official app icons into OUT_DIR so installer deploys real resources/
    let icons_dir = repo_root.join("src-tauri").join("icons");
    for (src_name, dst_name) in [
        ("icon.ico", "icon.ico"),
        ("icon.png", "logo.png"),
        ("32x32.png", "icon-32.png"),
        ("128x128.png", "icon-128.png"),
    ] {
        let src = icons_dir.join(src_name);
        println!("cargo:rerun-if-changed={}", src.display());
        fs::copy(&src, out_dir.join(dst_name))
            .unwrap_or_else(|e| panic!("Failed to copy {src_name}: {e}"));
    }

    let total_raw = app_raw + cli_raw + dll_raw;
    let total_gz = app_gz + cli_gz + dll_gz;

    println!("cargo:rustc-env=OBSIDIAN_PAYLOAD_SHA256={app_sha}");
    println!("cargo:rustc-env=OBSIDIAN_CLI_SHA256={cli_sha}");
    println!("cargo:rustc-env=OBSIDIAN_DLL_SHA256={dll_sha}");
    println!("cargo:rustc-env=OBSIDIAN_PAYLOAD_RAW_SIZE={total_raw}");
    println!("cargo:rustc-env=OBSIDIAN_PAYLOAD_GZ_SIZE={total_gz}");

    tauri_build::build();
}
