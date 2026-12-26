import assert from "node:assert/strict";
import test from "node:test";
import {
  applyHighlightSyntaxToBlocks,
  isBlankBlocks,
  serializeBlocksToMarkdown,
} from "@quipu/ui/editor";

test("serializes headings, paragraphs, inline styles, and highlights to Markdown", () => {
  const blocks = [
    {
      type: "heading",
      props: { level: 2 },
      content: [{ type: "text", text: "Fresh idea", styles: {} }],
      children: [],
    },
    {
      type: "paragraph",
      content: [
        { type: "text", text: "With ", styles: {} },
        { type: "text", text: "Markdown", styles: { bold: true } },
        { type: "text", text: " and ", styles: {} },
        { type: "text", text: "highlight", styles: { highlight: true } },
        { type: "text", text: " plus ", styles: {} },
        { type: "text", text: "code", styles: { code: true } },
        { type: "text", text: " and ", styles: {} },
        {
          type: "link",
          href: "https://example.com",
          content: [{ type: "text", text: "link", styles: {} }],
        },
      ],
      children: [],
    },
  ];

  assert.equal(
    serializeBlocksToMarkdown(blocks),
    "## Fresh idea\n\nWith **Markdown** and ==highlight== plus `code` and [link](https://example.com)",
  );
});

test("serializes nested bullets, numbered lists, checklists, quotes, dividers, code blocks, and tables", () => {
  const blocks = [
    {
      type: "bulletListItem",
      content: [{ type: "text", text: "Parent", styles: {} }],
      children: [
        {
          type: "bulletListItem",
          content: [{ type: "text", text: "Child", styles: { italic: true } }],
          children: [],
        },
      ],
    },
    {
      type: "numberedListItem",
      content: [{ type: "text", text: "First", styles: {} }],
      children: [],
    },
    {
      type: "numberedListItem",
      content: [{ type: "text", text: "Second", styles: {} }],
      children: [],
    },
    {
      type: "checkListItem",
      props: { checked: true },
      content: [{ type: "text", text: "Done", styles: { strike: true } }],
      children: [],
    },
    {
      type: "checkListItem",
      props: { checked: false },
      content: [{ type: "text", text: "Todo", styles: {} }],
      children: [],
    },
    {
      type: "quote",
      content: [{ type: "text", text: "Calm interfaces", styles: {} }],
      children: [],
    },
    {
      type: "divider",
      children: [],
    },
    {
      type: "codeBlock",
      props: { language: "ts" },
      content: [{ type: "text", text: "const x = 1;", styles: {} }],
      children: [],
    },
    {
      type: "table",
      content: {
        type: "tableContent",
        rows: [
          { cells: [[{ type: "text", text: "A", styles: {} }], [{ type: "text", text: "B", styles: {} }]] },
          { cells: [[{ type: "text", text: "1", styles: {} }], [{ type: "text", text: "2", styles: {} }]] },
        ],
      },
      children: [],
    },
  ];

  assert.equal(
    serializeBlocksToMarkdown(blocks),
    [
      "- Parent",
      "  - *Child*",
      "1. First",
      "2. Second",
      "- [x] ~~Done~~",
      "- [ ] Todo",
      "",
      "> Calm interfaces",
      "",
      "---",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "| A | B |",
      "| --- | --- |",
      "| 1 | 2 |",
    ].join("\n"),
  );
});

test("returns empty string for blank paragraphs and detects blank blocks", () => {
  const empty = [{ type: "paragraph", content: [], children: [] }];
  assert.equal(isBlankBlocks(empty), true);
  assert.equal(serializeBlocksToMarkdown(empty), "");
});

test("applyHighlightSyntaxToBlocks converts ==text== while skipping code spans and code blocks", () => {
  const blocks = [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Read ==key idea== and ", styles: {} },
        { type: "text", text: "==literal==", styles: { code: true } },
      ],
      children: [],
    },
    {
      type: "codeBlock",
      content: [{ type: "text", text: "==not highlight==", styles: {} }],
      children: [],
    },
  ];

  const transformed = applyHighlightSyntaxToBlocks(blocks);
  assert.equal(
    serializeBlocksToMarkdown(transformed),
    "Read ==key idea== and `==literal==`\n\n```\n==not highlight==\n```",
  );
  const firstPara = transformed[0]!.content as Array<{ text: string; styles?: Record<string, unknown> }>;
  assert.equal(firstPara[1]?.text, "key idea");
  assert.equal(firstPara[1]?.styles?.highlight, true);
  assert.equal(firstPara[3]?.styles?.highlight, undefined);
});
