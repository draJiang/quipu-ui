import {
  BlockNoteSchema,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
  type Block as CoreBlock,
  type BlockNoteEditor as CoreEditor,
  type PartialBlock as CorePartialBlock,
} from "@blocknote/core";
import { highlightStyleSpec } from "./highlight-style.js";

// Exclude media block types that cannot serialize to clean Markdown and unpersisted underline style.
const { video: _video, audio: _audio, file: _file, ...supportedBlockSpecs } = defaultBlockSpecs;
const { underline: _underline, ...supportedStyleSpecs } = defaultStyleSpecs;

export { supportedBlockSpecs, supportedStyleSpecs };

export const quipuEditorSchema = BlockNoteSchema.create({
  blockSpecs: { ...supportedBlockSpecs },
  inlineContentSpecs: { ...defaultInlineContentSpecs },
  styleSpecs: { ...supportedStyleSpecs, highlight: highlightStyleSpec },
});

export type QuipuEditorBlock = CoreBlock<
  typeof quipuEditorSchema.blockSchema,
  typeof quipuEditorSchema.inlineContentSchema,
  typeof quipuEditorSchema.styleSchema
>;

export type QuipuEditorPartialBlock = CorePartialBlock<
  typeof quipuEditorSchema.blockSchema,
  typeof quipuEditorSchema.inlineContentSchema,
  typeof quipuEditorSchema.styleSchema
>;

export type QuipuBlockNoteEditor = CoreEditor<
  typeof quipuEditorSchema.blockSchema,
  typeof quipuEditorSchema.inlineContentSchema,
  typeof quipuEditorSchema.styleSchema
>;
