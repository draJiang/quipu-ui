import { test } from "node:test";
import assert from "node:assert/strict";
import { BoardSceneStore } from "@quipu/ui/engine/scene-store";
import {
  cleanGroupName,
  cleanLinkLabel,
  nextLinkArrow,
  resolvePointerHover,
} from "@quipu/ui/engine/link-dot";

test("resolvePointerHover reveals only a single edge dot within the centered 1/3 span and hides at card center or corners", () => {
  const store = new BoardSceneStore({
    cards: [
      { id: "c1", kind: "note", x: 100, y: 100, width: 300, height: 210, minWidth: 40, minHeight: 40 },
    ],
    groups: [
      { id: "g1", name: "Group", x: 500, y: 100, width: 300, height: 240, nodeIds: [] },
    ],
    edges: [],
  });
  const camera = { x: 0, y: 0, zoom: 1 };

  // Card center -> no hover link dot
  const center = resolvePointerHover(store, { x: 250, y: 205 }, camera);
  assert.equal(center.linkHover, null);
  assert.equal(center.cardId, "c1");
  assert.equal(center.cursor, "grab");

  // Corner outside centered 1/3 span -> no hover link dot
  const corner = resolvePointerHover(store, { x: 115, y: 105 }, camera);
  assert.equal(corner.linkHover, null);

  // Bottom midpoint within centered 1/3 span -> single bottom dot + crosshair cursor directly over dot
  const bottomMid = resolvePointerHover(store, { x: 250, y: 310 }, camera);
  assert.deepEqual(bottomMid.linkHover, { nodeId: "c1", side: "bottom", isGroup: false });
  assert.equal(bottomMid.cursor, "crosshair");

  // Right midpoint just inside reveal margin -> single right dot
  const rightMid = resolvePointerHover(store, { x: 380, y: 205 }, camera);
  assert.deepEqual(rightMid.linkHover, { nodeId: "c1", side: "right", isGroup: false });

  // Group exterior border -> single group hover dot
  const groupRight = resolvePointerHover(store, { x: 818, y: 220 }, camera);
  assert.deepEqual(groupRight.linkHover, { nodeId: "g1", side: "right", isGroup: true });
  assert.equal(groupRight.cursor, "crosshair");

  // Holding Space suppresses hover link dot and switches cursor to grab
  const spacePan = resolvePointerHover(store, { x: 250, y: 310 }, camera, { spaceHeld: true });
  assert.equal(spacePan.linkHover, null);
  assert.equal(spacePan.cursor, "grab");
});

test("link and group text/arrow helpers match Quipu rules", () => {
  assert.equal(nextLinkArrow("target"), "source");
  assert.equal(nextLinkArrow("source"), "both");
  assert.equal(nextLinkArrow("both"), "none");
  assert.equal(nextLinkArrow("none"), "target");
  assert.equal(cleanLinkLabel("  hello\t\nworld  "), "helloworld");
  assert.equal(cleanGroupName("  Group\u0007 1  "), "Group 1");
});
