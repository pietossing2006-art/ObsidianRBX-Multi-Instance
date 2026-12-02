use anyhow::{anyhow, bail, Result};
use tauri::{webview::Cookie, AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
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
        .title("Sign in to Roblox - ObsidianRBX")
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

/// Open a dedicated, isolated (incognito) WebView2 window pre-authenticated with the selected
/// account's `.ROBLOSECURITY` cookie so the user can browse Roblox (Home, Trades, Transactions,
/// Profile, Catalog, Groups) without signing out of their main browser.
pub fn open_signed_in_account_browser(
    app: &AppHandle,
    account_id: &str,
    username: &str,
    cookie_token: &str,
    target_url: &str,
) -> Result<()> {
    let parsed_target = Url::parse(target_url).unwrap_or_else(|_| {
        Url::parse("https://www.roblox.com/home").unwrap()
    });
    if parsed_target.scheme() != "https"
        || !parsed_target
            .host_str()
            .map(|h| h == "roblox.com" || h.ends_with(".roblox.com"))
            .unwrap_or(false)
    {
        bail!("Account browser only navigates to official *.roblox.com HTTPS pages");
    }

    let safe_id: String = account_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(12)
        .collect();
    let label = format!("acct-browser-{safe_id}");

    let clean_cookie = cookie_token
        .trim()
        .trim_start_matches(".ROBLOSECURITY=")
        .to_string();
    if clean_cookie.is_empty() {
        bail!("Selected account has no stored cookie");
    }

    let make_cookie = || {
        Cookie::build((".ROBLOSECURITY", clean_cookie.clone()))
            .domain(".roblox.com")
            .path("/")
            .secure(true)
            .http_only(true)
            .build()
    };

    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.set_cookie(make_cookie());
        let _ = existing.navigate(parsed_target);
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    let bootstrap_url = Url::parse("https://www.roblox.com/favicon.ico")?;
    let win = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(bootstrap_url))
        .title(&format!("@{username} - Roblox Browser (ObsidianRBX)"))
        .inner_size(1180.0, 780.0)
        .center()
        .resizable(true)
        .incognito(true)
        .build()
        .map_err(|e| anyhow!("Failed to open isolated account browser: {e}"))?;

    // Inject HttpOnly .ROBLOSECURITY cookie into the isolated WebView2 profile and navigate
    win.set_cookie(make_cookie())
        .map_err(|e| anyhow!("Failed to attach account session cookie to WebView2: {e}"))?;
    win.navigate(parsed_target)
        .map_err(|e| anyhow!("Failed to navigate account browser: {e}"))?;

    Ok(())
}
