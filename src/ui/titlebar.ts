// Macのタイトルバーをヘッダーと一体化する。
// tauri.macos.conf.json でタイトルバーを透明（Overlay）にしているので、
// 信号機ボタンの分だけヘッダーの左を空け、ヘッダーでウィンドウを移動できるようにする。

import { getCurrentWindow } from "@tauri-apps/api/window";

const isMacApp = "__TAURI_INTERNALS__" in window && /Macintosh|Mac OS X/.test(navigator.userAgent);

/** ヘッダーをドラッグ領域にする（ボタンなどの操作部品は除かれる） */
export function dragRegion(el: HTMLElement): HTMLElement {
  if (isMacApp) el.setAttribute("data-tauri-drag-region", "deep");
  return el;
}

export function initTitlebar(): void {
  if (!isMacApp) return;
  const root = document.documentElement;
  root.classList.add("mac-titlebar");

  // フルスクリーンでは信号機ボタンが隠れるので、左の余白も外す
  const win = getCurrentWindow();
  const sync = () => {
    win
      .isFullscreen()
      .then((fs) => root.classList.toggle("mac-fullscreen", fs))
      .catch(() => {});
  };
  win.onResized(sync).catch(() => {});
  sync();
}
