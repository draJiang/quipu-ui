import { createExtension, type ExtensionOptions } from "@blocknote/core";
import { NodeSelection, Plugin, PluginKey, TextSelection, type Selection } from "@tiptap/pm/state";
import type { Node } from "@tiptap/pm/model";
import { isHistoryTransaction } from "@tiptap/pm/history";

const dividerCursorKey = new PluginKey("readspace-divider-cursor");

interface DividerBlockLocation {
  id: string | null;
  pos: number;
  after: number;
  node: Node;
  parentGroup: Node;
  indexInGroup: number;
}

function dividerBlockAtSelection(selection: Selection): DividerBlockLocation | null {
  if (selection instanceof NodeSelection) {
    if (selection.node.type.name === "blockContainer" && selection.node.firstChild?.type.name === "divider") {
      const $from = selection.$from;
      const parentGroup = $from.parent;
      if (parentGroup.type.name !== "blockGroup") return null;
      return {
        id: typeof selection.node.attrs.id === "string" ? selection.node.attrs.id : null,
        pos: selection.from,
        after: selection.to,
        node: selection.node,
        parentGroup,
        indexInGroup: $from.index(),
      };
    }
    if (selection.node.type.name === "divider") {
      const $from = selection.$from;
      if ($from.depth < 1 || $from.parent.type.name !== "blockContainer") return null;
      const containerDepth = $from.depth;
      const parentGroup = $from.node(containerDepth - 1);
      if (parentGroup.type.name !== "blockGroup") return null;
      const node = $from.parent;
      const pos = $from.before(containerDepth);
      return {
        id: typeof node.attrs.id === "string" ? node.attrs.id : null,
        pos,
        after: pos + node.nodeSize,
        node,
        parentGroup,
        indexInGroup: $from.index(containerDepth - 1),
      };
    }
    return null;
  }

  const $from = selection.$from;
  for (let depth = $from.depth; depth >= 1; depth--) {
    const node = $from.node(depth);
    if (node.type.name === "blockContainer") {
      if (node.firstChild?.type.name !== "divider") return null;
      const parentGroup = $from.node(depth - 1);
      if (parentGroup.type.name !== "blockGroup") return null;
      const pos = $from.before(depth);
      if (selection.to > pos + node.nodeSize) return null;
      return {
        id: typeof node.attrs.id === "string" ? node.attrs.id : null,
        pos,
        after: pos + node.nodeSize,
        node,
        parentGroup,
        indexInGroup: $from.index(depth - 1),
      };
    }
  }
  return null;
}

function wasAlreadyDivider(beforeDoc: Node, divider: DividerBlockLocation, beforeSelectionFrom: number): boolean {
  if (divider.id) {
    let found = false;
    beforeDoc.descendants(node => {
      if (found) return false;
      if (node.type.name === "blockContainer" && node.attrs.id === divider.id) {
        if (node.firstChild?.type.name === "divider") found = true;
        return false;
      }
      return true;
    });
    return found;
  }
  return beforeSelectionFrom >= divider.after;
}

/**
 * Moves the caret below a freshly inserted divider (e.g. from the `---` input
 * rule) instead of leaving the divider node-selected. Runs in `appendTransaction`
 * so the trailing paragraph and caret update share one atomic transaction with
 * zero per-keystroke document scanning.
 */
export const editorDivider = createExtension(({ options }: ExtensionOptions<{ isReplacingExternal?: () => boolean }>) => ({
  key: "readspace-divider",
  prosemirrorPlugins: [new Plugin({
    key: dividerCursorKey,
    appendTransaction(transactions, before, after) {
      if (!transactions.some(tr => tr.docChanged)) return null;
      if (options.isReplacingExternal?.()) return null;
      if (transactions.some(tr => isHistoryTransaction(tr) || ["paste", "drop"].includes(tr.getMeta("uiEvent")))) {
        return null;
      }

      const divider = dividerBlockAtSelection(after.selection);
      if (!divider) return null;
      if (dividerBlockAtSelection(before.selection)) return null;
      if (wasAlreadyDivider(before.doc, divider, before.selection.from)) return null;

      const nextSibling = divider.indexInGroup + 1 < divider.parentGroup.childCount
        ? divider.parentGroup.child(divider.indexInGroup + 1)
        : null;

      if (nextSibling?.type.name === "blockContainer" && nextSibling.firstChild?.isTextblock) {
        return after.tr
          .setSelection(TextSelection.create(after.doc, divider.after + 2))
          .scrollIntoView();
      }

      const blockContainerType = after.schema.nodes.blockContainer;
      const paragraphType = after.schema.nodes.paragraph;
      if (!blockContainerType || !paragraphType) return null;

      const paragraphBlock = blockContainerType.create(null, paragraphType.create());
      const tr = after.tr.insert(divider.after, paragraphBlock);
      return tr
        .setSelection(TextSelection.create(tr.doc, divider.after + 2))
        .scrollIntoView();
    },
  })],
}));
