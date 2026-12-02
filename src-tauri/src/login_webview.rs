use anyhow::{anyhow, bail, Result};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use url::Url;

pub const LOGIN_WINDOW_LABEL: &str = "roblox-login";

/// Open a clean, isolated (incognito) native WebView2 window to https://www.roblox.com/login
/// for standard user-interactive sign-in (no CAPTCHA bypass or external Chromium download).
pub fn open_roblox_login_window(app: &AppHandle) -> Result<()> {
    if let Some(existing) = app.get_webview_window(LOGIN_WINDOW_LABEL) {
        let _ = existing.set_focus();
        return Ok(());
    }

    let url = Url::parse("https://www.roblox.com/login")?;
    WebviewWindowBuilder::new(app, LOGIN_WINDOW_LABEL, WebviewUrl::External(url))
        .title("Sign in to Roblox — ObsidianRBX")
        .inner_size(520.0, 740.0)
        .center()
        .resizable(true)
        .incognito(true)
        .build()
        .map_err(|e| anyhow!("Failed to open native Roblox login window: {e}"))?;

    Ok(())
}

/// Inspect the interactive login WebView2's cookie store for `.ROBLOSECURITY` and close the window on capture.
pub fn capture_login_cookie(app: &AppHandle, close_on_success: bool) -> Result<String> {
    let win = app
        .get_webview_window(LOGIN_WINDOW_LABEL)
        .ok_or_else(|| anyhow!("Login window is not open"))?;

    let probe_urls = [
        Url::parse("https://www.roblox.com/").unwrap(),
        Url::parse("https://roblox.com/").unwrap(),
    ];

    for probe in &probe_urls {
        if let Ok(cookies) = win.cookies_for_url(probe.clone()) {
            for c in cookies {
                if c.name() == ".ROBLOSECURITY" && !c.value().is_empty() {
                    let token = c.value().to_string();
                    if close_on_success {
                        let _ = win.close();
                    }
                    return Ok(token);
                }
            }
        }
    }

    bail!("NOT_SIGNED_IN_YET")
}

pub fn close_login_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(LOGIN_WINDOW_LABEL) {
        let _ = win.close();
    }
}
