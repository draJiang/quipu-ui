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

/** Text-only cards can reveal synchronously in the mounting layout effect. */
export function whenEditorImagesReady(root: HTMLElement, onReady: () => void): (() => void) | undefined {
  const images = root.querySelectorAll<HTMLImageElement>("img.bn-visual-media");
  if (!images.length) {
    onReady();
    return;
  }
  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
    window.clearTimeout(timeout);
  };
  const reveal = () => {
    if (controller.signal.aborted) return;
    cancel();
    onReady();
  };
  // A stalled request or an image removed mid-load must not hide the editor indefinitely.
  const timeout = window.setTimeout(reveal, 3000);
  void Promise.all(Array.from(images, img => waitForImage(img, controller.signal))).then(reveal);
  return cancel;
}
