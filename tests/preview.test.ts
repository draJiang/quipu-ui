import assert from "node:assert/strict";
import test from "node:test";
import {
  BoardScrollStore,
  BoardSelectionStore,
  applyBoardEdit,
  hasCardTitleBar,
  normalizeSubmittedNoteTitle,
  setBoardRootGesturing,
  whenBoardRests,
  type BoardScene,
} from "@quipu/ui";
import {
  extractBlocksPlainText,
  hasPendingReactNodeViews,
  safePreviewExternalHref,
  safePreviewImageUrl,
  whenEditorImagesReady,
} from "@quipu/ui/editor";

test("BoardScrollStore preserves user scroll offsets and ignores non-user clamp scrolls", () => {
  const store = new BoardScrollStore();
  const listeners = new Map<string, Set<() => void>>();
  const node = {
    scrollTop: 0,
    addEventListener(type: string, fn: () => void) {
      const set = listeners.get(type) ?? new Set();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
    },
  };
  const emit = (type: string) => {
    listeners.get(type)?.forEach(fn => fn());
  };

  store.set("card-1", 180);
  const unbind = store.bind("card-1", node);
  assert.equal(node.scrollTop, 180);

  // Simulated clamp while preview HTML is still short (no user input): must NOT overwrite saved offset.
  node.scrollTop = 20;
  emit("scroll");
  assert.equal(store.get("card-1"), 180);

  // User wheel scroll updates stored offset.
  emit("wheel");
  node.scrollTop = 245;
  emit("scroll");
  assert.equal(store.get("card-1"), 245);

  unbind();
  store.prune(id => id !== "card-1");
  assert.equal(store.get("card-1"), undefined);
});

test("BoardSelectionStore saves, clamps, and prunes scoped editor selections", () => {
  const store = new BoardSelectionStore();
  store.set("c1", { anchor: 12.6, head: 18.2 });
  store.set("pop\0c2", { anchor: 4, head: 4 });
  assert.deepEqual(store.get("c1"), { anchor: 13, head: 18 });
  store.set("c1", { anchor: -1, head: 5 });
  assert.deepEqual(store.get("c1"), { anchor: 13, head: 18 });

  store.prune(() => false);
  assert.equal(store.get("c1"), undefined);
  assert.deepEqual(store.get("pop\0c2"), { anchor: 4, head: 4 });
});

test("whenBoardRests defers work until root gesture finishes", () => {
  const fakeRoot = { isConnected: true } as unknown as Element;
  let ran = 0;
  setBoardRootGesturing(fakeRoot, true);
  const cancel = whenBoardRests(fakeRoot, () => {
    ran += 1;
  });
  assert.equal(ran, 0);
  assert.equal(typeof cancel, "function");

  setBoardRootGesturing(fakeRoot, false);
  assert.equal(ran, 1);
});

test("normalizeSubmittedNoteTitle collapses whitespace and falls back to Untitled", () => {
  assert.equal(normalizeSubmittedNoteTitle("  Sound\n\t waves  "), "Sound waves");
  assert.equal(normalizeSubmittedNoteTitle("   \n\t  "), "Untitled");
});

test("applyBoardEdit update-card-content supports optional title updates", () => {
  const scene: BoardScene = {
    cards: [
      { id: "n1", kind: "note", title: "Old Title", content: "Body", x: 0, y: 0, width: 320, height: 200 },
    ],
    groups: [],
    edges: [],
  };
  const next = applyBoardEdit(scene, {
    type: "update-card-content",
    id: "n1",
    title: "New Title",
    content: "Body",
  });
  assert.notEqual(next, scene);
  assert.equal(next.cards[0]?.title, "New Title");
  assert.equal(next.cards[0]?.content, "Body");

  // Unchanged edit returns identical scene reference.
  const same = applyBoardEdit(next, {
    type: "update-card-content",
    id: "n1",
    title: "New Title",
    content: "Body",
  });
  assert.equal(same, next);
});

test("hasCardTitleBar matches preview and active editor rules across card kinds", () => {
  assert.equal(hasCardTitleBar({ kind: "note", title: "My Note" }), true);
  assert.equal(hasCardTitleBar({ kind: "note", title: "" }), true);
  assert.equal(hasCardTitleBar({ kind: "note" }), false);
  assert.equal(hasCardTitleBar({ kind: "text" }), false);
  assert.equal(hasCardTitleBar({ kind: "text", title: "Pinned Heading" }), true);
  assert.equal(hasCardTitleBar({ kind: "highlight", title: "Book Source" }), false);
  assert.equal(hasCardTitleBar({ kind: "image", title: "Cover" }), false);
  assert.equal(hasCardTitleBar({ kind: "custom", title: "Fallback" }), true);
  assert.equal(hasCardTitleBar({ kind: "custom" }), false);
});

test("preview URL and plain-text helpers sanitize unsafe schemes and extract block text", () => {
  assert.equal(safePreviewExternalHref("https://example.com/a"), "https://example.com/a");
  assert.equal(safePreviewExternalHref("javascript:alert(1)"), undefined);
  assert.equal(safePreviewImageUrl("javascript:alert(1)"), undefined);
  assert.equal(
    safePreviewImageUrl("data:image/png;base64,AAAA"),
    "data:image/png;base64,AAAA",
  );
  assert.equal(
    extractBlocksPlainText([
      { type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Intro" }] },
      {
        type: "bulletListItem",
        content: [{ type: "text", text: "Parent" }],
        children: [{ type: "bulletListItem", content: [{ type: "text", text: "Child" }] }],
      },
    ]),
    "Intro\nParent\nChild",
  );
});

test("hasPendingReactNodeViews and whenEditorImagesReady wait for empty .react-renderer portals", async () => {
  type FakeRenderer = { firstChild: object | null };
  const renderers: FakeRenderer[] = [{ firstChild: null }, { firstChild: {} }];
  const images: HTMLImageElement[] = [];
  const fakeRoot = {
    querySelectorAll(selector: string) {
      if (selector === ".react-renderer") return renderers;
      if (selector === "img.bn-visual-media") return images;
      return [];
    },
  } as unknown as HTMLElement;

  assert.equal(hasPendingReactNodeViews(fakeRoot), true);

  const state: { notify: (() => void) | null; disconnected: boolean } = {
    notify: null,
    disconnected: false,
  };
  const prevMO = globalThis.MutationObserver;
  class FakeMutationObserver {
    constructor(cb: MutationCallback) {
      state.notify = () => cb([], this as unknown as MutationObserver);
    }
    observe() {}
    disconnect() {
      state.disconnected = true;
    }
    takeRecords() {
      return [];
    }
  }
  globalThis.MutationObserver = FakeMutationObserver as unknown as typeof MutationObserver;

  try {
    let readyCount = 0;
    const cancel = whenEditorImagesReady(fakeRoot, () => {
      readyCount += 1;
    });
    assert.equal(typeof cancel, "function");
    assert.equal(readyCount, 0, "must not reveal synchronously while .react-renderer is empty");

    // Partial mutation while renderer is still empty keeps waiting.
    state.notify?.();
    assert.equal(readyCount, 0);

    // Once portal mounts its firstChild, onReady fires and observer disconnects.
    renderers[0]!.firstChild = { nodeName: "SPAN" };
    assert.equal(hasPendingReactNodeViews(fakeRoot), false);
    state.notify?.();
    assert.equal(readyCount, 1);
    assert.equal(state.disconnected, true);

    // Plain editor with no pending renderers or images reveals synchronously.
    let syncReady = 0;
    const syncCancel = whenEditorImagesReady(fakeRoot, () => {
      syncReady += 1;
    });
    assert.equal(syncReady, 1);
    assert.equal(syncCancel, undefined);

    // Cancel before portal mounts prevents onReady from firing.
    renderers[0]!.firstChild = null;
    let cancelledReady = 0;
    const cancelEarly = whenEditorImagesReady(fakeRoot, () => {
      cancelledReady += 1;
    });
    cancelEarly?.();
    renderers[0]!.firstChild = { nodeName: "SPAN" };
    state.notify?.();
    assert.equal(cancelledReady, 0);
  } finally {
    globalThis.MutationObserver = prevMO;
  }
});
