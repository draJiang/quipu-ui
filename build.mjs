import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import postcss from "postcss";

const require = createRequire(import.meta.url);

function scopeToQuipuContainer(css, from) {
  const sheet = postcss.parse(css, { from });
  sheet.walkRules(rule => {
    if (rule.parent?.type === "atrule" && rule.parent.name.toLowerCase().endsWith("keyframes")) {
      return;
    }
    const selectors = rule.selectors.filter(s => !s.startsWith(":host"));
    if (!selectors.length) {
      rule.remove();
      return;
    }
    rule.selectors = selectors.map(s => {
      if (s === ":root") return ".q-ui";
      if (s.startsWith(".q-ui")) return s;
      return `:where(.q-ui) ${s}`;
    });
  });
  return sheet.toString();
}

// Desktop and shadow roots use the original document.css.
const documentCssPath = "src/document.css";
const documentCss = readFileSync(documentCssPath, "utf8");
copyFileSync(documentCssPath, "dist/document.css");

// Standalone editor stylesheet: BlockNote core styles + Quipu editor rules.
const blockNoteCoreCssPath = require.resolve("@blocknote/core/style.css");
const blockNoteCoreCss = readFileSync(blockNoteCoreCssPath, "utf8");
const editorCssPath = "src/editor/editor.css";
const editorCss = readFileSync(editorCssPath, "utf8");
writeFileSync("dist/editor.css", `${blockNoteCoreCss}\n${editorCss}`);
writeFileSync("dist/editor.css.d.ts", "export {};\n");

const chromeCssPath = "src/chrome/chrome.css";
const chromeCss = readFileSync(chromeCssPath, "utf8");
copyFileSync(chromeCssPath, "dist/chrome.css");
writeFileSync("dist/chrome.css.d.ts", "export {};\n");

// Web embeds scope BlockNote core, document typography, and editor rules under .q-ui
// so surrounding host sites remain unaffected. Order matters: document.css overrides
// BlockNote's default heading scale and bullet markers, then editor.css locks card surfaces.
const scopedBlockNoteCore = scopeToQuipuContainer(blockNoteCoreCss, blockNoteCoreCssPath);
const scopedDocument = scopeToQuipuContainer(documentCss, documentCssPath);
const scopedEditor = scopeToQuipuContainer(editorCss, editorCssPath);

writeFileSync(
  "dist/styles.css",
  [
    scopedBlockNoteCore,
    scopedDocument,
    readFileSync("src/styles.css", "utf8"),
    scopedEditor,
    chromeCss,
  ].join("\n"),
);
writeFileSync("dist/styles.css.d.ts", "export {};\n");
