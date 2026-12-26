import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "vite";

// Bundle the same consumer as an offline handoff. The HTML contains no
// connection to the source repository, development server or user vault.
const result = await build({
  root: "demo",
  configFile: false,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    write: false, license: { fileName: "licenses.md" },
    lib: { entry: "main.tsx", name: "QuipuDemo", formats: ["iife"] },
  },
});
const output = (Array.isArray(result) ? result[0] : result).output;
const js = output.find(asset => asset.type === "chunk").code;
const css = output.find(asset => asset.fileName.endsWith(".css")).source;
const licenses = output.find(asset => asset.fileName === "licenses.md").source;
const html = readFileSync("demo/index.html", "utf8")
  .replace("</head>", () => "<style>" + css + "</style></head>")
  .replace('<script type="module" src="/main.tsx"></script>', () =>
    '<script type="text/plain" id="licenses">' + licenses.replace(/<\/script/gi, "<\\/script") +
    "</script><script>" + js.replace(/<\/script/gi, "<\\/script") + "</script>");
mkdirSync("work", { recursive: true });
writeFileSync("work/Quipu-Board.html", html);
