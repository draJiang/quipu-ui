import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Download, Maximize, Minus, Moon, MousePointer2, Plus, Redo2, RotateCcw, Sun, Type, Undo2 } from "lucide-react";
import { BoardViewer, type BoardCreationTool, type BoardScene, type BoardHandle, type Card } from "@quipu/ui";
import "@quipu/ui/styles.css";
import { initial } from "./example";
import "./style.css";

function customCard(card: Card) {
  if (card.kind !== "custom") return;
  return <>
    <h2>{card.title}</h2>
    <svg viewBox="0 0 270 115" aria-label="Doubling the frequency halves the wavelength">
      {(card.data as number[]).map((frequency, i) => {
        const cy = 29 + 56 * i;
        const points = Array.from({ length: 202 }, (_, x) => [x, cy - 18 * Math.sin(x * Math.PI * frequency / 11000)].join(","));
        return <g key={frequency}>
          <path d={`M0 ${cy}H201`} stroke="currentColor" opacity=".18" />
          <polyline points={points.join(" ")} fill="none" stroke={i ? "#3683d7" : "#179988"} strokeWidth="2.3" />
          <text x="217" y={cy + 5} fill="currentColor" fontSize="13">{frequency} Hz</text>
        </g>;
      })}
    </svg>
  </>;
}

function download(scene: BoardScene) {
  const href = URL.createObjectURL(new Blob([JSON.stringify(scene, null, 2)], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = "the-shape-of-sound.json";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function Demo() {
  const viewer = useRef<BoardHandle>(null);
  const [dark, setDark] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [creationTool, setCreationTool] = useState<BoardCreationTool>("select");
  const [history, setHistory] = useState([initial]);
  const [index, setIndex] = useState(0);
  const scene = history[index]!;
  const readOnly = new URLSearchParams(location.search).has("readonly");

  function save(next: BoardScene) {
    const entries = history.slice(Math.max(0, index - 49), index + 1).concat(next);
    setHistory(entries);
    setIndex(entries.length - 1);
  }

  useEffect(() => {
    const api = {
      getViewport: () => viewer.current?.getViewport() ?? null,
      selectCard: (id: string, options?: { enter?: boolean }) => viewer.current?.selectCard(id, options),
      focusCard: (id: string, options?: Parameters<BoardHandle["focusCard"]>[1]) =>
        viewer.current?.focusCard(id, options),
      insertAndSelect: (card: Card, options?: { enter?: boolean }) => {
        save({ ...scene, cards: [...scene.cards, card] });
        viewer.current?.selectCard(card.id, options);
      },
      insertAndFocus: (card: Card, options?: Parameters<BoardHandle["focusCard"]>[1]) => {
        save({ ...scene, cards: [...scene.cards, card] });
        viewer.current?.focusCard(card.id, options);
      },
    };
    (window as unknown as { __quipuBoardDemo?: typeof api }).__quipuBoardDemo = api;
    return () => {
      delete (window as unknown as { __quipuBoardDemo?: typeof api }).__quipuBoardDemo;
    };
  });

  return <main className={dark ? "night" : ""}>
    <header>
      <strong>Quipu</strong><span className="divider">/</span>
      <h1>The shape of sound</h1>
      {!readOnly && <div className="actions">
        <button title="Undo" disabled={!index} onClick={() => setIndex(index - 1)}><Undo2 /></button>
        <button title="Redo" disabled={index === history.length - 1} onClick={() => setIndex(index + 1)}><Redo2 /></button>
        <button title="Reset changes" disabled={scene === initial} onClick={() => { save(initial); viewer.current?.fit(); }}><RotateCcw /></button>
      </div>}
      <button title="Switch theme" onClick={() => setDark(!dark)}>{dark ? <Sun /> : <Moon />}</button>
      <button title="Download JSON" className="download" onClick={() => download(scene)}><Download /><span>Download JSON</span></button>
    </header>
    <BoardViewer ref={viewer} scene={scene} theme={dark ? "dark" : "light"}
      creationTool={creationTool} onCreationToolChange={setCreationTool}
      renderCard={customCard} onChange={readOnly ? undefined : save} onZoomChange={setZoom} />
    <footer>
      <div className="hint">
        {readOnly ? "Click a card to read" : "Drag empty space to select  ·  Hold Space to pan  ·  Double-click blank to add text"}
      </div>
      <div className="tools">
        {!readOnly && <>
          <button title="Select" aria-pressed={creationTool === "select"} onClick={() => setCreationTool("select")}><MousePointer2 /></button>
          <button title="Text" aria-pressed={creationTool === "text"} onClick={() => setCreationTool(creationTool === "text" ? "select" : "text")}><Type /></button>
        </>}
        <button title="Zoom out" onClick={() => viewer.current?.zoomBy(1/1.25)}><Minus /></button>
        <output>{Math.round(zoom * 100)}%</output>
        <button title="Zoom in" onClick={() => viewer.current?.zoomBy(1.25)}><Plus /></button>
        <button title="Fit board" onClick={() => viewer.current?.fit()}><Maximize /></button>
      </div>
    </footer>
  </main>;
}

createRoot(document.querySelector("#root")!).render(<StrictMode><Demo /></StrictMode>);
