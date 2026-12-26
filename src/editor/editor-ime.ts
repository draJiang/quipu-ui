import { createExtension, type ExtensionOptions } from "@blocknote/core";
import { Plugin, TextSelection, type EditorState } from "@tiptap/pm/state";
import type { Node, ResolvedPos } from "@tiptap/pm/model";
import { isHistoryTransaction } from "@tiptap/pm/history";

const listTypes = new Set(["bulletListItem", "numberedListItem", "checkListItem", "toggleListItem"]);

function blockAt($pos: ResolvedPos) {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name === "blockContainer") {
      const pos = $pos.before(depth);
      return { id: node.attrs.id, node, pos, content: node.firstChild, contentPos: pos + 1 };
    }
  }
  return undefined;
}

function isSelectionInList(state: EditorState): boolean {
  const fromBlock = blockAt(state.selection.$from);
  if (fromBlock?.content && listTypes.has(fromBlock.content.type.name)) return true;
  if (!state.selection.empty) {
    const toBlock = blockAt(state.selection.$to);
    if (toBlock?.content && listTypes.has(toBlock.content.type.name)) return true;
  }
  return false;
}

function isDeletedCompositionBlock(
  previous: NonNullable<ReturnType<typeof blockAt>>,
  current: NonNullable<ReturnType<typeof blockAt>>,
  before: Node,
  after: Node,
) {
  const blank = current.content && (current.content.content.size === 0
    || (current.content.childCount === 1 && current.content.firstChild?.type.name === "hardBreak"));
  if (!previous.content?.content.size || !blank || !current.content || previous.pos !== current.pos
    || !previous.node.content.cut(previous.content.nodeSize).eq(current.node.content.cut(current.content.nodeSize))
    || !before.slice(0, previous.pos).eq(after.slice(0, current.pos))
    || !before.slice(previous.pos + previous.node.nodeSize).eq(after.slice(current.pos + current.node.nodeSize))) return false;
  let originalSurvives = false;
  let replacementExisted = false;
  after.descendants(node => { if (node.type.name === "blockContainer" && node.attrs.id === previous.id) originalSurvives = true; });
  if (current.id) before.descendants(node => { if (node.type.name === "blockContainer" && node.attrs.id === current.id) replacementExisted = true; });
  return !originalSurvives && !replacementExisted;
}

export const editorIme = createExtension(({ options }: ExtensionOptions<{ onCompositionChange?: (composing: boolean) => void }>) => {
  let nativeComposition = false;
  let pendingCommit = false;
  let deletingComposition = false;
  const clearPendingCommit = () => { nativeComposition = false; pendingCommit = false; deletingComposition = false; return false; };
  return {
    key: "readspace-ime",
    prosemirrorPlugins: [new Plugin({
      view(view) {
        let active = false;
        const publish = (next: boolean) => {
          if (active === next) return;
          active = next;
          options.onCompositionChange?.(next);
        };
        const start = () => { nativeComposition = true; pendingCommit = false; deletingComposition = false; publish(true); };
        const update = () => { nativeComposition = true; publish(true); };
        const end = () => { nativeComposition = false; pendingCommit = true; publish(false); };
        const blur = () => {
          pendingCommit ||= active;
          nativeComposition = false;
          publish(false);
        };
        const handlers = { compositionstart: start, compositionupdate: update, compositionend: end, blur };
        for (const [name, handler] of Object.entries(handlers)) view.dom.addEventListener(name, handler, true);
        return { destroy() {
          for (const [name, handler] of Object.entries(handlers)) view.dom.removeEventListener(name, handler, true);
          clearPendingCommit();
          publish(false);
        } };
      },
      props: {
        handleDOMEvents: {
          keydown: (view, event) => {
            if (view.composing || event.isComposing || event.keyCode === 229) return true;
            clearPendingCommit();
            if (event.key === "Enter" && view.someProp("handleKeyDown", handle => handle(view, event))) {
              event.preventDefault();
              return true;
            }
            if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey) {
              if (view.someProp("handleKeyDown", handle => handle(view, event)) || isSelectionInList(view.state)) {
                event.preventDefault();
                return true;
              }
            }
            if ((event.key === "ArrowLeft" || event.key === "End") && !event.shiftKey && !event.altKey) {
              const selection = view.state.selection;
              if (selection instanceof TextSelection && selection.empty && selection.$head.parent.type.name === "paragraph") {
                const dom = view.dom.ownerDocument.getSelection();
                const text = selection.$head.parent.textContent;
                const domOffset = dom?.anchorNode?.textContent === text ? dom.anchorOffset : undefined;
                if (typeof domOffset === "number" && domOffset !== selection.$head.parentOffset && domOffset >= 0 && domOffset <= text.length) {
                  const pos = selection.$head.pos - selection.$head.parentOffset + domOffset;
                  if (pos !== selection.$head.pos) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
                }
              }
            }
            return false;
          },
          beforeinput: (_view, event) => {
            const input = event as InputEvent;
            deletingComposition = input.inputType === "deleteCompositionText";
            if (input.isComposing || input.inputType.includes("Composition")) pendingCommit = true;
            else if (["insertParagraph", "insertLineBreak", "historyUndo", "historyRedo", "insertFromPaste", "insertFromDrop"].includes(input.inputType)) clearPendingCommit();
            return false;
          },
          mousedown: clearPendingCommit,
          paste: clearPendingCommit,
          drop: clearPendingCommit,
        },
      },
      appendTransaction(transactions, before, after) {
        if (!transactions.some(tr => tr.docChanged)) return null;
        const deletedComposition = deletingComposition;
        deletingComposition = false;
        if (transactions.some(tr => isHistoryTransaction(tr) || ["paste", "drop"].includes(tr.getMeta("uiEvent")))) {
          clearPendingCommit();
          return null;
        }
        const composition = nativeComposition || pendingCommit
          || transactions.some(tr => tr.getMeta("composition") != null);
        if (!nativeComposition) pendingCommit = false;
        if (!composition) return null;
        const previous = blockAt(before.selection.$from);
        const current = blockAt(after.selection.$from);
        if (!previous?.content || !current?.content || !previous.id
          || blockAt(before.selection.$to)?.id !== previous.id
          || blockAt(after.selection.$to)?.id !== current.id
          || !listTypes.has(previous.content.type.name) || current.content.type.name !== "paragraph") return null;
        const replacedBlock = previous.id !== current.id;
        if (replacedBlock && (!deletedComposition || !isDeletedCompositionBlock(previous, current, before.doc, after.doc))) return null;
        if (!nativeComposition && !transactions.some(tr => tr.getMeta("composition") != null)
          && previous.content.content.eq(current.content.content)) return null;

        const tr = after.tr;
        if (replacedBlock) tr.setNodeMarkup(current.pos, previous.node.type, previous.node.attrs, current.node.marks);
        tr.setNodeMarkup(current.contentPos, previous.content.type, previous.content.attrs, current.content.marks);
        if (replacedBlock && current.content.content.size) tr.delete(current.contentPos + 1, current.contentPos + 1 + current.content.content.size);
        const tail = previous.content.content.size - before.selection.$to.parentOffset;
        const offset = Math.max(0, tr.doc.nodeAt(current.contentPos)!.content.size - tail);
        return tr.setSelection(TextSelection.create(tr.doc, current.contentPos + 1 + offset));
      },
    })],
  };
});
