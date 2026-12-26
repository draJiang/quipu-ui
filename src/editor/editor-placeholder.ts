import { createExtension, type ExtensionOptions } from "@blocknote/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const placeholderKey = new PluginKey("readspace-static-placeholder");

// Replaces BlockNote's built-in placeholder extension, which appends and removes
// a <style> sheet in document.head on every editor mount/unmount and triggers
// full-document style invalidation in WebKit on large whiteboards.
export const editorPlaceholder = createExtension(({ editor, options }: ExtensionOptions<{ defaultText: string }>) => ({
  key: "readspace-placeholder",
  prosemirrorPlugins: [new Plugin({
    key: placeholderKey,
    props: {
      attributes: { "data-static-placeholder": "true" },
      decorations(state) {
        const { doc, selection } = state;
        if (!editor.isEditable || !selection.empty || selection.$from.parent.type.spec.code) return null;
        const decorations: Decoration[] = [];
        if (doc.content.size === 6) {
          decorations.push(Decoration.node(2, 4, { "data-is-only-empty-block": "true" }));
        }
        const $anchor = selection.$anchor;
        const parent = $anchor.parent;
        if (parent.content.size === 0) {
          const before = $anchor.before();
          decorations.push(Decoration.node(before, before + parent.nodeSize, {
            "data-is-empty-and-focused": "true",
            "data-placeholder": options.defaultText,
          }));
        }
        return decorations.length ? DecorationSet.create(doc, decorations) : null;
      },
    },
  })],
}));
