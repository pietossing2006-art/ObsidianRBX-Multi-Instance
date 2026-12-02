use crate::commands::AppState;
use crate::crypto::sha256_hex;
use crate::models::{LaunchRequest, LocalApiConfig, LocalApiStatus};
use anyhow::{anyhow, Result};
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, patch, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::json;
use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::sync::oneshot;

pub struct LocalApiHandle {
    shutdown_tx: Option<oneshot::Sender<()>>,
    bind_address: String,
    running: bool,
}

impl LocalApiHandle {
    pub fn new() -> Self {
        Self {
            shutdown_tx: None,
            bind_address: "127.0.0.1:7963".to_string(),
            running: false,
        }
    }

    pub fn stop(&mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        self.running = false;
    }

    pub fn status(&self, config: LocalApiConfig) -> LocalApiStatus {
        LocalApiStatus {
            running: self.running,
            bind_address: self.bind_address.clone(),
            config,
        }
    }

    pub async fn start(&mut self, state: Arc<AppState>, port: u16) -> Result<String> {
        self.stop();
        let addr = SocketAddr::from(([127, 0, 0, 1], port));
        let listener = tokio::net::TcpListener::bind(addr)
            .await
            .map_err(|e| anyhow!("Failed to bind localhost REST API on 127.0.0.1:{port}: {e}"))?;

        let (tx, rx) = oneshot::channel::<()>();
        let router = Router::new()
            .route("/api/v1/health", get(health_handler))
            .route("/api/v1/accounts", get(list_accounts_handler))
            .route("/api/v1/accounts/{id}/launch", post(launch_account_handler))
            .route("/api/v1/accounts/{id}", patch(patch_account_handler))
            .route("/api/v1/accounts/{id}/cookie", get(get_cookie_handler))
            .route("/api/v1/instances", get(list_instances_handler))
            .with_state(state);

        let bind_str = format!("127.0.0.1:{port}");
        self.bind_address = bind_str.clone();
        self.shutdown_tx = Some(tx);
        self.running = true;

        tokio::spawn(async move {
            let _ = axum::serve(listener, router)
                .with_graceful_shutdown(async {
                    let _ = rx.await;
                })
                .await;
        });

        Ok(bind_str)
    }
}

fn verify_bearer(headers: &HeaderMap, config: &LocalApiConfig) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    let expected_hash = match &config.token_sha256 {
        Some(h) if !h.is_empty() => h,
        _ => {
            return Err((
                StatusCode::UNAUTHORIZED,
                Json(json!({ "ok": false, "error": "API Bearer token is not configured in ObsidianRBX Settings" })),
            ));
        }
    };

    let auth = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");

    let Some(token) = auth.strip_prefix("Bearer ").map(str::trim) else {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "ok": false, "error": "Missing Authorization: Bearer <token> header" })),
        ));
    };

    let provided_hash = sha256_hex(token);
    // Constant-time byte equality check
    if provided_hash.len() != expected_hash.len()
        || provided_hash
            .bytes()
            .zip(expected_hash.bytes())
            .fold(0u8, |acc, (a, b)| acc | (a ^ b))
            != 0
    {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "ok": false, "error": "Invalid API Bearer token" })),
        ));
    }
    Ok(())
}

async fn health_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let status = state.vault.lock().await.status();
    Json(json!({
        "ok": true,
        "app": "ObsidianRBX",
        "version": env!("CARGO_PKG_VERSION"),
        "vaultUnlocked": status.unlocked,
        "accountCount": status.account_count
    }))
}

#[derive(Deserialize)]
struct AccountsQuery {
    group: Option<String>,
}

async fn list_accounts_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(q): Query<AccountsQuery>,
) -> impl IntoResponse {
    let vault = state.vault.lock().await;
    let cfg = vault.settings().local_api;
    if let Err(err) = verify_bearer(&headers, &cfg) {
        return err;
    }
    if !cfg.allow_get_accounts {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "ok": false, "error": "Permission `allowGetAccounts` is disabled" })),
        );
    }
    match vault.account_views() {
        Ok(mut views) => {
            if let Some(grp) = q.group.filter(|g| !g.is_empty()) {
                views.retain(|a| a.group.eq_ignore_ascii_case(&grp));
            }
            (StatusCode::OK, Json(json!({ "ok": true, "accounts": views })))
        }
        Err(e) => (
            StatusCode::LOCKED,
            Json(json!({ "ok": false, "error": e.to_string() })),
        ),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApiLaunchBody {
    place_id: Option<i64>,
    job_id: Option<String>,
    vip_link: Option<String>,
    follow_username: Option<String>,
    #[serde(default)]
    shuffle_server: bool,
    #[serde(default)]
    shuffle_lowest: bool,
}

async fn launch_account_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<ApiLaunchBody>,
) -> impl IntoResponse {
    let cfg = {
        let vault = state.vault.lock().await;
        vault.settings().local_api
    };
    if let Err(err) = verify_bearer(&headers, &cfg) {
        return err;
    }
    if !cfg.allow_launch_account {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "ok": false, "error": "Permission `allowLaunchAccount` is disabled" })),
        );
    }

    let req = LaunchRequest {
        account_ids: vec![id],
        place_id: body.place_id,
        job_id: body.job_id,
        vip_link: body.vip_link,
        follow_username: body.follow_username,
        shuffle_server: body.shuffle_server,
        shuffle_lowest: body.shuffle_lowest,
    };

    match crate::commands::execute_launch(&state, req).await {
        Ok(outcomes) => {
            let ok = outcomes.first().map(|o| o.success).unwrap_or(false);
            let status = if ok { StatusCode::OK } else { StatusCode::BAD_REQUEST };
            (status, Json(json!({ "ok": ok, "outcomes": outcomes })))
        }
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": e })),
        ),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApiPatchBody {
    alias: Option<String>,
    description: Option<String>,
    group: Option<String>,
    tags: Option<Vec<String>>,
    max_fps: Option<Option<u32>>,
    fields: Option<BTreeMap<String, String>>,
}

async fn patch_account_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<ApiPatchBody>,
) -> impl IntoResponse {
    let mut vault = state.vault.lock().await;
    let cfg = vault.settings().local_api;
    if let Err(err) = verify_bearer(&headers, &cfg) {
        return err;
    }
    if !cfg.allow_account_editing {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "ok": false, "error": "Permission `allowAccountEditing` is disabled" })),
        );
    }
    let resolved_id = match vault.get_account(&id) {
        Ok(acc) => acc.id,
        Err(e) => {
            return (
                StatusCode::NOT_FOUND,
                Json(json!({ "ok": false, "error": e.to_string() })),
            )
        }
    };
    match vault.update_account_metadata(
        &resolved_id,
        body.alias,
        body.description,
        body.group,
        body.tags,
        body.max_fps,
        body.fields,
    ) {
        Ok(view) => (StatusCode::OK, Json(json!({ "ok": true, "account": view }))),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "ok": false, "error": e.to_string() })),
        ),
    }
}

async fn get_cookie_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let vault = state.vault.lock().await;
    let cfg = vault.settings().local_api;
    if let Err(err) = verify_bearer(&headers, &cfg) {
        return err;
    }
    if !cfg.allow_get_cookie {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "ok": false, "error": "Permission `allowGetCookie` is disabled" })),
        );
    }
    match vault.get_account(&id) {
        Ok(acc) => (
            StatusCode::OK,
            Json(json!({ "ok": true, "username": acc.username, "cookie": acc.security_token })),
        ),
        Err(e) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "ok": false, "error": e.to_string() })),
        ),
    }
}

async fn list_instances_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let (cfg, accounts) = {
        let vault = state.vault.lock().await;
        (
            vault.settings().local_api,
            vault.accounts_cloned().unwrap_or_default(),
        )
    };
    if let Err(err) = verify_bearer(&headers, &cfg) {
        return err;
    }
    let instances = tokio::task::spawn_blocking(move || crate::win32::list_roblox_instances(&accounts))
        .await
        .unwrap_or_default();
    (StatusCode::OK, Json(json!({ "ok": true, "instances": instances })))
}
