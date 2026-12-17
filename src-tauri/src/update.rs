//! 自動更新（tauri-plugin-updater）。
//!
//! 更新情報（latest.json）と更新ファイルは GitHub Releases に置く（tauri.conf.json の
//! `plugins.updater.endpoints`）。更新ファイルの署名は tauri.conf.json の公開鍵で検証する。
//! 公開鍵が空のビルドでは自動更新を無効にする（プラグインを登録しない）。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Config, Emitter};
use tauri_plugin_updater::{Update, UpdaterExt};
use time::format_description::well_known::Rfc3339;

use crate::connection::ConnectionManager;
use crate::model::{UpdateInfo, UpdatePhase, UpdateProgress};

/// 進み具合のイベントを送る間隔（バイト）。細かすぎると画面の描き直しが増える
const PROGRESS_STEP: u64 = 256 * 1024;

pub const DISABLED_MESSAGE: &str =
    "このビルドでは自動更新を使えません（更新用の公開鍵が設定されていません）";

/// tauri.conf.json の `plugins.updater.pubkey` が設定されているか
pub fn is_configured(config: &Config) -> bool {
    config
        .plugins
        .0
        .get("updater")
        .and_then(|v| v.get("pubkey"))
        .and_then(|v| v.as_str())
        .is_some_and(|s| !s.trim().is_empty())
}

pub struct UpdateState {
    enabled: bool,
    /// 直前の check_update で見つかった版（install_update で使う）
    pending: Mutex<Option<Update>>,
    installing: AtomicBool,
}

impl UpdateState {
    pub fn new(enabled: bool) -> Self {
        UpdateState {
            enabled,
            pending: Mutex::new(None),
            installing: AtomicBool::new(false),
        }
    }

    fn set_pending(&self, update: Option<Update>) {
        *self.pending.lock().unwrap_or_else(|e| e.into_inner()) = update;
    }

    fn pending(&self) -> Option<Update> {
        self.pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }
}

fn info_of(u: &Update) -> UpdateInfo {
    UpdateInfo {
        version: u.version.clone(),
        current_version: u.current_version.clone(),
        date: u.date.and_then(|d| d.format(&Rfc3339).ok()),
    }
}

async fn fetch(app: &AppHandle, state: &UpdateState) -> Result<Option<Update>, String> {
    if !state.enabled {
        return Err(DISABLED_MESSAGE.to_string());
    }
    let updater = app
        .updater()
        .map_err(|e| format!("更新を確認できませんでした（{e}）"))?;
    let update = updater.check().await.map_err(|e| {
        format!("更新を確認できませんでした。ネットワークを確認してください（{e}）")
    })?;
    state.set_pending(update.clone());
    Ok(update)
}

/// 新しい版があれば、その情報を返す
pub async fn check(app: &AppHandle, state: &UpdateState) -> Result<Option<UpdateInfo>, String> {
    Ok(fetch(app, state).await?.as_ref().map(info_of))
}

/// 新しい版をダウンロードし、接続をすべて止めてからインストールして再起動する。
/// Windows ではインストーラーを起動した時点でアプリが終了する
pub async fn install(
    app: &AppHandle,
    state: &UpdateState,
    conn: &ConnectionManager,
) -> Result<(), String> {
    if state.installing.swap(true, Ordering::SeqCst) {
        return Err("更新は実行中です".to_string());
    }
    let result = install_inner(app, state, conn).await;
    state.installing.store(false, Ordering::SeqCst);
    result
}

async fn install_inner(
    app: &AppHandle,
    state: &UpdateState,
    conn: &ConnectionManager,
) -> Result<(), String> {
    let update = match state.pending() {
        Some(u) => u,
        None => fetch(app, state)
            .await?
            .ok_or_else(|| "新しいバージョンはありません".to_string())?,
    };

    let emit = |phase, downloaded, total| {
        let _ = app.emit(
            "update-progress",
            UpdateProgress {
                phase,
                downloaded,
                total,
            },
        );
    };
    emit(UpdatePhase::Downloading, 0, None);
    let mut downloaded: u64 = 0;
    let mut last_sent: u64 = 0;
    let bytes = update
        .download(
            |chunk, total| {
                downloaded += chunk as u64;
                if downloaded - last_sent >= PROGRESS_STEP || Some(downloaded) == total {
                    last_sent = downloaded;
                    emit(UpdatePhase::Downloading, downloaded, total);
                }
            },
            || {},
        )
        .await
        .map_err(|e| format!("更新ファイルをダウンロードできませんでした（{e}）"))?;

    // ここから先は接続を切る。ダウンロードが終わるまでは接続を使い続けられる
    let total = bytes.len() as u64;
    emit(UpdatePhase::Installing, total, Some(total));
    conn.disconnect_all().await;
    update
        .install(&bytes)
        .map_err(|e| format!("更新をインストールできませんでした（{e}）。接続は停止しました"))?;
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(plugins: serde_json::Value) -> Config {
        serde_json::from_value(serde_json::json!({
            "identifier": "jp.example.test",
            "plugins": plugins,
        }))
        .unwrap()
    }

    #[test]
    fn enabled_only_with_pubkey() {
        assert!(!is_configured(&config(serde_json::json!({}))));
        assert!(!is_configured(&config(
            serde_json::json!({"updater": {"pubkey": "", "endpoints": []}})
        )));
        assert!(!is_configured(&config(
            serde_json::json!({"updater": {"pubkey": "  "}})
        )));
        assert!(is_configured(&config(
            serde_json::json!({"updater": {"pubkey": "dW50cnVzdGVk", "endpoints": []}})
        )));
    }

    #[test]
    fn app_config_points_to_github_releases() {
        // tauri.conf.json の更新情報の取得先が GitHub Releases の latest.json であること
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let endpoints = conf["plugins"]["updater"]["endpoints"].as_array().unwrap();
        assert_eq!(
            endpoints[0],
            "https://github.com/r-murakami15/db-tunnel/releases/latest/download/latest.json"
        );
    }
}
