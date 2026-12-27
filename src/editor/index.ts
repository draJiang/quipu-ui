"use client";

export {
  DEFAULT_CARD_EDITOR_PLACEHOLDER,
  QuipuCardEditor,
  type QuipuCardEditorProps,
} from "./QuipuCardEditor.js";
export {
  QuipuDocumentPreview,
  type QuipuDocumentPreviewProps,
} from "./QuipuDocumentPreview.js";
export {
  QuipuNoteTitle,
  type QuipuNoteTitleProps,
} from "./QuipuNoteTitle.js";
export { normalizeSubmittedNoteTitle } from "./note-title.js";
export {
  afterPaint,
  createBlockNoteHtmlSerializer,
  defaultQuipuHtmlSerializer,
  extractBlocksPlainText,
  observePreviewVisibility,
  prepareDefaultPreviewHtml,
  safePreviewExternalHref,
  safePreviewImageUrl,
  type BlockNoteHtmlSerializer,
  type BlockNoteHtmlSerializerOptions,
  type PreviewHtmlResult,
} from "./document-preview.js";
export {
  BoardScrollStore,
  applyBoardScroll,
  bindBoardScroll,
  boardScrollOffset,
  defaultBoardScrollStore,
  pruneBoardScroll,
  resetBoardScroll,
  setBoardScrollOffset,
  type BoardScrollNode,
} from "./board-scroll.js";
export {
  BoardSelectionStore,
  boardEditorSelection,
  defaultBoardSelectionStore,
  pruneBoardSelection,
  resetBoardSelection,
  setBoardEditorSelection,
  type BoardEditorSelection,
} from "./board-selection.js";
export {
  isAnyBoardGesturing,
  isBoardRootGesturing,
  setBoardRootGesturing,
  whenBoardRests,
} from "./board-gesture.js";
export {
  hasPendingReactNodeViews,
  waitForImage,
  whenEditorImagesReady,
} from "./image-ready.js";
export {
  quipuEditorSchema,
  supportedBlockSpecs,
  supportedStyleSpecs,
  type QuipuBlockNoteEditor,
  type QuipuEditorBlock,
  type QuipuEditorPartialBlock,
} from "./schema.js";
export {
  isBlankBlocks,
  parseMarkdownToBlocks,
  serializeBlocksToMarkdown,
  type MarkdownBlockLike,
} from "./markdown.js";
export {
  HIGHLIGHT_INPUT_REGEX,
  applyHighlightSyntaxToBlocks,
  highlightStyleSpec,
} from "./highlight-style.js";
export { editorPlaceholder } from "./editor-placeholder.js";
export { editorDivider } from "./editor-divider.js";
export { editorIme } from "./editor-ime.js";
export {
  editorBulletCollapse,
  type EditorBulletCollapseOptions,
} from "./editor-bullet-collapse.js";
export {
  collectCollapsibleBulletStates,
  findBlockContainerAtPos,
  findCollapsedAncestor,
  findCollapsedBulletsWithNewChildren,
  findNextVisibleTextblockPos,
  findPrevVisibleTextblockPos,
  isCollapsibleBulletContainer,
  isImmediatelyPrecededByCollapsedSubtree,
  isPointInBulletMarkerBox,
  type BlockContainerMatch,
  type CollapsibleBulletState,
} from "./bullet-collapse-logic.js";
export {
  BULLET_COLLAPSE_STORAGE_PREFIX,
  BulletCollapseStore,
  MAX_COLLAPSED_BULLET_IDS,
  bulletCollapseStore,
  collapseFingerprintForBlocks,
  normalizeCollapsedBulletIds,
  type StorageLike,
} from "./bullet-collapse-store.js";
export {
  applyCollapsedBulletsToDom,
  applyCollapsedBulletsToHtml,
} from "./bullet-collapse-html.js";
