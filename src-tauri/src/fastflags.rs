use crate::models::{Account, AppSettings, FastFlagsState};
use crate::win32::detect_roblox_version_dir;
use anyhow::{anyhow, bail, Context, Result};
use serde_json::{Map, Value};
use std::fs;
use std::path::PathBuf;

pub fn get_client_settings_path() -> Option<(PathBuf, PathBuf)> {
    let version_dir = detect_roblox_version_dir()?;
    let settings_file = version_dir
        .join("ClientSettings")
        .join("ClientAppSettings.json");
    Some((version_dir, settings_file))
}

pub fn inspect_fast_flags(settings: &AppSettings) -> FastFlagsState {
    let (roblox_version_dir, settings_file_path, current_file_json) =
        match get_client_settings_path() {
            Some((dir, file)) => {
                let current = fs::read_to_string(&file).ok();
                (
                    Some(dir.to_string_lossy().to_string()),
                    Some(file.to_string_lossy().to_string()),
                    current,
                )
            }
            None => (None, None, None),
        };

    FastFlagsState {
        roblox_version_dir,
        settings_file_path,
        unlock_fps: settings.unlock_fps,
        max_fps: settings.max_fps,
        custom_flags_json: settings.custom_fast_flags.clone(),
        current_file_json,
    }
}

/// Apply global FastFlags + FPS cap (and optional per-account FPS override) into Roblox's `ClientAppSettings.json`.
pub fn apply_fast_flags(settings: &AppSettings, account: Option<&Account>) -> Result<String> {
    let Some((_, settings_file)) = get_client_settings_path() else {
        bail!("Roblox Player installation directory (`version-*`) not found");
    };

    let existing_raw = fs::read_to_string(&settings_file).ok();
    let custom_trimmed = settings.custom_fast_flags.trim();
    let mut merged: Map<String, Value> = if !custom_trimmed.is_empty() && custom_trimmed != "{}" {
        let parsed: Value = serde_json::from_str(custom_trimmed)
            .context("Custom FastFlags must be a valid JSON object")?;
        parsed
            .as_object()
            .cloned()
            .ok_or_else(|| anyhow!("Custom FastFlags root must be a JSON object (`{{ ... }}`)"))?
    } else if let Some(ref raw) = existing_raw {
        serde_json::from_str::<Value>(raw)
            .ok()
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default()
    } else {
        Map::new()
    };

    let effective_fps = account
        .and_then(|a| a.max_fps)
        .or_else(|| if settings.unlock_fps { Some(settings.max_fps) } else { None });

    if let Some(fps) = effective_fps {
        let clamped = fps.clamp(15, 2400);
        merged.insert(
            "DFIntTaskSchedulerTargetFps".to_string(),
            Value::Number(clamped.into()),
        );
    }

    let formatted = serde_json::to_string_pretty(&Value::Object(merged))?;
    if existing_raw.as_deref() == Some(formatted.as_str()) {
        return Ok(formatted);
    }

    if let Some(parent) = settings_file.parent() {
        if !parent.exists() {
            fs::create_dir_all(parent).context("Failed to create ClientSettings directory")?;
        }
    }

    fs::write(&settings_file, &formatted).context("Failed to write ClientAppSettings.json")?;
    Ok(formatted)
}

/// Remove `ClientAppSettings.json` to restore Roblox default flags.
pub fn reset_fast_flags_file() -> Result<()> {
    if let Some((_, settings_file)) = get_client_settings_path() {
        if settings_file.exists() {
            fs::remove_file(&settings_file).context("Failed to delete ClientAppSettings.json")?;
        }
    }
    Ok(())
}
