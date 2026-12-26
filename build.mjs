import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import postcss from "postcss";

// Desktop and shadow roots use the original. Web embeds scope the same sheet
// to their own container, without changing the surrounding site's typography.
const documentCss = "src/document.css";
copyFileSync(documentCss, "dist/document.css");
const sheet = postcss.parse(readFileSync(documentCss, "utf8"), { from: documentCss });
sheet.walkRules(rule => {
  const selectors = rule.selectors.filter(s => !s.startsWith(":host"));
  if (!selectors.length) return rule.remove();
  rule.selectors = selectors.map(s => s === ":root" ? ".q-ui" : ":where(.q-ui) " + s);
});
const chromeCss = "src/chrome/chrome.css";
copyFileSync(chromeCss, "dist/chrome.css");
writeFileSync("dist/chrome.css.d.ts", "export {};\n");
writeFileSync(
  "dist/styles.css",
  sheet.toString() + "\n" + readFileSync("src/styles.css", "utf8") + "\n" + readFileSync(chromeCss, "utf8"),
);
writeFileSync("dist/styles.css.d.ts", "export {};\n");
