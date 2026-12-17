// 自動更新: 起動時の確認と、更新ダイアログ

import { openUrl } from "@tauri-apps/plugin-opener";
import { api, events, type UpdateInfo, type UpdateProgress } from "../api";
import { errMsg, h, icon } from "./dom";
import { openModal } from "./prod-dialog";
import { emit, isActive, on, store } from "./store";
import { toast } from "./toast";

/** リリース一覧（リリースノートへのリンクに使う） */
export const RELEASES_URL = "https://github.com/r-murakami15/db-tunnel/releases";
/** 起動してから更新を確認するまでの待ち時間（起動直後の処理と重ならないように） */
const STARTUP_CHECK_DELAY_MS = 5000;

let seq = 0;
let dialogOpen = false;

/**
 * 新しい版を確認し、結果を store.update に入れる。
 * 失敗したら reject（起動時の確認では呼び出し側で握りつぶす）
 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const info = await api.checkUpdate();
  store.update = info;
  emit("update");
  return info;
}

/** 起動から少し待って、裏で更新を確認する。見つかればヘッダーに「更新」ボタンが出る */
export function initUpdate(): void {
  window.setTimeout(() => {
    checkForUpdate().catch((e) => console.info("check_update", errMsg(e)));
  }, STARTUP_CHECK_DELAY_MS);
}

export function openReleaseNotes(version: string): void {
  openUrl(`${RELEASES_URL}/tag/v${version}`).catch((e) => toast(errMsg(e), "error"));
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function activeCount(): number {
  return store.targets.filter((t) => isActive(store.runtimes.get(t.id)?.status ?? "idle")).length;
}

const isMac = /Mac/i.test(navigator.userAgent);

/** 更新ダイアログ。info を省略すると store.update を使う */
export function openUpdateDialog(info: UpdateInfo | null = store.update): void {
  if (!info || dialogOpen) return;
  dialogOpen = true;
  const p = `up${++seq}`;

  const date = formatDate(info.date);
  const notesBtn = h("button", { type: "button", class: "link-btn" }, "リリースノートを見る", icon("external", 12));
  notesBtn.addEventListener("click", () => openReleaseNotes(info.version));

  const activeNote = h("p", { class: "note-warn", hidden: true });
  const renderActive = () => {
    const n = activeCount();
    activeNote.hidden = n === 0;
    activeNote.textContent = `接続中のセッションが ${n} 件あります。更新するとすべて切断されます`;
  };
  renderActive();

  const bar = h("progress", { class: "update-progress", max: 100, "aria-labelledby": `${p}-prog` });
  const progText = h("span", { class: "help", id: `${p}-prog`, "aria-live": "polite" });
  const progress = h("div", { class: "update-progress-wrap", hidden: true }, bar, progText);
  const formError = h("div", { class: "form-error", role: "alert", hidden: true });

  const laterBtn = h("button", { type: "button", class: "btn btn-lg" }, "あとで");
  const installBtn = h(
    "button",
    { type: "button", class: "btn btn-lg btn-primary", autofocus: true },
    icon("download"),
    "更新して再起動",
  );

  const dialog = h(
    "dialog",
    { class: "modal modal-update", "aria-labelledby": `${p}-title`, "aria-describedby": `${p}-desc` },
    h("div", { class: "dialog-head" }, h("h1", { id: `${p}-title` }, "アップデート")),
    h(
      "div",
      { class: "dialog-form" },
      formError,
      h(
        "div",
        { class: "kv-grid kv-grid-narrow" },
        h("span", { class: "label" }, "更新後"),
        h("span", { class: "mono strong" }, `v${info.version}`),
        h("span", { class: "label" }, "現在"),
        h("span", { class: "mono" }, `v${info.currentVersion}`),
        date ? h("span", { class: "label" }, "公開日") : null,
        date ? h("span", { class: "mono" }, date) : null,
      ),
      h("div", null, notesBtn),
      h(
        "p",
        { class: "body-text", id: `${p}-desc` },
        "更新ファイルをダウンロードしたあと、接続をすべて停止してインストールし、アプリを再起動します。",
      ),
      isMac
        ? h(
            "p",
            { class: "help" },
            "再起動後に「キーチェーンへのアクセスを許可しますか」と表示されたら「常に許可」を押してください。",
          )
        : null,
      activeNote,
      progress,
    ),
    h("div", { class: "dialog-foot dialog-foot-end" }, h("div", { class: "dialog-actions" }, laterBtn, installBtn)),
  );

  let busy = false;
  const setBusy = (b: boolean) => {
    busy = b;
    laterBtn.disabled = b;
    installBtn.disabled = b;
  };

  const onProgress = (pr: UpdateProgress) => {
    progress.hidden = false;
    if (pr.phase === "installing") {
      bar.removeAttribute("value"); // 進み具合の分からない表示にする
      progText.textContent = "インストールしています。まもなくアプリが再起動します…";
      return;
    }
    if (pr.total) {
      bar.value = Math.min(100, Math.round((pr.downloaded / pr.total) * 100));
      progText.textContent = `ダウンロードしています… ${formatBytes(pr.downloaded)} / ${formatBytes(pr.total)}`;
    } else {
      bar.removeAttribute("value");
      progText.textContent = `ダウンロードしています… ${formatBytes(pr.downloaded)}`;
    }
  };
  const unlisten = events.onUpdateProgress(onProgress);
  const unsubs = [on("runtime", renderActive), on("targets", renderActive)];

  installBtn.addEventListener("click", async () => {
    if (busy) return;
    formError.hidden = true;
    setBusy(true);
    progress.hidden = false;
    bar.removeAttribute("value");
    progText.textContent = "ダウンロードを開始しています…";
    try {
      // 成功するとアプリが再起動するので、ここには戻らない
      await api.installUpdate();
    } catch (e) {
      progress.hidden = true;
      formError.textContent = errMsg(e);
      formError.hidden = false;
      installBtn.textContent = "";
      installBtn.append(icon("retry"), "もう一度試す");
      setBusy(false);
    }
  });
  laterBtn.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (ev) => {
    if (busy) ev.preventDefault();
  });
  dialog.addEventListener("close", () => {
    dialogOpen = false;
    unsubs.forEach((u) => u());
    void unlisten.then((u) => u()).catch(() => {});
  });

  openModal(dialog);
  installBtn.focus();
}
