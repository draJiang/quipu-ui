const IMAGE_READY_TIMEOUT_MS = 3000;
const NODE_VIEW_READY_TIMEOUT_MS = 300;

/** Return true if any TipTap/BlockNote ReactNodeView container has not yet mounted its portal children. */
export function hasPendingReactNodeViews(root: ParentNode): boolean {
  const renderers = root.querySelectorAll<HTMLElement>(".react-renderer");
  for (const el of renderers) {
    if (!el.firstChild) return true;
  }
  return false;
}

/** Wait for the displayed element itself, including BlockNote's asynchronous src assignment. */
export async function waitForImage(img: HTMLImageElement, signal?: AbortSignal): Promise<void> {
  // An <img> with no src reports complete even though its asset is still being read.
  if (!img.hasAttribute("src") || !img.complete) {
    await new Promise<void>(resolve => {
      const finish = () => {
        img.removeEventListener("load", finish);
        img.removeEventListener("error", finish);
        signal?.removeEventListener("abort", finish);
        resolve();
      };
      img.addEventListener("load", finish);
      img.addEventListener("error", finish);
      signal?.addEventListener("abort", finish);
    });
  }
  if (signal?.aborted || !img.naturalWidth || typeof img.decode !== "function") return;
  try {
    await img.decode();
  } catch {
    // Loaded dimensions are usable even if the browser rejects decode().
  }
}

/**
 * Wait until the mounted BlockNote editor's async layout surfaces settle:
 * 1. TipTap/BlockNote ReactNodeView portals (`.react-renderer`, which mount via `queueMicrotask`),
 * 2. Inline image blocks (`img.bn-visual-media`, including images rendered inside node views).
 *
 * Plain text cards with no pending ReactNodeViews or images reveal synchronously in the layout effect.
 */
export function whenEditorImagesReady(root: HTMLElement, onReady: () => void): (() => void) | undefined {
  const pendingNodeViews = hasPendingReactNodeViews(root);
  const initialImages = root.querySelectorAll<HTMLImageElement>("img.bn-visual-media");
  if (!pendingNodeViews && !initialImages.length) {
    onReady();
    return;
  }
  const controller = new AbortController();
  let observer: MutationObserver | null = null;
  let nodeViewTimeout: ReturnType<typeof setTimeout> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let proceededToImages = false;

  const cancel = () => {
    controller.abort();
    observer?.disconnect();
    observer = null;
    if (nodeViewTimeout !== undefined) {
      globalThis.clearTimeout(nodeViewTimeout);
      nodeViewTimeout = undefined;
    }
    if (timeout !== undefined) {
      globalThis.clearTimeout(timeout);
      timeout = undefined;
    }
  };

  const reveal = () => {
    if (controller.signal.aborted) return;
    cancel();
    onReady();
  };

  const waitForImages = () => {
    if (proceededToImages || controller.signal.aborted) return;
    proceededToImages = true;
    observer?.disconnect();
    observer = null;
    if (nodeViewTimeout !== undefined) {
      globalThis.clearTimeout(nodeViewTimeout);
      nodeViewTimeout = undefined;
    }
    const images = root.querySelectorAll<HTMLImageElement>("img.bn-visual-media");
    if (!images.length) {
      reveal();
      return;
    }
    void Promise.all(Array.from(images, img => waitForImage(img, controller.signal))).then(reveal);
  };

  // A stalled request or an image removed mid-load must not hide the editor indefinitely.
  timeout = globalThis.setTimeout(reveal, IMAGE_READY_TIMEOUT_MS);

  if (!pendingNodeViews) {
    waitForImages();
    return cancel;
  }

  // Fallback in case a custom ReactNodeView legitimately renders empty/null.
  nodeViewTimeout = globalThis.setTimeout(waitForImages, NODE_VIEW_READY_TIMEOUT_MS);

  if (typeof MutationObserver !== "undefined") {
    observer = new MutationObserver(() => {
      if (!hasPendingReactNodeViews(root)) {
        waitForImages();
      }
    });
    observer.observe(root, { childList: true, subtree: true });
  } else {
    queueMicrotask(() => {
      if (!controller.signal.aborted && !hasPendingReactNodeViews(root)) {
        waitForImages();
      }
    });
  }

  return cancel;
}
