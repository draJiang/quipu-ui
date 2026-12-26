// Scroll position is transient view state for a card, not part of the document.
// The live editor and the static preview are different overflow nodes, so the
// offset has to be copied across that swap. A restore can clamp while the
// preview HTML is still short; those scroll events must not replace the offset.

export interface BoardScrollNode {
  scrollTop: number;
  addEventListener(type: string, listener: () => void, options?: AddEventListenerOptions | boolean): void;
  removeEventListener(type: string, listener: () => void, options?: EventListenerOptions | boolean): void;
}

export class BoardScrollStore {
  private readonly offsets = new Map<string, number>();
  private readonly applying = new WeakSet<object>();

  get(cardId: string): number | undefined {
    return this.offsets.get(cardId);
  }

  set(cardId: string, offset: number): void {
    if (!Number.isFinite(offset) || offset < 0) return;
    if (offset === 0) this.offsets.delete(cardId);
    else this.offsets.set(cardId, offset);
  }

  prune(present: (cardId: string) => boolean, scope = ""): void {
    const prefix = scope ? `${scope}\0` : "";
    for (const id of [...this.offsets.keys()]) {
      if (prefix ? !id.startsWith(prefix) : id.includes("\0")) continue;
      if (!present(prefix ? id.slice(prefix.length) : id)) this.offsets.delete(id);
    }
  }

  reset(): void {
    this.offsets.clear();
  }

  apply(cardId: string, node: BoardScrollNode): void {
    const saved = this.offsets.get(cardId);
    if (saved == null || node.scrollTop === saved) return;
    this.applying.add(node);
    node.scrollTop = saved;
    this.applying.delete(node);
  }

  bind(cardId: string, node: BoardScrollNode): () => void {
    let fromUser = false;
    let pointer = false;
    let frames = 0;
    let raf = 0;
    const cancel = () => {
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
    };
    const stopPump = () => {
      frames = 45;
      cancel();
    };
    const mark = () => {
      fromUser = true;
      stopPump();
    };
    const onPointerDown = () => {
      pointer = true;
      mark();
    };
    const onPointerUp = () => {
      pointer = false;
      fromUser = false;
    };
    const remember = () => {
      if (this.applying.has(node) || !fromUser) return;
      this.set(cardId, node.scrollTop);
      if (!pointer) fromUser = false;
    };
    const restore = () => this.apply(cardId, node);
    const pump = () => {
      restore();
      if (frames++ >= 45 || typeof requestAnimationFrame !== "function") return;
      raf = requestAnimationFrame(pump);
    };
    const capture = { capture: true } as const;
    node.addEventListener("scroll", remember);
    node.addEventListener("wheel", mark, capture);
    node.addEventListener("keydown", mark, capture);
    node.addEventListener("pointerdown", onPointerDown, capture);
    node.addEventListener("pointerup", onPointerUp, capture);
    node.addEventListener("pointercancel", onPointerUp, capture);
    pump();
    return () => {
      cancel();
      node.removeEventListener("scroll", remember);
      node.removeEventListener("wheel", mark, capture);
      node.removeEventListener("keydown", mark, capture);
      node.removeEventListener("pointerdown", onPointerDown, capture);
      node.removeEventListener("pointerup", onPointerUp, capture);
      node.removeEventListener("pointercancel", onPointerUp, capture);
      if (fromUser) this.set(cardId, node.scrollTop);
    };
  }
}

export const defaultBoardScrollStore = new BoardScrollStore();

export function boardScrollOffset(cardId: string): number | undefined {
  return defaultBoardScrollStore.get(cardId);
}

export function setBoardScrollOffset(cardId: string, offset: number): void {
  defaultBoardScrollStore.set(cardId, offset);
}

export function pruneBoardScroll(present: (cardId: string) => boolean, scope = ""): void {
  defaultBoardScrollStore.prune(present, scope);
}

export function resetBoardScroll(): void {
  defaultBoardScrollStore.reset();
}

export function applyBoardScroll(cardId: string, node: BoardScrollNode): void {
  defaultBoardScrollStore.apply(cardId, node);
}

export function bindBoardScroll(cardId: string, node: BoardScrollNode): () => void {
  return defaultBoardScrollStore.bind(cardId, node);
}
