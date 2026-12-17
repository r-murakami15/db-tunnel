// メイン画面のヘッダー（アプリ名・前提ツールの状態・設定ボタン）

import { openUrl } from "@tauri-apps/plugin-opener";
import type { ToolStatus } from "../api";
import { errMsg, h, icon, replaceChildren } from "./dom";
import { on, showView, store } from "./store";
import { dragRegion } from "./titlebar";
import { toast } from "./toast";
import { openUpdateDialog } from "./update";

export const INSTALL_URL = {
  aws: "https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html",
  plugin: "https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html",
};

export function openDocs(url: string): void {
  openUrl(url).catch((e) => toast(errMsg(e), "error"));
}

/** インストール手順へのリンク（外部ブラウザで開く） */
export function installLink(url: string, label = "インストール手順"): HTMLButtonElement {
  const b = h("button", { type: "button", class: "link-btn" }, label, icon("external", 12));
  b.addEventListener("click", () => openDocs(url));
  return b;
}

const pillsEl = h("div", { class: "pills", "aria-live": "polite" });

function pill(name: string, tool: ToolStatus, url: string): HTMLElement {
  if (tool.found) {
    return h(
      "span",
      { class: "pill pill-ok", title: tool.path ?? "" },
      icon("check", 12, 3),
      tool.version ? `${name} ${tool.version}` : name,
    );
  }
  return h(
    "span",
    { class: "pill pill-bad", title: tool.error ?? "" },
    icon("warn", 12, 2.5),
    `${name} が見つかりません`,
    installLink(url),
  );
}

function render(): void {
  const p = store.prereq;
  if (!p) {
    replaceChildren(pillsEl, h("span", { class: "pill pill-wait" }, "前提ツールを確認しています…"));
    return;
  }
  replaceChildren(
    pillsEl,
    pill("AWS CLI", p.awsCli, INSTALL_URL.aws),
    pill("Session Manager Plugin", p.sessionManagerPlugin, INSTALL_URL.plugin),
  );
}

// 新しい版が見つかったときだけ出す
const updateBtn = h("button", { type: "button", class: "btn btn-update", hidden: true });
updateBtn.addEventListener("click", () => openUpdateDialog());

function renderUpdate(): void {
  const u = store.update;
  updateBtn.hidden = !u;
  if (u) replaceChildren(updateBtn, icon("download"), `v${u.version} に更新`);
}

const settingsBtn = h("button", { type: "button", class: "btn" }, icon("gear"), "設定");
settingsBtn.addEventListener("click", () => showView("settings"));

export const headerEl = dragRegion(
  h(
    "header",
    { class: "app-header" },
    h(
      "div",
      { class: "brand" },
      h("span", { class: "brand-name" }, "DB Tunnel"),
    ),
    pillsEl,
    h("div", { class: "header-actions" }, updateBtn, settingsBtn),
  ),
);

export function initHeader(): void {
  on("prereq", render);
  on("update", renderUpdate);
  render();
  renderUpdate();
}

export function focusSettingsButton(): void {
  settingsBtn.focus();
}
