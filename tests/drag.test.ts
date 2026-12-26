import { test } from "node:test";
import assert from "node:assert/strict";
import { DragResolver } from "@quipu/ui/engine/drag";
import { BoardSceneStore } from "@quipu/ui/engine/scene-store";
import { clampCameraCoordinate, clampZoom } from "@quipu/ui/engine/camera";

test("equal gaps and edge alignment use screen-space tolerance at different zooms", () => {
  const cards = [100, 460, 280].map((x, i) => ({
    id: String(i), x, y: i === 2 ? 360 : 120, width: 140, height: 90,
    minWidth: 80, minHeight: 60, kind: "note" as const,
  }));
  const resolver = new DragResolver(new BoardSceneStore({ cards, edges: [], groups: [] }));
  const origins = { origins: new Map([["2", cards[2]!]]), groupOrigins: new Map(),
    startWorld: { x: 280, y: 360 }, altClone: false };
  for (const zoom of [.5, 1, 2]) {
    const camera = { x: 0, y: 0, zoom };
    const input = { screen: { x: 280 * zoom + 3, y: 120 * zoom + 3 },
      shiftKey: false, ctrlKey: false, metaKey: false };
    const result = resolver.resolveCardDragDelta(origins, input, camera, true);
    assert.equal(result.dx, 0);
    assert.equal(result.dy, -240);
    assert.ok(result.guides?.lines.length);
    assert.ok(result.guides.spacings.length >= 2);
    const manual = resolver.resolveCardDragDelta(origins, { ...input, metaKey: true }, camera, true);
    assert.equal(manual.dx, 3 / zoom);
    assert.equal(manual.guides, null);
    assert.deepEqual(resolver.resolveCardDragDelta(origins, input, camera, false), manual);
  }
});

test("viewport bounds continue to clamp invalid and out-of-range values", () => {
  assert.deepEqual([0, .01, 2.5, Infinity].map(z => clampZoom(z)), [1, .1, 2, 1]);
  assert.deepEqual([-1e9, NaN, 1e9].map(x => clampCameraCoordinate(x)), [-1e7, 0, 1e7]);
});
