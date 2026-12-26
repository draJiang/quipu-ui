import { createExtension, type ExtensionOptions } from "@blocknote/core";
import { SuggestionMenu } from "@blocknote/core/extensions";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import {
  collectCollapsibleBulletStates,
  findBlockContainerAtPos,
  findCollapsedAncestor,
  findCollapsedBulletsWithNewChildren,
  findNextVisibleTextblockPos,
  isCollapsibleBulletContainer,
  isImmediatelyPrecededByCollapsedSubtree,
  isPointInBulletMarkerBox,
} from "./bullet-collapse-logic.js";
import { bulletCollapseStore, type BulletCollapseStore } from "./bullet-collapse-store.js";

const bulletCollapseKey = new PluginKey<CollapsePluginState>("readspace-bullet-collapse");

interface CollapsePluginState {
  version: number;
  collapsedKey: string;
  decorations: DecorationSet;
  hoverId: string | null;
}

export interface EditorBulletCollapseOptions {
  store?: BulletCollapseStore;
  isReplacingExternal?: () => boolean;
  onCollapseChange?: () => void;
}

interface MarkerHit {
  id: string;
  outer: HTMLElement;
  contentEl: HTMLElement;
}

function buildPluginState(doc: Node, store: BulletCollapseStore, hoverId: string | null = null): CollapsePluginState {
  const collapsedIds = store.getCollapsedSet();
  const { collapsible, collapsedKey } = collectCollapsibleBulletStates(doc, collapsedIds);
  const decorations = collapsible.map(item =>
    Decoration.node(
      item.pos,
      item.after,
      {
        "data-bullet-collapsible": "true",
        ...(item.collapsed ? { "data-bullet-collapsed": "true" } : {}),
        ...(hoverId && item.id === hoverId ? { "data-bullet-marker-hover": "true" } : {}),
      },
    ),
  );
  return {
    version: store.getVersion(),
    collapsedKey,
    hoverId,
    decorations: DecorationSet.create(doc, decorations),
  };
}

function hitTestMarker(
  editorDom: HTMLElement,
  target: EventTarget | null,
  clientX: number,
  clientY: number,
): MarkerHit | null {
  if (!(target instanceof Element)) return null;
  const contentEl = target.closest<HTMLElement>('.bn-block-content[data-content-type="bulletListItem"]');
  if (!contentEl || !editorDom.contains(contentEl)) return null;
  const outer = contentEl.closest<HTMLElement>(".bn-block-outer");
  if (!outer || !editorDom.contains(outer)) return null;
  if (outer.getAttribute("data-bullet-collapsible") !== "true") return null;
  const parentCollapsed = outer.parentElement?.closest<HTMLElement>('.bn-block-outer[data-bullet-collapsed="true"]');
  if (parentCollapsed && editorDom.contains(parentCollapsed)) return null;

  const id =
    outer.getAttribute("data-id")?.trim()
    || outer.querySelector<HTMLElement>(":scope > .bn-block[data-id]")?.getAttribute("data-id")?.trim()
    || "";
  if (!id) return null;

  const rect = contentEl.getBoundingClientRect();
  const style = getComputedStyle(contentEl);
  const paddingTop = Number.parseFloat(style.paddingTop) || 0;
  const fontSize = Number.parseFloat(style.fontSize) || 16;
  const hit = isPointInBulletMarkerBox({
    clientX,
    clientY,
    rect,
    offsetWidth: contentEl.offsetWidth,
    offsetHeight: contentEl.offsetHeight,
    paddingTop,
    fontSize,
  });
  return hit ? { id, outer, contentEl } : null;
}

function dispatchCollapseRefresh(
  view: EditorView,
  store: BulletCollapseStore,
): void {
  const tr = view.state.tr
    .setMeta(bulletCollapseKey, { version: store.getVersion() })
    .setMeta("addToHistory", false);
  const collapsedSet = store.getCollapsedSet();
  const ancestor =
    findCollapsedAncestor(view.state.doc, view.state.selection.from, collapsedSet)
    ?? findCollapsedAncestor(view.state.doc, view.state.selection.to, collapsedSet);
  if (ancestor) {
    tr.setSelection(
      TextSelection.create(view.state.doc, ancestor.contentPos + ancestor.contentNode.nodeSize - 1),
    );
  }
  view.dispatch(tr);
}

export const editorBulletCollapse = createExtension(
  ({ editor, options }: ExtensionOptions<EditorBulletCollapseOptions>) => {
    const store = options?.store ?? bulletCollapseStore;
    let pendingClickBlockId: string | null = null;
    let pointerDownOutsideMarker = false;
    let clearPendingTimer: ReturnType<typeof setTimeout> | null = null;

    let hoveredId: string | null = null;
    let hoverView: EditorView | null = null;
    const setHoveredOuter = (next: HTMLElement | null) => {
      const id = next
        ? (next.getAttribute("data-id")?.trim() || null)
        : null;
      if (hoveredId === id) return;
      hoveredId = id;
      const v = hoverView;
      if (!v || v.isDestroyed) return;
      v.dispatch(v.state.tr.setMeta(bulletCollapseKey, { hoverId: id }).setMeta("addToHistory", false));
    };

    const clearPendingClick = () => {
      if (clearPendingTimer !== null) {
        clearTimeout(clearPendingTimer);
        clearPendingTimer = null;
      }
      pendingClickBlockId = null;
      pointerDownOutsideMarker = false;
    };

    return {
      key: "readspace-bullet-collapse",
      prosemirrorPlugins: [
        new Plugin<CollapsePluginState>({
          key: bulletCollapseKey,
          state: {
            init(_config, state) {
              return buildPluginState(state.doc, store);
            },
            apply(tr, prev, _oldState, newState) {
              const meta = tr.getMeta(bulletCollapseKey) as { hoverId?: string | null } | undefined;
              const hoverId = meta && "hoverId" in meta ? (meta.hoverId ?? null) : prev.hoverId;
              if (!tr.docChanged && !meta) {
                return prev;
              }
              return buildPluginState(newState.doc, store, hoverId);
            },
          },
          props: {
            decorations(state) {
              return bulletCollapseKey.getState(state)?.decorations ?? null;
            },
            handleDOMEvents: {
              mousedown(view, event) {
                if (
                  event.button !== 0
                  || event.metaKey
                  || event.ctrlKey
                  || event.altKey
                  || event.shiftKey
                  || !editor.isEditable
                  || view.composing
                ) {
                  clearPendingClick();
                  return false;
                }
                const hit = hitTestMarker(view.dom, event.target, event.clientX, event.clientY);
                if (clearPendingTimer !== null) {
                  clearTimeout(clearPendingTimer);
                  clearPendingTimer = null;
                }
                if (hit) {
                  pendingClickBlockId = hit.id;
                  pointerDownOutsideMarker = false;
                  event.preventDefault();
                  event.stopPropagation();
                  return true;
                }
                pendingClickBlockId = null;
                pointerDownOutsideMarker = true;
                return false;
              },
              mouseup() {
                if (pendingClickBlockId !== null || pointerDownOutsideMarker) {
                  if (clearPendingTimer !== null) clearTimeout(clearPendingTimer);
                  clearPendingTimer = setTimeout(() => {
                    clearPendingTimer = null;
                    pendingClickBlockId = null;
                    pointerDownOutsideMarker = false;
                  }, 0);
                }
                return false;
              },
              click(view, event) {
                if (
                  event.button !== 0
                  || event.metaKey
                  || event.ctrlKey
                  || event.altKey
                  || event.shiftKey
                  || !editor.isEditable
                  || view.composing
                ) {
                  clearPendingClick();
                  return false;
                }
                if (pointerDownOutsideMarker) {
                  clearPendingClick();
                  return false;
                }
                const hit = hitTestMarker(view.dom, event.target, event.clientX, event.clientY);
                const matchesPending = pendingClickBlockId === null || pendingClickBlockId === hit?.id;
                clearPendingClick();
                if (!hit || !matchesPending) {
                  return false;
                }
                event.preventDefault();
                event.stopPropagation();
                store.toggle(hit.id);
                dispatchCollapseRefresh(view, store);
                if (!view.hasFocus()) {
                  view.focus();
                }
                options?.onCollapseChange?.();
                return true;
              },
            },
          },
          view(view) {
            hoverView = view;
            let destroyed = false;
            let refreshQueued = false;

            const syncFromStore = () => {
              if (destroyed || view.isDestroyed) return;
              const pluginState = bulletCollapseKey.getState(view.state);
              const nextStates = collectCollapsibleBulletStates(view.state.doc, store.getCollapsedSet());
              if (nextStates.collapsedKey !== pluginState?.collapsedKey) {
                dispatchCollapseRefresh(view, store);
                options?.onCollapseChange?.();
              }
            };

            const unsubscribe = store.subscribe(() => {
              if (destroyed || refreshQueued) return;
              refreshQueued = true;
              queueMicrotask(() => {
                refreshQueued = false;
                syncFromStore();
              });
            });

            queueMicrotask(() => {
              if (destroyed || view.isDestroyed) return;
              const { staleCollapsedIds } = collectCollapsibleBulletStates(view.state.doc, store.getCollapsedSet());
              if (staleCollapsedIds.length > 0) {
                store.expandMany(staleCollapsedIds);
              } else {
                syncFromStore();
              }
            });

            const onKeyDown = (event: KeyboardEvent) => {
              if (!editor.isEditable || view.composing || event.isComposing || event.keyCode === 229) {
                return;
              }
              if (editor.getExtension(SuggestionMenu)?.store.state?.show) {
                return;
              }
              const collapsedSet = store.getCollapsedSet();
              if (collapsedSet.size === 0) return;
              if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
                return;
              }

              const { state } = view;
              const { selection } = state;

              if (event.key === "Enter") {
                const fromBlock = findBlockContainerAtPos(selection.$from);
                const toBlock = findBlockContainerAtPos(selection.$to);
                if (
                  !fromBlock
                  || !toBlock
                  || fromBlock.pos !== toBlock.pos
                  || !isCollapsibleBulletContainer(fromBlock.node)
                  || !collapsedSet.has(fromBlock.id)
                  || selection.$from.parent !== fromBlock.contentNode
                  || selection.$to.parent !== fromBlock.contentNode
                ) {
                  return;
                }
                const blockContainerType = state.schema.nodes.blockContainer;
                const bulletType = state.schema.nodes.bulletListItem;
                if (!blockContainerType || !bulletType) return;

                const textLen = fromBlock.contentNode.content.size;
                const fromOff = selection.$from.parentOffset;
                const toOff = selection.$to.parentOffset;
                const contentStart = fromBlock.contentPos + 1;
                const contentEnd = contentStart + textLen;

                if (selection.empty && fromOff === textLen) {
                  const newSibling = blockContainerType.create(null, bulletType.create());
                  const tr = state.tr.insert(fromBlock.after, newSibling);
                  tr.setSelection(TextSelection.create(tr.doc, fromBlock.after + 2)).scrollIntoView();
                  view.dispatch(tr);
                  event.preventDefault();
                  event.stopPropagation();
                  return;
                }

                if (selection.empty && fromOff === 0 && textLen > 0) {
                  const emptySibling = blockContainerType.create(null, bulletType.create());
                  const tr = state.tr.insert(fromBlock.pos, emptySibling);
                  tr.setSelection(
                    TextSelection.create(tr.doc, fromBlock.pos + emptySibling.nodeSize + 2),
                  ).scrollIntoView();
                  view.dispatch(tr);
                  event.preventDefault();
                  event.stopPropagation();
                  return;
                }

                const suffix = fromBlock.contentNode.content.cut(toOff, textLen);
                const tr = state.tr.delete(selection.from, contentEnd);
                const mappedAfter = tr.mapping.map(fromBlock.after);
                const newSibling = blockContainerType.create(null, bulletType.create(null, suffix));
                tr.insert(mappedAfter, newSibling);
                tr.setSelection(TextSelection.create(tr.doc, mappedAfter + 2)).scrollIntoView();
                view.dispatch(tr);
                event.preventDefault();
                event.stopPropagation();
                return;
              }

              if (!selection.empty) return;

              if (event.key === "ArrowDown") {
                const fromBlock = findBlockContainerAtPos(selection.$from);
                if (
                  !fromBlock
                  || !isCollapsibleBulletContainer(fromBlock.node)
                  || !collapsedSet.has(fromBlock.id)
                  || selection.$from.parent !== fromBlock.contentNode
                  || !view.endOfTextblock("down")
                ) {
                  return;
                }
                const nextPos = findNextVisibleTextblockPos(state.doc, fromBlock.after, collapsedSet);
                if (nextPos !== null) {
                  view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, nextPos)).scrollIntoView());
                }
                event.preventDefault();
                event.stopPropagation();
                return;
              }

              if (event.key === "ArrowRight") {
                const fromBlock = findBlockContainerAtPos(selection.$from);
                if (
                  !fromBlock
                  || !isCollapsibleBulletContainer(fromBlock.node)
                  || !collapsedSet.has(fromBlock.id)
                  || selection.$from.parent !== fromBlock.contentNode
                  || selection.$from.parentOffset !== fromBlock.contentNode.content.size
                ) {
                  return;
                }
                const nextPos = findNextVisibleTextblockPos(state.doc, fromBlock.after, collapsedSet);
                if (nextPos !== null) {
                  view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, nextPos)).scrollIntoView());
                }
                event.preventDefault();
                event.stopPropagation();
                return;
              }

              if (event.key === "ArrowUp") {
                const fromBlock = findBlockContainerAtPos(selection.$from);
                if (!fromBlock || selection.$from.parent !== fromBlock.contentNode || !view.endOfTextblock("up")) {
                  return;
                }
                const prev = isImmediatelyPrecededByCollapsedSubtree(state.doc, fromBlock.pos, collapsedSet);
                if (!prev) return;
                view.dispatch(
                  state.tr.setSelection(TextSelection.create(state.doc, prev.visiblePrevEndPos)).scrollIntoView(),
                );
                event.preventDefault();
                event.stopPropagation();
                return;
              }

              if (event.key === "ArrowLeft") {
                const fromBlock = findBlockContainerAtPos(selection.$from);
                if (
                  !fromBlock
                  || selection.$from.parent !== fromBlock.contentNode
                  || selection.$from.parentOffset !== 0
                ) {
                  return;
                }
                const prev = isImmediatelyPrecededByCollapsedSubtree(state.doc, fromBlock.pos, collapsedSet);
                if (!prev) return;
                view.dispatch(
                  state.tr.setSelection(TextSelection.create(state.doc, prev.visiblePrevEndPos)).scrollIntoView(),
                );
                event.preventDefault();
                event.stopPropagation();
                return;
              }

              if (event.key === "Delete") {
                const fromBlock = findBlockContainerAtPos(selection.$from);
                if (
                  !fromBlock
                  || !isCollapsibleBulletContainer(fromBlock.node)
                  || !collapsedSet.has(fromBlock.id)
                  || selection.$from.parent !== fromBlock.contentNode
                  || selection.$from.parentOffset !== fromBlock.contentNode.content.size
                ) {
                  return;
                }
                store.setCollapsed(fromBlock.id, false);
                dispatchCollapseRefresh(view, store);
                options?.onCollapseChange?.();
                event.preventDefault();
                event.stopPropagation();
                return;
              }

              if (event.key === "Backspace") {
                const fromBlock = findBlockContainerAtPos(selection.$from);
                if (
                  !fromBlock
                  || fromBlock.contentNode.type.name !== "paragraph"
                  || selection.$from.parent !== fromBlock.contentNode
                  || selection.$from.parentOffset !== 0
                ) {
                  return;
                }
                const prev = isImmediatelyPrecededByCollapsedSubtree(state.doc, fromBlock.pos, collapsedSet);
                if (!prev) return;
                store.expandMany(prev.ancestorIds);
                dispatchCollapseRefresh(view, store);
                options?.onCollapseChange?.();
                event.preventDefault();
                event.stopPropagation();
                return;
              }
            };

            const onPointerMove = (event: PointerEvent) => {
              if (!editor.isEditable) {
                setHoveredOuter(null);
                return;
              }
              const target = event.target;
              if (!(target instanceof Element)) {
                setHoveredOuter(null);
                return;
              }
              const contentEl = target.closest<HTMLElement>('.bn-block-content[data-content-type="bulletListItem"]');
              const outer = contentEl?.closest<HTMLElement>(".bn-block-outer");
              if (!contentEl || !outer || outer.getAttribute("data-bullet-collapsible") !== "true") {
                setHoveredOuter(null);
                return;
              }
              const hit = hitTestMarker(view.dom, target, event.clientX, event.clientY);
              setHoveredOuter(hit?.outer ?? null);
            };

            const onPointerClear = () => {
              setHoveredOuter(null);
            };

            const onBlur = () => {
              setHoveredOuter(null);
              clearPendingClick();
            };

            view.dom.addEventListener("keydown", onKeyDown, true);
            view.dom.addEventListener("pointermove", onPointerMove, { passive: true });
            view.dom.addEventListener("pointerleave", onPointerClear, { passive: true });
            view.dom.addEventListener("pointercancel", onPointerClear, { passive: true });
            view.dom.addEventListener("blur", onBlur, true);

            return {
              destroy() {
                destroyed = true;
                hoveredId = null;
                hoverView = null;
                unsubscribe();
                clearPendingClick();
                view.dom.removeEventListener("keydown", onKeyDown, true);
                view.dom.removeEventListener("pointermove", onPointerMove);
                view.dom.removeEventListener("pointerleave", onPointerClear);
                view.dom.removeEventListener("pointercancel", onPointerClear);
                view.dom.removeEventListener("blur", onBlur, true);
              },
            };
          },
          appendTransaction(transactions, before, after) {
            if (transactions.some(tr => tr.docChanged)) {
              const collapsedSet = store.getCollapsedSet();
              if (collapsedSet.size === 0) return null;
              const stale = collectCollapsibleBulletStates(after.doc, collapsedSet).staleCollapsedIds;
              const gained = options?.isReplacingExternal?.()
                ? []
                : findCollapsedBulletsWithNewChildren(before.doc, after.doc, collapsedSet);
              if (stale.length > 0 || gained.length > 0) {
                queueMicrotask(() => {
                  store.expandMany([...stale, ...gained]);
                });
              }
              return null;
            }

            if (after.selection.empty && after.selection !== before.selection) {
              const ancestor = findCollapsedAncestor(after.doc, after.selection.from, store.getCollapsedSet());
              if (ancestor) {
                return after.tr
                  .setSelection(
                    TextSelection.create(after.doc, ancestor.contentPos + ancestor.contentNode.nodeSize - 1),
                  )
                  .setMeta("addToHistory", false);
              }
            }

            return null;
          },
        }),
      ],
    };
  },
);
