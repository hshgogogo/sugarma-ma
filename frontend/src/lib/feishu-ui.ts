import { isFeishuEnv } from "./feishu";

type ToastIcon = "success" | "error" | "info" | "none";

export async function feishuToast(
  title: string,
  icon?: ToastIcon,
  duration?: number
): Promise<void> {
  if (!isFeishuEnv() || !window.tt?.showToast) {
    console.log(`[Toast] ${icon ?? "info"}: ${title}`);
    return;
  }

  return new Promise((resolve) => {
    window.tt.showToast!({
      title,
      icon: icon ?? "none",
      duration: duration ?? 2000,
      success: () => resolve(),
      fail: () => {
        console.log(`[Toast fallback] ${icon ?? "info"}: ${title}`);
        resolve();
      },
    });
  });
}

interface ModalButton {
  text: string;
  color?: string;
}

interface ModalResult {
  confirm: boolean;
}

export async function feishuModal(
  title: string,
  content: string,
  buttons?: ModalButton[]
): Promise<ModalResult> {
  if (!isFeishuEnv() || !window.tt?.showModal) {
    const confirmed = window.confirm(`${title}\n${content}`);
    return { confirm: confirmed };
  }

  return new Promise((resolve) => {
    window.tt.showModal!({
      title,
      content,
      showCancel: true,
      confirmText: buttons?.[1]?.text ?? "确定",
      cancelText: buttons?.[0]?.text ?? "取消",
      success: (res: { confirm: boolean }) => resolve({ confirm: res.confirm }),
      fail: () => {
        const confirmed = window.confirm(`${title}\n${content}`);
        resolve({ confirm: confirmed });
      },
    });
  });
}

interface ActionSheetItem {
  text: string;
  color?: string;
}

export async function feishuActionSheet(items: ActionSheetItem[]): Promise<number> {
  if (!isFeishuEnv() || !window.tt?.showActionSheet) {
    const labels = items.map((it, i) => `${i}. ${it.text}`).join("\n");
    const choice = window.prompt(`选择操作:\n${labels}`);
    const idx = choice ? parseInt(choice, 10) : -1;
    return Number.isNaN(idx) ? -1 : idx;
  }

  return new Promise((resolve) => {
    window.tt.showActionSheet!({
      itemList: items.map((it) => it.text),
      itemColor: items.map((it) => it.color ?? "#000000"),
      success: (res: { tapIndex: number }) => resolve(res.tapIndex),
      fail: () => resolve(-1),
    });
  });
}

export async function feishuShowLoading(title?: string): Promise<void> {
  if (!isFeishuEnv() || !window.tt?.showLoading) {
    console.log(`[Loading show] ${title ?? "加载中..."}`);
    return;
  }

  window.tt.showLoading!({
    title: title ?? "加载中...",
    success: () => {},
    fail: () => {},
  });
}

export async function feishuHideLoading(): Promise<void> {
  if (!isFeishuEnv() || !window.tt?.hideLoading) {
    console.log("[Loading hide]");
    return;
  }

  window.tt.hideLoading!();
}

export async function feishuPrompt(
  title: string,
  placeholder?: string
): Promise<string | null> {
  if (!isFeishuEnv() || !window.tt?.showModal) {
    const result = window.prompt(title, placeholder ?? "");
    return result;
  }

  return new Promise((resolve) => {
    window.tt.showModal!({
      title,
      content: placeholder ?? "",
      editable: true,
      placeholderText: placeholder ?? "",
      success: (res: { confirm: boolean; content?: string }) => {
        resolve(res.confirm ? (res.content ?? "") : null);
      },
      fail: () => {
        const result = window.prompt(title, placeholder ?? "");
        resolve(result);
      },
    });
  });
}
