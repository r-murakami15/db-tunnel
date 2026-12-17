# 8. ビルドと配布

[目次に戻る](README.md)

GitHub Actionsでタグを打つとWindows版とMac版をビルドし、インストーラーをリリースに添付する。コード署名はしない。

## 8.1 成果物

| OS | 形式 | 内容 |
| --- | --- | --- |
| Windows | NSISインストーラー（`*_x64-setup.exe`） | ユーザー単位インストール（管理者権限不要）。WebView2がなければ自動で入れる。スタートメニュー登録とアンインストーラー付き |
| Mac | `.dmg`（Universal: Apple Silicon + Intel） | `.app` をアプリケーションフォルダへドラッグ |

## 8.2 CI

- トリガー: `v*` 形式のタグ（例: `v1.0.0`）。バージョンは `tauri.conf.json` と `Cargo.toml` で揃える。
- ジョブ: `windows-latest` と `macos-latest` のマトリクスで `tauri-apps/tauri-action` を実行する。Macは `--target universal-apple-darwin` でビルドする。
- Mac向けのウィンドウ設定は `src-tauri/tauri.macos.conf.json` で上書きする（タイトルバーを透明にするため）。設定のマージでは `windows` 配列がまるごと置き換わるので、ウィンドウのサイズなどを変えるときは `tauri.conf.json` と両方を直す。ビルド時のターゲットで選ばれるので、`scripts/build-mac.sh` のクロスビルドでも反映される。
- プルリクエストでは `cargo fmt --check`、`cargo clippy`、`cargo test`、フロントエンドの型チェックを実行する。

## 8.3 アップデート

Tauriのアップデーター機能（`tauri-plugin-updater`）で自動更新する。確認とインストールはRust側で行い、画面にはコマンド（`check_update` / `install_update`）だけを公開する。

### 更新の確認

- 起動から5秒後に裏で確認する。新しい版があれば、ヘッダーに「v<版> に更新」ボタンを出す。確認に失敗しても画面には出さない（オフラインなどで毎回エラーを出さないため）。
- 設定画面の「アップデート」カードの「更新を確認」で手動でも確認できる。こちらは失敗した理由を表示する。
- 版の比較はセマンティックバージョニングで、今の版より新しいときだけ更新を出す。

### 更新の流れ

1. 「更新して再起動」を押すと、更新ファイルをダウンロードする（ダウンロード中も接続は使える）。
2. ダウンロードが終わったら、接続中のセッションをすべて停止する。
3. 署名を検証してインストールし、アプリを再起動する。Windowsではインストーラー（進み具合だけを表示する passive モード）が動き、アプリはいったん終了する。Macでは `.app` を置き換えて再起動する。

### 置き場所と署名

- 更新情報（`latest.json`）と更新ファイルは GitHub Releases に置く。アプリは `https://github.com/r-murakami15/db-tunnel/releases/latest/download/latest.json` を見る。リポジトリが公開されているので認証はいらない。下書きのリリースは対象にならず、公開した時点で利用者に届く。
- リリースのワークフロー（`tauri-action`）が、更新ファイル・署名（`.sig`）・`latest.json` を作ってリリースに添付する（`bundle.createUpdaterArtifacts`、`includeUpdaterJson`）。
- 更新ファイルにはアップデーター用の署名（OSのコード署名とは別物で、無料で作れる鍵）を付け、アプリに埋め込んだ公開鍵（`tauri.conf.json` の `plugins.updater.pubkey`）で検証する。署名が合わない更新はインストールしない。
- 秘密鍵とそのパスワードは、GitHubのSecrets（`TAURI_SIGNING_PRIVATE_KEY`、`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）に置く。今の鍵（2026-12-17 作成）はパスワードなしなので、`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` は登録しない（ワークフローでは空文字になる）。秘密鍵を失うと以後の更新を配れなくなる（利用者が手動で入れ直す必要がある）ため、Secretsとは別に安全な場所へ保管する。
- 公開鍵が空のビルド（鍵を設定する前のもの）では自動更新を無効にし、アプリはそのまま使える。設定画面の「更新を確認」にはその旨を表示する。

### 鍵の作り方（初回のみ）

```bash
docker compose run --rm dev bash -c 'npx tauri signer generate -w /work/.signing/db-tunnel.key'
```

パスワードを聞かれるので決めて入力する。`.signing/`（Gitの管理外）に秘密鍵 `db-tunnel.key` と公開鍵 `db-tunnel.key.pub` ができる。

1. 秘密鍵ファイルの中身を Secrets の `TAURI_SIGNING_PRIVATE_KEY` に、パスワードを `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` に登録する。
2. 公開鍵ファイルの中身を `tauri.conf.json` の `plugins.updater.pubkey` に書く。
3. 秘密鍵とパスワードをパスワードマネージャーなど安全な場所に保管し、`.signing/` は消す。

### 注意

- 自動更新が効くのは、この機能を含む版（v0.0.3 以降）を入れた後から。v0.0.2 以前の利用者は一度だけ手動で入れ替える。
- Macでは署名していないため、更新後の初回起動でキーチェーンの確認が出る（[4.4](03-security.md#44-macで署名しないことの影響)）。更新ダイアログでも案内する。

## 8.4 初回インストール手順（利用者向け手順書に記載）

### Windows

1. `*_x64-setup.exe` を実行する。
2. 「WindowsによってPCが保護されました」と出たら、「詳細情報」→「実行」を押す。
3. AWS CLIとSession Manager Pluginが未導入なら、アプリの案内に従って入れる。

### Mac

1. `.dmg` を開き、アプリをアプリケーションフォルダへドラッグする。
2. アプリを開くと「開けません」と表示されるので、「完了」で閉じる。
3. 「システム設定」→「プライバシーとセキュリティ」を開き、下部の「このまま開く」を押してパスワードを入力する（macOS 15以降は右クリックの「開く」では回避できない）。
4. 初回とアップデート後に「キーチェーンへのアクセスを許可しますか」と出たら、「常に許可」を押す。

ターミナルに慣れた人向けには、手順2〜3の代わりに `xattr -dr com.apple.quarantine "/Applications/DB Tunnel.app"` も案内する。

キーチェーンの確認が出る理由は [4.4 Macで署名しないことの影響](03-security.md#44-macで署名しないことの影響) を参照。
