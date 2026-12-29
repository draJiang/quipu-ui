import { test, expect, type Page, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { BoardScene } from "../src/types";

const card = (page: Page, id: string) => page.locator(`[data-quipu-card="${id}"]`);
const tool = (page: Page, title: string) => page.getByTitle(title, { exact: true });

async function exported(page: Page): Promise<BoardScene> {
  const event = page.waitForEvent("download");
  await tool(page, "Download JSON").click();
  const download = await event;
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  return JSON.parse(await readFile(await download.path(), "utf8"));
}

async function center(node: Locator) {
  const b = (await node.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

async function sideMidpoint(node: Locator, side: "top" | "right" | "bottom" | "left") {
  const b = (await node.boundingBox())!;
  switch (side) {
    case "top":
      return { x: b.x + b.width / 2, y: b.y };
    case "right":
      return { x: b.x + b.width, y: b.y + b.height / 2 };
    case "bottom":
      return { x: b.x + b.width / 2, y: b.y + b.height };
    case "left":
      return { x: b.x, y: b.y + b.height / 2 };
  }
}

async function move(page: Page, node: Locator, dx: number, dy: number, cancel = false) {
  const p = await center(node);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + dx, p.y + dy, { steps: 6 });
  if (cancel) await page.keyboard.press("Escape");
  await page.mouse.up();
}

async function link(page: Page, cancel = false) {
  const from = await sideMidpoint(card(page, "wave"), "bottom");
  const b = (await card(page, "experiment").boundingBox())!;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + 6, { steps: 6 });
  if (cancel) await page.keyboard.press("Escape");
  await page.mouse.up();
}

async function countAccentInkInRect(
  page: Page,
  rect: { x: number; y: number; width: number; height: number },
): Promise<number> {
  return page.locator("canvas[data-board-layer=overlay]").evaluate((canvas: HTMLCanvasElement, r) => {
    const box = canvas.getBoundingClientRect();
    const sx = canvas.width / box.width;
    const sy = canvas.height / box.height;
    const x0 = Math.max(0, Math.floor((r.x - box.left) * sx));
    const y0 = Math.max(0, Math.floor((r.y - box.top) * sy));
    const w = Math.max(1, Math.min(canvas.width - x0, Math.ceil(r.width * sx)));
    const h = Math.max(1, Math.min(canvas.height - y0, Math.ceil(r.height * sy)));
    const data = canvas.getContext("2d")!.getImageData(x0, y0, w, h).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! > 25 && data[i]! < 60 && data[i + 2]! > 150) count++;
    }
    return count;
  }, rect);
}

test("hovering a card reveals only 1 Canvas dot within the centered 1/3 span, not 4 DOM ports", async ({ page }) => {
  await page.goto("/");
  const node = card(page, "wave");
  const box = (await node.boundingBox())!;
  const bottomMid = { x: box.x + box.width / 2, y: box.y + box.height };
  const topMid = { x: box.x + box.width / 2, y: box.y };

  // Hover card center -> 0 dots on overlay and DOM ports remain invisible
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(node.locator("[data-port=bottom]")).toHaveCSS("opacity", "0");
  await expect
    .poll(() => countAccentInkInRect(page, { x: bottomMid.x - 12, y: bottomMid.y - 12, width: 24, height: 24 }))
    .toBe(0);

  // Hover outer corner (outside centered 1/3 span) -> 0 dots
  await page.mouse.move(box.x + 10, box.y + box.height - 4);
  await expect
    .poll(() => countAccentInkInRect(page, { x: bottomMid.x - 12, y: bottomMid.y - 12, width: 24, height: 24 }))
    .toBe(0);

  // Hover bottom midpoint -> 1 dot painted on bottom, 0 dots on top, DOM ports still opacity 0
  await page.mouse.move(bottomMid.x, bottomMid.y);
  await expect(node.locator("[data-port=bottom]")).toHaveCSS("opacity", "0");
  await expect
    .poll(() => countAccentInkInRect(page, { x: bottomMid.x - 12, y: bottomMid.y - 12, width: 24, height: 24 }))
    .toBeGreaterThan(20);
  expect(
    await countAccentInkInRect(page, { x: topMid.x - 12, y: topMid.y - 12, width: 24, height: 24 }),
  ).toBe(0);
});

test("moves in world coordinates at non-unit zoom, connects, undoes and downloads only completed edits", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".q-node")).toHaveCount(6);
  const original = await exported(page);
  await tool(page, "Zoom out").click();
  const note = card(page, "note");
  const scale = (await note.boundingBox())!.width / original.cards[0]!.width;
  expect(scale).toBeLessThan(1);
  await move(page, note, 50, 32);
  const moved = await exported(page);
  expect(moved.cards[0]!.x).toBeCloseTo(50 / scale, 1);
  expect(moved.cards[0]!.y).toBeCloseTo(15 + 32 / scale, 1);
  expect(moved.edges).toEqual(original.edges);
  await link(page);
  const connected = await exported(page);
  expect(connected.edges).toHaveLength(original.edges.length + 1);
  expect(connected.edges.at(-1)).toMatchObject({
    source: "wave",
    target: "experiment",
    sourceSide: "bottom",
    targetSide: "top",
    arrow: "target",
  });
  expect(connected.cards).toEqual(moved.cards);
  await link(page);
  await tool(page, "Undo").click();
  expect(await exported(page)).toEqual(moved);
  await tool(page, "Redo").click();
  expect(await exported(page)).toEqual(connected);
  await tool(page, "Reset changes").click();
  expect(await exported(page)).toEqual(original);
});

test("Escape, background drops, pointer cancellation and Space+drag pan leave the scene clean", async ({ page }) => {
  await page.goto("/");
  const node = card(page, "wave");
  await node.waitFor();
  const p = await center(node);
  await move(page, node, 80, 30, true);
  expect(await center(node)).toEqual(p);
  await link(page, true);
  // Drop in the gap above the next card, outside the edge auto-pan zone.
  const bottom = await sideMidpoint(node, "bottom");
  await page.mouse.move(bottom.x, bottom.y);
  await page.mouse.down();
  await page.mouse.move(bottom.x, bottom.y + 37, { steps: 4 });
  await page.mouse.up();
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 100, p.y);
  await page.locator(".q-board").dispatchEvent("pointercancel", { pointerId: 1 });
  await page.mouse.up();
  expect(await center(node)).toEqual(p);

  // Space + left-drag pans the canvas cleanly without creating an undo entry.
  await page.locator(".q-board").focus();
  await page.keyboard.down("Space");
  await page.mouse.move(15, 125);
  await page.mouse.down();
  await page.mouse.move(75, 160, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Space");
  expect((await center(node)).x).toBeCloseTo(p.x + 60, 0);
  await tool(page, "Fit board").click();
  await expect(tool(page, "Undo")).toBeDisabled();
  expect(await center(node)).toEqual(p);
});

test("edge selection toolbar edits color, arrow, label, reconnects via circular handle, and deletes", async ({ page }) => {
  await page.goto("/");
  const noteRight = await sideMidpoint(card(page, "note"), "right");
  const waveLeft = await sideMidpoint(card(page, "wave"), "left");
  const midX = (noteRight.x + waveLeft.x) / 2;
  const midY = (noteRight.y + waveLeft.y) / 2;

  // Click edge midpoint -> Connection menu appears
  await page.mouse.click(midX, midY);
  const menu = page.getByRole("menu", { name: "Connection menu" });
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute("data-arrow", "target");

  // Recolor edge to Green
  await menu.getByRole("menuitemradio", { name: "Green color" }).click();
  await expect(menu.getByRole("menuitemradio", { name: "Green color" })).toBeChecked();

  // Cycle arrow direction -> source
  await menu.getByRole("menuitem", { name: "Change arrow direction" }).click();
  await expect(menu).toHaveAttribute("data-arrow", "source");

  // Edit connection label inline
  await menu.getByRole("menuitem", { name: "Edit connection label" }).click();
  const labelInput = page.getByRole("textbox", { name: "Connection label" });
  await expect(labelInput).toBeVisible();
  await labelInput.fill("drives");
  await labelInput.press("Enter");
  await expect(labelInput).toHaveCount(0);

  let data = await exported(page);
  expect(data.edges[0]).toMatchObject({ id: "a", color: "green", arrow: "source", label: "drives" });

  // Drag the target circular endpoint handle from wave.left to experiment.top to reconnect
  await page.mouse.click(midX, midY);
  await expect(menu).toBeVisible();
  const expTop = await sideMidpoint(card(page, "experiment"), "top");
  await page.mouse.move(waveLeft.x, waveLeft.y);
  await page.mouse.down();
  await page.mouse.move(expTop.x, expTop.y + 8, { steps: 6 });
  await page.mouse.up();

  data = await exported(page);
  expect(data.edges[0]).toMatchObject({
    id: "a",
    source: "note",
    target: "experiment",
    targetSide: "top",
    color: "green",
    arrow: "source",
    label: "drives",
  });

  // Delete selected edge via toolbar button
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: "Delete connection" }).click();
  await expect(menu).toHaveCount(0);
  data = await exported(page);
  expect(data.edges.some(e => e.id === "a")).toBe(false);
});

test("marquee multi-select creates, renames, recolors, moves, and ungroups a Group while preserving cards", async ({ page }) => {
  await page.goto("/");
  const noteBox = (await card(page, "note").boundingBox())!;
  const pitchBox = (await card(page, "pitch").boundingBox())!;

  // Marquee select note + pitch
  await page.mouse.move(noteBox.x - 12, noteBox.y - 12);
  await page.mouse.down();
  await page.mouse.move(pitchBox.x + pitchBox.width + 12, pitchBox.y + pitchBox.height + 12, { steps: 6 });
  await page.mouse.up();

  const bar = page.getByRole("toolbar", { name: "Selected cards" });
  await expect(bar).toBeVisible();
  await bar.getByRole("button", { name: "Group" }).click();

  // Immediately opens Group name editor with default name selected
  const groupInput = page.getByRole("textbox", { name: "Group name" });
  await expect(groupInput).toBeVisible();
  await groupInput.fill("Fundamentals");
  await groupInput.press("Enter");
  await expect(groupInput).toHaveCount(0);

  // Recolor new group via Group menu button
  const groupMenuBtn = page.getByRole("button", { name: "Group menu" });
  await expect(groupMenuBtn).toBeVisible();
  await groupMenuBtn.click();
  await page.getByRole("menuitemradio", { name: "Blue color" }).click();

  let data = await exported(page);
  const created = data.groups.find(g => g.name === "Fundamentals");
  expect(created).toBeTruthy();
  expect(created?.color).toBe("blue");
  expect(created?.nodeIds).toEqual(expect.arrayContaining(["note", "pitch"]));

  // Pressing Backspace with the group selected ungroups it without deleting member cards
  await page.locator(".q-board").focus();
  await page.keyboard.press("Backspace");
  data = await exported(page);
  expect(data.groups.some(g => g.name === "Fundamentals")).toBe(false);
  expect(data.cards.some(c => c.id === "note")).toBe(true);
  expect(data.cards.some(c => c.id === "pitch")).toBe(true);
});

test("grouping an existing Group with an outside card preserves the inner Group", async ({ page }) => {
  await page.goto("/");
  const noteBox = (await card(page, "note").boundingBox())!;
  const pitchBox = (await card(page, "pitch").boundingBox())!;
  const waveBox = (await card(page, "wave").boundingBox())!;

  // 1. Create inner group from note + pitch, rename it, and color it Blue
  await page.mouse.move(noteBox.x - 10, noteBox.y - 10);
  await page.mouse.down();
  await page.mouse.move(pitchBox.x + pitchBox.width + 10, pitchBox.y + pitchBox.height + 10, { steps: 6 });
  await page.mouse.up();
  const bar = page.getByRole("toolbar", { name: "Selected cards" });
  await expect(bar).toBeVisible();
  await bar.getByRole("button", { name: "Group" }).click();

  const groupInput = page.getByRole("textbox", { name: "Group name" });
  await expect(groupInput).toBeVisible();
  await groupInput.fill("Inner");
  await groupInput.press("Enter");
  await expect(groupInput).toHaveCount(0);

  const groupMenuBtn = page.getByRole("button", { name: "Group menu" });
  await expect(groupMenuBtn).toBeVisible();
  await groupMenuBtn.click();
  await page.getByRole("menuitemradio", { name: "Blue color" }).click();

  let data = await exported(page);
  const innerBefore = data.groups.find(g => g.name === "Inner")!;
  expect(innerBefore).toBeTruthy();
  expect(innerBefore.color).toBe("blue");

  // 2. Marquee select the Inner group + the outside wave card
  const left = Math.min(noteBox.x, pitchBox.x) - 40;
  const top = Math.min(noteBox.y, waveBox.y) - 40;
  const right = waveBox.x + waveBox.width + 30;
  const bottom = Math.max(pitchBox.y + pitchBox.height, waveBox.y + waveBox.height) + 40;
  await page.mouse.move(left, top);
  await page.mouse.down();
  await page.mouse.move(right, bottom, { steps: 8 });
  await page.mouse.up();

  await expect(bar).toBeVisible();
  await bar.getByRole("button", { name: "Group" }).click();
  await expect(groupInput).toBeVisible();
  await groupInput.fill("Outer");
  await groupInput.press("Enter");
  await expect(groupInput).toHaveCount(0);

  data = await exported(page);
  const innerAfter = data.groups.find(g => g.id === innerBefore.id)!;
  const outer = data.groups.find(g => g.name === "Outer")!;
  expect(innerAfter).toBeTruthy();
  expect(innerAfter.name).toBe("Inner");
  expect(innerAfter.color).toBe("blue");
  expect(innerAfter.nodeIds).toEqual(innerBefore.nodeIds);
  expect(outer).toBeTruthy();
  expect(outer.nodeIds).not.toContain("note");
  expect(outer.nodeIds).not.toContain("pitch");
  expect(outer.nodeIds).toContain("wave");
  // Outer wraps inner completely with top clearance for the inner label
  expect(outer.x).toBeLessThanOrEqual(innerAfter.x);
  expect(outer.y).toBeLessThanOrEqual(innerAfter.y - 24);
  expect(outer.x + outer.width).toBeGreaterThanOrEqual(innerAfter.x + innerAfter.width);
  expect(outer.y + outer.height).toBeGreaterThanOrEqual(innerAfter.y + innerAfter.height);

  // 3. Ungrouping Outer preserves Inner and all cards
  await page.locator(".q-board").focus();
  await page.keyboard.press("Backspace");
  data = await exported(page);
  expect(data.groups.some(g => g.name === "Outer")).toBe(false);
  expect(data.groups.find(g => g.id === innerBefore.id)?.name).toBe("Inner");
  expect(data.cards.some(c => c.id === "wave")).toBe(true);
});

test("context menu recolors/duplicates/deletes cards and creates + inline-edits Markdown text cards", async ({ page }) => {
  await page.goto("/");
  const note = card(page, "note");
  const noteCenter = await center(note);

  // Right-click single card -> recolor Rose
  await page.mouse.click(noteCenter.x, noteCenter.y, { button: "right" });
  await page.getByRole("menuitemradio", { name: "Rose color" }).click();
  let data = await exported(page);
  expect(data.cards.find(c => c.id === "note")?.color).toBe("rose");

  // Right-click open blank canvas -> New text card -> type Markdown -> commit with Ctrl/Meta+Enter
  const waveBox = (await card(page, "wave").boundingBox())!;
  const expBox = (await card(page, "experiment").boundingBox())!;
  const blankX = waveBox.x + 20;
  const blankY = (waveBox.y + waveBox.height + expBox.y) / 2 - 20;
  await page.mouse.click(blankX, blankY, { button: "right" });
  await page.getByRole("menuitem", { name: "New text card" }).click();

  const editor = page.getByRole("textbox", { name: "Card text" });
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.type("## Fresh idea");
  await expect(editor.locator('[data-content-type="heading"][data-level="2"]')).toContainText("Fresh idea");
  await page.keyboard.press("Enter");
  await page.keyboard.type("With **Markdown** and ==key point==");
  await expect(editor.locator("strong")).toHaveText("Markdown");
  await expect(editor.locator("mark")).toHaveText("key point");
  await page.keyboard.press("Control+Enter");
  await expect(editor).toHaveCount(0);

  data = await exported(page);
  const created = data.cards.at(-1)!;
  expect(created.kind).toBe("text");
  expect(created.content).toBe("## Fresh idea\n\nWith **Markdown** and ==key point==");
  // Default text card renders a transparent fill but keeps the framed border (Readspace parity)
  await expect(card(page, created.id).locator(".q-frame")).toHaveAttribute("data-color", "default");
  await expect(card(page, created.id).locator(".q-frame")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(card(page, created.id).locator(".q-frame")).not.toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");

  // Single-click the text card to enter live BlockNote editing immediately (matching Readspace)
  const createdCard = card(page, created.id);
  const cp = await center(createdCard);
  await page.mouse.click(cp.x, cp.y);
  await expect(editor).toBeVisible();
  // First Ctrl+A selects the current block; second Ctrl+A selects the entire card document.
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("Updated note");
  await page.keyboard.press("Control+Enter");
  await expect(editor).toHaveCount(0);
  data = await exported(page);
  expect(data.cards.find(c => c.id === created.id)?.content).toBe("Updated note");

  // Delete the created text card via right-click context menu
  await page.mouse.click(cp.x, cp.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  data = await exported(page);
  expect(data.cards.some(c => c.id === created.id)).toBe(false);

  // Double-click blank canvas creates a text card and opens inline BlockNote editor
  await page.mouse.dblclick(blankX, blankY);
  await expect(editor).toBeVisible();
  await page.keyboard.type("From double-click");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(page.locator(".q-node")).toHaveCount(7);
  expect((await exported(page)).cards.at(-1)?.content).toBe("From double-click");
  // Focus returns to board with the card selected so Backspace immediately deletes it
  await page.locator(".q-board").focus();
  await page.keyboard.press("Backspace");
  await expect(page.locator(".q-node")).toHaveCount(6);
  data = await exported(page);
  expect(data.cards.some(c => c.content === "From double-click")).toBe(false);

  // Toolbar Text button creates a text card on click and returns to Select tool
  await tool(page, "Text").click();
  await expect(tool(page, "Text")).toHaveAttribute("aria-pressed", "true");
  await page.mouse.click(blankX, blankY);
  await expect(editor).toBeVisible();
  await expect(tool(page, "Select")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.type("From toolbar");
  await page.keyboard.press("Control+Enter");
  data = await exported(page);
  expect(data.cards.at(-1)?.content).toBe("From toolbar");
});

test("single-click editor preserves untouched undo history, supports nested Tab lists, divider continuation, and auto-height", async ({ page }) => {
  await page.goto("/");
  const note = card(page, "note");
  const noteCenter = await center(note);

  // Clicking a card enters live BlockNote editing; pressing Escape without editing leaves Undo disabled
  await page.mouse.click(noteCenter.x, noteCenter.y);
  const editor = page.getByRole("textbox", { name: "Card text" });
  await expect(editor).toBeVisible();
  await expect(note.getByRole("textbox", { name: "Note title" })).toHaveValue("Sound waves");
  await expect(editor.locator("mark")).toHaveText("air pressure");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(note.locator("h1.note-preview-title")).toHaveText("Sound waves");
  await expect(tool(page, "Undo")).toBeDisabled();

  // Create a new card and verify nested bullets (Tab indent), divider caret continuation, and auto-height growth
  const waveBox = (await card(page, "wave").boundingBox())!;
  const expBox = (await card(page, "experiment").boundingBox())!;
  await page.mouse.dblclick(waveBox.x + 20, (waveBox.y + waveBox.height + expBox.y) / 2 - 20);
  await expect(editor).toBeVisible();
  await page.keyboard.type("- Parent");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Child");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.type("---");
  await page.keyboard.type("After divider");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Line 4");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Line 5");
  await page.keyboard.press("Control+Enter");
  await expect(editor).toHaveCount(0);

  const data = await exported(page);
  const created = data.cards.at(-1)!;
  expect(created.content).toBe("- Parent\n  - Child\n\n---\n\nAfter divider\n\nLine 4\n\nLine 5");
  expect(created.height).toBeGreaterThan(96);
});

test("resizing a selected card updates width and height in exported scene", async ({ page }) => {
  await page.goto("/");
  const note = card(page, "note");
  const before = (await exported(page)).cards[0]!;
  // Click to select
  const c = await center(note);
  await page.mouse.click(c.x, c.y);
  // Drag right edge away from the midpoint link-dot (near bottom-right corner)
  const b = (await note.boundingBox())!;
  await page.mouse.move(b.x + b.width - 1, b.y + b.height - 1);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width + 60, b.y + b.height + 40, { steps: 6 });
  await page.mouse.up();
  const after = (await exported(page)).cards[0]!;
  expect(after.width).toBeGreaterThan(before.width + 30);
  expect(after.height).toBeGreaterThan(before.height + 20);
});

test("browse-only mode isolates the layout, text and theme from the host", async ({ page }) => {
  await page.goto("/?readonly");
  const note = card(page, "note");
  await expect(note.locator("mark")).toHaveText("air pressure");
  await expect(page.locator(".q-port")).toHaveCount(0);
  const before = await exported(page);
  await move(page, note, 50, 35);
  await note.click();
  await expect(note).toHaveClass(/q-active/);
  await page.keyboard.press("Escape");
  await tool(page, "Switch theme").click();
  await expect(note.locator(".q-frame")).toHaveCSS("background-color", "rgb(23, 23, 23)");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe("visible");
  expect(await exported(page)).toEqual(before);
});

test("keyboard entry points can move and connect without dragging", async ({ page }) => {
  await page.goto("/");
  await card(page, "note").press("Shift+ArrowRight");
  await card(page, "wave").locator("[data-port=bottom]").press("Enter");
  await card(page, "experiment").locator("[data-port=top]").press("Enter");
  const result = await exported(page);
  expect(result.cards[0]!.x).toBe(10);
  expect(result.edges.at(-1)).toMatchObject({ source: "wave", target: "experiment" });
});

test.describe("touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("taps open a readable card or connect a pair without changing the original", async ({ page }) => {
    await page.goto("/");
    await card(page, "note").tap();
    await expect(page.locator(".q-reader h1")).toHaveText("Sound waves");
    await page.getByText("Back to board").tap();
    await page.getByText("Connect cards").tap();
    await card(page, "wave").tap();
    await card(page, "experiment").tap();
    const result = await exported(page);
    expect(result.edges.at(-1)).toMatchObject({
      source: "wave",
      target: "experiment",
      sourceSide: "bottom",
      targetSide: "top",
    });
    expect(result.cards[0]!.x).toBe(0);
  });
});

test("150-card view culls DOM on zoom without dropping hidden cards from the download", async ({ page }) => {
  const cards = Array.from({ length: 150 }, (_, index) => ({
    id: String(index),
    kind: "note",
    x: (index % 15) * 330,
    y: Math.floor(index / 15) * 220,
    width: 300,
    height: 200,
    title: "Note " + index,
    content: "A **bold** word.\n\n- [x] Read\n\n| A | B |\n| --- | --- |\n| 1 | 2 |",
  }));
  await page.route("**/example.ts*", route =>
    route.fulfill({
      contentType: "text/javascript",
      body: "export const initial = " + JSON.stringify({ cards, groups: [], edges: [] }),
    }),
  );
  await page.goto("/");
  await expect(page.locator(".q-node")).toHaveCount(150);
  await expect(page.locator(".q-node table")).toHaveCount(150);
  for (let i = 0; i < 5; i++) await tool(page, "Zoom in").click();
  await expect.poll(() => page.locator(".q-node").count()).toBeLessThan(60);
  expect(await page.locator(".q-node").count()).toBeGreaterThan(0);
  expect((await exported(page)).cards).toEqual(cards);
});

test("live snap, Shift lock and Control override use the actual overlay and exported geometry", async ({ page }) => {
  await page.goto("/");
  const node = card(page, "note");
  const p = await center(node);
  const overlay = page.locator("canvas[data-board-layer=overlay]");
  const ink = () =>
    overlay.evaluate((canvas: HTMLCanvasElement) => {
      const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
      let painted = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3]! > 15 && data[i]! < 30 && data[i + 2]! > 160) painted++;
      }
      return painted;
    });
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 4, p.y + 60, { steps: 4 });
  await expect.poll(ink).toBeGreaterThan(50);
  expect((await center(node)).x).toBeCloseTo(p.x, 1);
  await page.keyboard.down("Control");
  await expect.poll(ink).toBe(0);
  expect((await center(node)).x).toBeCloseTo(p.x + 4, 1);
  await page.keyboard.down("Shift");
  await expect.poll(async () => (await center(node)).x).toBeCloseTo(p.x, 1);
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  await expect.poll(ink).toBeGreaterThan(50);
  await page.mouse.up();
  await expect.poll(ink).toBe(0);
  const moved = (await exported(page)).cards[0]!;
  expect(moved.x).toBe(0);
  expect(moved.y).toBeGreaterThan(15);
});

test("Alt drag leaves the original and links in place, cancels or commits a single new id", async ({ page }) => {
  await page.goto("/");
  const node = card(page, "note");
  const before = await exported(page);
  const p = await center(node);
  for (const cancel of [true, false]) {
    await page.keyboard.down("Alt");
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 85, p.y + 50, { steps: 5 });
    await page.keyboard.up("Alt");
    await expect(page.locator(".q-ghost")).toBeVisible();
    expect(await center(node)).toEqual(p);
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(page.locator(".q-ghost")).toHaveCount(0);
    if (cancel) expect(await exported(page)).toEqual(before);
  }
  const after = await exported(page);
  expect(after.cards.slice(0, -1)).toEqual(before.cards);
  expect(after.edges).toEqual(before.edges);
  const clone = after.cards.at(-1)!;
  expect(clone.content).toBe(before.cards[0]!.content);
  expect(clone.id).not.toBe(before.cards[0]!.id);
  expect(clone.x).toBeGreaterThan(before.cards[0]!.x);
  await tool(page, "Undo").click();
  expect(await exported(page)).toEqual(before);
});

test("holding a link at the edge pans the view, Escape stops it without an edit", async ({ page }) => {
  await page.goto("/");
  const node = card(page, "wave");
  const p = await sideMidpoint(node, "bottom");
  const start = await center(node);
  const box = (await page.locator(".q-board").boundingBox())!;
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 5, p.y, { steps: 4 });
  await expect.poll(async () => (await center(node)).x).toBeLessThan(start.x - 15);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(tool(page, "Undo")).toBeDisabled();
  await tool(page, "Fit board").click();
  expect(await center(node)).toEqual(start);
});

test.describe("narrow desktop pane", () => {
  test.use({ viewport: { width: 520, height: 700 }, hasTouch: false, isMobile: false });
  test("clicking or creating a text card in a narrow desktop pane stays inline without opening mobile reader", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".q-connect-tool")).toHaveCount(0);
    await card(page, "note").click();
    await expect(page.locator(".q-reader")).toHaveCount(0);

    const box = (await page.locator(".q-board").boundingBox())!;
    await page.mouse.click(box.x + box.width - 36, box.y + 36, { button: "right" });
    await page.getByRole("menuitem", { name: "New text card" }).click();
    await expect(page.locator(".q-reader")).toHaveCount(0);
    const editor = page.getByRole("textbox", { name: "Card text" });
    await expect(editor).toBeVisible();
    await editor.fill("Inline in split pane");
    await editor.press("Control+Enter");
    await expect(page.locator(".q-reader")).toHaveCount(0);
    const result = await exported(page);
    expect(result.cards.at(-1)?.content).toBe("Inline in split pane");
  });
});

test("BoardHandle getViewport returns visible world rect and selectCard selects a newly inserted card without shifting camera", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".q-node")).toHaveCount(6);
  const before = await page.evaluate(() => (window as any).__quipuBoardDemo.getViewport());
  expect(before).not.toBeNull();
  expect(before.width).toBeGreaterThan(0);
  expect(before.height).toBeGreaterThan(0);

  await page.evaluate((vp) => {
    (window as any).__quipuBoardDemo.insertAndSelect({
      id: "inserted-mention",
      kind: "note",
      title: "Inserted note",
      content: "Placed in viewport center",
      x: Math.round(vp.center.x - 160),
      y: Math.round(vp.center.y - 90),
      width: 320,
      height: 180,
    });
  }, before);

  const inserted = card(page, "inserted-mention");
  await expect(inserted).toBeVisible();
  await expect(inserted).toHaveClass(/q-active/);
  const after = await page.evaluate(() => (window as any).__quipuBoardDemo.getViewport());
  expect(after.x).toBeCloseTo(before.x, 1);
  expect(after.y).toBeCloseTo(before.y, 1);
  expect(after.zoom).toBeCloseTo(before.zoom, 3);
});

test("card preview and active editor keep consistent layout, preserve scroll, edit note title, and unify #reference chips", async ({ page }) => {
  await page.goto("/");
  const timbre = card(page, "timbre");
  // Wait for lazy BlockNote HTML preview to hydrate (bulletListItem rendered via blocksToFullHTML).
  const previewBullet = timbre.locator('[data-content-type="bulletListItem"]').first();
  await expect(previewBullet).toBeVisible();

  const measureGeometry = async () =>
    timbre.evaluate(el => {
      const title = el.querySelector<HTMLElement>("[data-note-title-bar]");
      const blocks = Array.from(el.querySelectorAll<HTMLElement>(".bn-block-content"));
      const rootRect = el.getBoundingClientRect();
      return {
        titleTop: title ? title.getBoundingClientRect().top - rootRect.top : null,
        titleHeight: title ? title.getBoundingClientRect().height : null,
        blockRects: blocks.map(b => {
          const r = b.getBoundingClientRect();
          return { top: r.top - rootRect.top, left: r.left - rootRect.left, height: r.height };
        }),
      };
    });

  const beforeGeo = await measureGeometry();
  expect(beforeGeo.blockRects.length).toBeGreaterThanOrEqual(3);

  // Activate card into live editing and verify 1:1 geometry parity across title + paragraphs + bullets.
  const tc = await center(timbre);
  await page.mouse.click(tc.x, tc.y);
  const editor = timbre.getByRole("textbox", { name: "Card text" });
  await expect(editor).toBeVisible();
  await expect(timbre.locator('[data-handoff-ready="true"]')).toBeVisible();

  const activeGeo = await measureGeometry();
  expect(activeGeo.titleTop).toBeCloseTo(beforeGeo.titleTop!, 0);
  expect(Math.abs(activeGeo.titleHeight! - beforeGeo.titleHeight!)).toBeLessThanOrEqual(2);
  expect(activeGeo.blockRects.length).toBe(beforeGeo.blockRects.length);
  for (let i = 0; i < beforeGeo.blockRects.length; i++) {
    expect(Math.abs(activeGeo.blockRects[i]!.top - beforeGeo.blockRects[i]!.top)).toBeLessThanOrEqual(2);
    expect(Math.abs(activeGeo.blockRects[i]!.left - beforeGeo.blockRects[i]!.left)).toBeLessThanOrEqual(2);
    expect(Math.abs(activeGeo.blockRects[i]!.height - beforeGeo.blockRects[i]!.height)).toBeLessThanOrEqual(2);
  }

  // Edit note title inline via ArrowUp / title input and verify Enter jumps to body & Ctrl+Enter commits.
  const titleInput = timbre.getByRole("textbox", { name: "Note title" });
  await titleInput.click();
  await titleInput.fill("Harmonic Timbre");
  await titleInput.press("Enter");
  await expect(editor).toBeFocused();
  await page.keyboard.press("Control+Enter");
  await expect(editor).toHaveCount(0);
  await expect(timbre.locator("h1.note-preview-title")).toHaveText("Harmonic Timbre");
  const afterEdit = await exported(page);
  expect(afterEdit.cards.find(c => c.id === "timbre")?.title).toBe("Harmonic Timbre");

  // Insert a tall card with #reference chip and verify scroll preservation + chip style parity.
  const vp = await page.evaluate(() => (window as any).__quipuBoardDemo.getViewport());
  const longBody = [
    "Reference: [Sound waves](#note:sound-waves)",
    ...Array.from({ length: 14 }, (_, idx) => `Paragraph line ${idx + 1} with enough content to scroll cleanly.`),
  ].join("\n\n");
  await page.evaluate(
    ({ vp, longBody }) => {
      (window as any).__quipuBoardDemo.insertAndSelect({
        id: "scroll-ref-card",
        kind: "note",
        title: "Long card",
        content: longBody,
        x: Math.round(vp.center.x - 160),
        y: Math.round(vp.center.y - 100),
        width: 320,
        height: 200,
      });
    },
    { vp, longBody },
  );

  const longCard = card(page, "scroll-ref-card");
  const previewChip = longCard.locator('a[href="#note:sound-waves"]');
  await expect(previewChip).toBeVisible();
  const previewChipStyle = await previewChip.evaluate(el => {
    const s = getComputedStyle(el);
    return { textDecorationLine: s.textDecorationLine, backgroundColor: s.backgroundColor };
  });
  expect(previewChipStyle.textDecorationLine).toBe("none");
  expect(previewChipStyle.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");

  // Scroll the card while active, then click into edit mode and verify scrollTop + chip parity persist.
  const lc = await center(longCard);
  await page.mouse.move(lc.x, lc.y);
  await page.mouse.wheel(0, 180);
  await expect.poll(() => longCard.locator(".q-frame").evaluate(el => el.scrollTop)).toBeGreaterThan(60);
  const savedScroll = await longCard.locator(".q-frame").evaluate(el => el.scrollTop);

  await page.mouse.click(lc.x, lc.y);
  await expect(longCard.getByRole("textbox", { name: "Card text" })).toBeVisible();
  await expect
    .poll(() => longCard.locator(".q-frame").evaluate(el => el.scrollTop))
    .toBeGreaterThan(Math.max(10, savedScroll - 40));

  const activeChipStyle = await longCard.locator('a[href="#note:sound-waves"]').evaluate(el => {
    const s = getComputedStyle(el);
    return { textDecorationLine: s.textDecorationLine, backgroundColor: s.backgroundColor };
  });
  expect(activeChipStyle.textDecorationLine).toBe("none");
  expect(activeChipStyle.backgroundColor).toBe(previewChipStyle.backgroundColor);
});

test("untitled cards and text cards never inject a phantom Untitled header on activation or no-op blur", async ({ page }) => {
  await page.goto("/");
  await expect(card(page, "timbre")).toBeVisible();
  const vp = await page.evaluate(() => (window as any).__quipuBoardDemo.getViewport());
  expect(vp).not.toBeNull();

  await page.evaluate(({ vp }) => {
    (window as any).__quipuBoardDemo.insertAndSelect({
      id: "untitled-note-card",
      kind: "note",
      content: "Published Essay\n\nMarkdown + linked canvas",
      x: Math.round(vp.center.x - 120),
      y: Math.round(vp.center.y - 60),
      width: 240,
      height: 110,
    });
  }, { vp });

  const untitledNote = card(page, "untitled-note-card");
  await expect(untitledNote.locator(".bn-block-content").first()).toBeVisible();
  await expect(untitledNote.locator("[data-note-title-bar]")).toHaveCount(0);

  const beforeTop = await untitledNote.evaluate(el => {
    const firstBlock = el.querySelector<HTMLElement>(".bn-block-content");
    return firstBlock ? firstBlock.getBoundingClientRect().top - el.getBoundingClientRect().top : null;
  });
  expect(beforeTop).not.toBeNull();

  // Click into edit mode: no phantom Untitled title bar, 1:1 body position.
  const c = await center(untitledNote);
  await page.mouse.click(c.x, c.y);
  await expect(untitledNote.getByRole("textbox", { name: "Card text" })).toBeVisible();
  await expect(untitledNote.locator('[data-handoff-ready="true"]')).toBeVisible();
  await expect(untitledNote.locator("[data-note-title-bar]")).toHaveCount(0);

  const activeTop = await untitledNote.evaluate(el => {
    const firstBlock = el.querySelector<HTMLElement>(".bn-block-content");
    return firstBlock ? firstBlock.getBoundingClientRect().top - el.getBoundingClientRect().top : null;
  });
  expect(activeTop).not.toBeNull();
  expect(Math.abs(activeTop! - beforeTop!)).toBeLessThanOrEqual(2);

  // Blur without editing: card must still have no title (never mutated to "Untitled").
  await page.keyboard.press("Escape");
  await expect(untitledNote.getByRole("textbox", { name: "Card text" })).toHaveCount(0);
  await expect(untitledNote.locator("[data-note-title-bar]")).toHaveCount(0);
  const sceneAfter = await exported(page);
  expect(sceneAfter.cards.find(item => item.id === "untitled-note-card")?.title).toBeUndefined();

  // Empty-string titled note shows matching muted placeholder color in preview and stays clean on body-only blur.
  await page.evaluate(({ vp }) => {
    (window as any).__quipuBoardDemo.insertAndSelect({
      id: "empty-title-note",
      kind: "note",
      title: "",
      content: "Body text",
      x: Math.round(vp.center.x + 160),
      y: Math.round(vp.center.y - 60),
      width: 240,
      height: 140,
    });
  }, { vp });

  const emptyTitled = card(page, "empty-title-note");
  const previewTitle = emptyTitled.locator("h1.note-preview-title");
  await expect(previewTitle).toHaveText("Untitled");
  await expect(previewTitle).toHaveAttribute("data-empty", "true");

  const bodyBlock = emptyTitled.locator(".bn-block-content").first();
  await expect(bodyBlock).toBeVisible();
  const bb = await center(bodyBlock);
  await page.mouse.click(bb.x, bb.y);
  await expect(emptyTitled.getByRole("textbox", { name: "Card text" })).toBeVisible();
  await expect(emptyTitled.getByRole("textbox", { name: "Note title" })).toBeVisible();

  // Escape without editing title or body leaves title as "" instead of mutating to "Untitled".
  await page.keyboard.press("Escape");
  await expect(emptyTitled.getByRole("textbox", { name: "Card text" })).toHaveCount(0);
  const sceneFinal = await exported(page);
  expect(sceneFinal.cards.find(item => item.id === "empty-title-note")?.title).toBe("");
});


test("BoardHandle focusCard animates camera smoothly in center/reveal modes and applies enter transition", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".q-node")).toHaveCount(6);

  const initialVp = await page.evaluate(() => (window as any).__quipuBoardDemo.getViewport());
  expect(initialVp).not.toBeNull();

  // Insert an off-screen card and reveal+enter it smoothly.
  await page.evaluate((vp) => {
    (window as any).__quipuBoardDemo.insertAndFocus(
      {
        id: "smooth-mention-card",
        kind: "note",
        title: "Smooth Mention",
        content: "Revealed with smooth camera pan and entrance transition",
        x: Math.round(vp.x + vp.width + 420),
        y: Math.round(vp.center.y - 90),
        width: 320,
        height: 180,
      },
      { mode: "reveal", animate: true, animateMs: 240, enter: true },
    );
  }, initialVp);

  const smoothCard = card(page, "smooth-mention-card");
  await expect(smoothCard).toBeVisible();
  await expect(smoothCard).toHaveClass(/q-entering/);
  await expect(smoothCard).toHaveClass(/q-active/);

  // Wait for camera animation to settle and confirm card is centered while keeping comfortable zoom.
  await expect
    .poll(async () => {
      const vp = await page.evaluate(() => (window as any).__quipuBoardDemo.getViewport());
      return Math.abs(vp.center.x - (initialVp.x + initialVp.width + 420 + 160));
    })
    .toBeLessThan(8);

  const settledVp = await page.evaluate(() => (window as any).__quipuBoardDemo.getViewport());
  expect(settledVp.zoom).toBeCloseTo(initialVp.zoom, 2);
});

test("highlight cards support inline note editing while keeping source and quote read-only", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".q-node")).toHaveCount(6);

  const vp = await page.evaluate(() => (window as any).__quipuBoardDemo.getViewport());
  expect(vp).not.toBeNull();

  await page.evaluate(({ vp }) => {
    (window as any).__quipuBoardDemo.insertAndSelect({
      id: "hl-edit-card",
      kind: "highlight",
      title: "Designing Calm Technology",
      quote: "Technology should inform and create calm.",
      content: "",
      x: Math.round(vp.center.x - 160),
      y: Math.round(vp.center.y - 90),
      width: 320,
      height: 180,
    });
  }, { vp });

  const hl = card(page, "hl-edit-card");
  await expect(hl.locator(".q-source")).toHaveText("Designing Calm Technology");
  await expect(hl.locator(".quipu-highlight-quote")).toHaveText("Technology should inform and create calm.");
  await expect(hl.locator("[data-note-title-bar]")).toHaveCount(0);

  const beforeQuoteTop = await hl.evaluate(el => {
    const quote = el.querySelector<HTMLElement>(".quipu-highlight-quote");
    return quote ? quote.getBoundingClientRect().top - el.getBoundingClientRect().top : null;
  });
  expect(beforeQuoteTop).not.toBeNull();

  // Click the quote area: opens note editor with read-only header intact and no phantom title bar.
  const qc = await center(hl.locator(".quipu-highlight-quote"));
  await page.mouse.click(qc.x, qc.y);
  const editor = hl.getByRole("textbox", { name: "Highlight note" });
  await expect(editor).toBeVisible();
  await expect(hl.locator('[data-handoff-ready="true"]')).toBeVisible();
  await expect(hl.locator(".q-source")).toHaveText("Designing Calm Technology");
  await expect(hl.locator(".quipu-highlight-quote")).toHaveText("Technology should inform and create calm.");
  await expect(hl.locator("[data-note-title-bar]")).toHaveCount(0);

  const activeQuoteTop = await hl.evaluate(el => {
    const quote = el.querySelector<HTMLElement>(".quipu-highlight-quote");
    return quote ? quote.getBoundingClientRect().top - el.getBoundingClientRect().top : null;
  });
  expect(activeQuoteTop).not.toBeNull();
  expect(Math.abs(activeQuoteTop! - beforeQuoteTop!)).toBeLessThanOrEqual(2);

  // Escape without editing leaves content unchanged.
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  const untouched = await exported(page);
  expect(untouched.cards.find(item => item.id === "hl-edit-card")?.content).toBe("");

  // Re-enter, type a note, and commit with Cmd/Ctrl+Enter.
  await page.mouse.click(qc.x, qc.y);
  await expect(editor).toBeVisible();
  await page.keyboard.type("Great framing for calm UI.");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(editor).toHaveCount(0);

  const saved = await exported(page);
  const updated = saved.cards.find(item => item.id === "hl-edit-card");
  expect(updated?.title).toBe("Designing Calm Technology");
  expect(updated?.quote).toBe("Technology should inform and create calm.");
  expect(updated?.content).toBe("Great framing for calm UI.");
  await expect(hl.locator(".bn-block-content").first()).toContainText("Great framing for calm UI.");
});

test("nested list guide line runs continuously beside wrapped parent lines", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const host = document.createElement("div");
    host.className = "q-ui";
    host.id = "list-guide-test-host";
    host.style.cssText =
      "position:fixed;inset:40px auto auto 40px;width:440px;padding:24px;background:#fff;color:#111;z-index:99999;border:1px solid #ddd;border-radius:12px;";
    host.innerHTML = `
      <div class="bn-container bn-default-styles">
        <div class="bn-editor">
          <div class="bn-block-group" data-node-type="blockGroup">
            <div class="bn-block-outer" data-node-type="blockOuter" data-id="b1">
              <div class="bn-block" data-node-type="blockContainer">
                <div class="bn-block-content" data-content-type="bulletListItem">
                  <p class="bn-inline-content"><strong>No spinners for basic work:</strong> Opening a note, searching, or rearranging a canvas should feel instantaneous.</p>
                </div>
                <div class="bn-block-group" data-node-type="blockGroup">
                  <div class="bn-block-outer" data-node-type="blockOuter" data-id="b1-1">
                    <div class="bn-block" data-node-type="blockContainer">
                      <div class="bn-block-content" data-content-type="bulletListItem">
                        <p class="bn-inline-content"><strong>Longevity over lock-in:</strong> Plain Markdown, JSON Canvas, and EPUB remain readable decades after any single app disappears.</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div class="bn-block-outer" data-node-type="blockOuter" data-id="n1">
              <div class="bn-block" data-node-type="blockContainer">
                <div class="bn-block-content" data-content-type="numberedListItem" data-index="1">
                  <p class="bn-inline-content">Numbered parent item that wraps across multiple lines to verify continuity.</p>
                </div>
                <div class="bn-block-group" data-node-type="blockGroup">
                  <div class="bn-block-outer" data-node-type="blockOuter" data-id="n1-1">
                    <div class="bn-block" data-node-type="blockContainer">
                      <div class="bn-block-content" data-content-type="numberedListItem" data-index="1">
                        <p class="bn-inline-content">Nested numbered child item.</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div class="bn-block-outer" data-node-type="blockOuter" data-id="c1">
              <div class="bn-block" data-node-type="blockContainer">
                <div class="bn-block-content" data-content-type="checkListItem" data-checked="false">
                  <div><input type="checkbox" /></div>
                  <p class="bn-inline-content">Checklist parent item that wraps across multiple lines to verify continuity.</p>
                </div>
                <div class="bn-block-group" data-node-type="blockGroup">
                  <div class="bn-block-outer" data-node-type="blockOuter" data-id="c1-1">
                    <div class="bn-block" data-node-type="blockContainer">
                      <div class="bn-block-content" data-content-type="checkListItem" data-checked="false">
                        <div><input type="checkbox" /></div>
                        <p class="bn-inline-content">Nested checklist child item.</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div class="bn-block-outer" data-node-type="blockOuter" data-id="b2">
              <div class="bn-block" data-node-type="blockContainer">
                <div class="bn-block-content" data-content-type="bulletListItem">
                  <p class="bn-inline-content"><strong>Offline by default:</strong> Reading and writing on a train should work identically to sitting at a desk.</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(host);
  });

  const host = page.locator("#list-guide-test-host");
  await expect(host).toBeVisible();

  const metrics = await host.evaluate(el => {
    const result: Record<string, {
      parentHeight: number;
      contentHeight: number;
      childGroupTop: number;
      afterContent: string;
      afterLeft: number;
      afterTop: number;
      afterHeight: number;
      afterBorderLeft: string;
      childBeforeContent: string;
    }> = {};
    for (const id of ["b1", "n1", "c1"]) {
      const outer = el.querySelector<HTMLElement>(`.bn-block-outer[data-id="${id}"]`)!;
      const block = outer.querySelector<HTMLElement>(":scope > .bn-block")!;
      const content = block.querySelector<HTMLElement>(":scope > .bn-block-content")!;
      const group = block.querySelector<HTMLElement>(":scope > .bn-block-group")!;
      const child = group.querySelector<HTMLElement>(":scope > .bn-block-outer")!;
      const after = getComputedStyle(block, "::after");
      const childBefore = getComputedStyle(child, "::before");
      const blockRect = block.getBoundingClientRect();
      const groupRect = group.getBoundingClientRect();
      result[id] = {
        parentHeight: blockRect.height,
        contentHeight: content.getBoundingClientRect().height,
        childGroupTop: groupRect.top - blockRect.top,
        afterContent: after.content,
        afterLeft: parseFloat(after.left),
        afterTop: parseFloat(after.top),
        afterHeight: parseFloat(after.height),
        afterBorderLeft: after.borderLeftWidth,
        childBeforeContent: childBefore.content,
      };
    }
    return result;
  });

  for (const id of ["b1", "n1", "c1"]) {
    const m = metrics[id]!;
    // Parent text wrapped to multiple lines so contentHeight > 45px.
    expect(m.contentHeight).toBeGreaterThan(45);
    expect(m.afterContent).toBe('""');
    expect(m.afterLeft).toBeCloseTo(9.5, 1);
    expect(m.afterBorderLeft).toBe("1px");
    // Starts right below line 1 (~27px at 16px body), well above childGroupTop!
    expect(m.afterTop).toBeLessThan(m.childGroupTop - 20);
    expect(m.afterTop + m.afterHeight).toBeCloseTo(m.parentHeight, 1);
    // Child ::before guide is suppressed so there is no double-drawn line.
    expect(m.childBeforeContent).toBe("none");
  }

  // Collapsed bullet hides both child group and parent guide line.
  await host.evaluate(el => {
    el.querySelector('.bn-block-outer[data-id="b1"]')!.setAttribute("data-bullet-collapsed", "true");
  });
  const collapsedAfter = await host.evaluate(el => {
    const block = el.querySelector('.bn-block-outer[data-id="b1"] > .bn-block')!;
    return getComputedStyle(block, "::after").content;
  });
  expect(collapsedAfter).toBe("none");
});

test("edge label editor stays single-line for CJK, keeps preview metrics, and matches colored edge border", async ({ page }) => {
  await page.goto("/");
  const noteRight = await sideMidpoint(card(page, "note"), "right");
  const waveLeft = await sideMidpoint(card(page, "wave"), "left");
  const midX = (noteRight.x + waveLeft.x) / 2;
  const midY = (noteRight.y + waveLeft.y) / 2;

  // Select edge and recolor to Green
  await page.mouse.click(midX, midY);
  const menu = page.getByRole("menu", { name: "Connection menu" });
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitemradio", { name: "Green color" }).click();
  await menu.getByRole("menuitem", { name: "Edit connection label" }).click();

  const labelInput = page.getByRole("textbox", { name: "Connection label" });
  await expect(labelInput).toBeVisible();

  // Check colored edge border, no box-shadow, and matching theme background/text
  const visual = await labelInput.evaluate(el => {
    const cs = getComputedStyle(el);
    return {
      borderColor: cs.borderColor,
      boxShadow: cs.boxShadow,
      paddingTop: cs.paddingTop,
      paddingBottom: cs.paddingBottom,
    };
  });
  expect(visual.boxShadow).toBe("none");
  expect(visual.paddingTop).toBe("3px");
  expect(visual.paddingBottom).toBe("3px");
  // Green swatch border differs from default selection blue rgb(0, 89, 220)
  expect(visual.borderColor).not.toBe("rgb(0, 89, 220)");

  // Measure single-line CJK labels (including 4-char and 12-char) against canvas font metrics
  for (const sample of ["降低成本", "这是一个十二个字的中文测试"]) {
    await labelInput.fill(sample);
    const metrics = await labelInput.evaluate((el, text) => {
      const ta = el as HTMLTextAreaElement;
      const c = document.createElement("canvas").getContext("2d")!;
      c.font = '500 14px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", sans-serif';
      const expectedW = Math.ceil(c.measureText(text).width + 16);
      return {
        offsetW: ta.offsetWidth,
        offsetH: ta.offsetHeight,
        scrollH: ta.scrollHeight,
        expectedW,
      };
    }, sample);
    expect(metrics.offsetH).toBe(26);
    expect(metrics.scrollH + 2).toBeLessThanOrEqual(26);
    expect(Math.abs(metrics.offsetW - metrics.expectedW)).toBeLessThanOrEqual(2);
  }

  // Multi-line CJK text stays consistent in height between editor and expected pill lines
  const longCjk = "这是一个比较长的中文连线标签用来测试自动换行是否与预览完全一致";
  await labelInput.fill(longCjk);
  const multiMetrics = await labelInput.evaluate((el, text) => {
    const ta = el as HTMLTextAreaElement;
    const c = document.createElement("canvas").getContext("2d")!;
    c.font = '500 14px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", sans-serif';
    // Rough line count check at 220px limit
    let lines = 1;
    let cur = "";
    for (const ch of Array.from(text)) {
      if (c.measureText(cur + ch).width > 220 && cur) {
        lines += 1;
        cur = ch;
      } else {
        cur += ch;
      }
    }
    const expectedH = lines * 18 + 8;
    return {
      offsetH: ta.offsetHeight,
      scrollH: ta.scrollHeight,
      expectedH,
      lines,
    };
  }, longCjk);
  expect(multiMetrics.lines).toBeGreaterThanOrEqual(2);
  expect(multiMetrics.offsetH).toBe(multiMetrics.expectedH);

  await labelInput.press("Enter");
  await expect(labelInput).toHaveCount(0);
  const data = await exported(page);
  expect(data.edges[0]?.label).toBe(longCjk);

  // Re-open editor by clicking midpoint again and confirm height matches
  await page.mouse.click(midX, midY);
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: "Edit connection label" }).click();
  await expect(labelInput).toBeVisible();
  const reopenH = await labelInput.evaluate(el => (el as HTMLTextAreaElement).offsetHeight);
  expect(reopenH).toBe(multiMetrics.expectedH);
});

test("neutral ink checklist styles render cleanly in light and dark themes and stay aligned at x=10px", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const existing = document.getElementById("checklist-style-test-host");
    if (existing) existing.remove();
    const host = document.createElement("div");
    host.id = "checklist-style-test-host";
    host.style.cssText = "position:fixed;left:40px;top:40px;width:420px;display:grid;gap:16px;z-index:9999;";
    host.innerHTML = ["light", "dark"].map(theme => `
      <div class="q-ui" data-theme="${theme}" style="padding:16px;background:${theme === "dark" ? "#1e1e1e" : "#ffffff"};">
        <div class="bn-editor">
          <div class="bn-block-group" data-node-type="blockGroup">
            <div class="bn-block-outer" data-node-type="blockOuter" data-id="${theme}-done">
              <div class="bn-block" data-node-type="blockContainer">
                <div class="bn-block-content" data-content-type="checkListItem" data-checked="true">
                  <div><input type="checkbox" checked readonly /></div>
                  <p class="bn-inline-content">Completed task</p>
                </div>
              </div>
            </div>
            <div class="bn-block-outer" data-node-type="blockOuter" data-id="${theme}-todo">
              <div class="bn-block" data-node-type="blockContainer">
                <div class="bn-block-content" data-content-type="checkListItem" data-checked="false">
                  <div><input type="checkbox" readonly /></div>
                  <p class="bn-inline-content">Open task</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `).join("");
    document.body.appendChild(host);
  });

  const result = await page.locator("#checklist-style-test-host").evaluate(host => {
    const inspect = (theme: string) => {
      const scope = host.querySelector<HTMLElement>(`.q-ui[data-theme="${theme}"]`)!;
      const doneContent = scope.querySelector<HTMLElement>(`[data-id="${theme}-done"] .bn-block-content`)!;
      const doneInput = doneContent.querySelector<HTMLInputElement>("input")!;
      const doneText = doneContent.querySelector<HTMLElement>(".bn-inline-content")!;
      const todoContent = scope.querySelector<HTMLElement>(`[data-id="${theme}-todo"] .bn-block-content`)!;
      const todoInput = todoContent.querySelector<HTMLInputElement>("input")!;
      const todoText = todoContent.querySelector<HTMLElement>(".bn-inline-content")!;
      const todoContentRect = todoContent.getBoundingClientRect();
      const todoInputRect = todoInput.getBoundingClientRect();
      const doneInputStyle = getComputedStyle(doneInput);
      const todoInputStyle = getComputedStyle(todoInput);
      const doneTextStyle = getComputedStyle(doneText);
      const todoTextStyle = getComputedStyle(todoText);
      return {
        todoAppearance: todoInputStyle.appearance,
        todoWidth: todoInputRect.width,
        todoHeight: todoInputRect.height,
        todoRadius: todoInputStyle.borderRadius,
        todoBg: todoInputStyle.backgroundColor,
        todoBgImage: todoInputStyle.backgroundImage,
        todoCenterX: (todoInputRect.left - todoContentRect.left) + todoInputRect.width / 2,
        doneBg: doneInputStyle.backgroundColor,
        doneBgImage: doneInputStyle.backgroundImage,
        doneTextLine: doneTextStyle.textDecorationLine,
        doneTextColor: doneTextStyle.color,
        todoTextColor: todoTextStyle.color,
        doneTextDecorationColor: doneTextStyle.textDecorationColor,
        rootFg: getComputedStyle(scope).color,
      };
    };
    return { light: inspect("light"), dark: inspect("dark") };
  });

  for (const theme of ["light", "dark"] as const) {
    const m = result[theme];
    expect(m.todoAppearance).toBe("none");
    expect(m.todoWidth).toBe(15);
    expect(m.todoHeight).toBe(15);
    expect(m.todoRadius).toBe("4px");
    expect(m.todoBg).toBe("rgba(0, 0, 0, 0)");
    expect(m.todoBgImage).toBe("none");
    expect(Math.abs(m.todoCenterX - 10)).toBeLessThanOrEqual(0.5);
    expect(m.doneBg).toBe(m.rootFg);
    expect(m.doneBgImage).toContain("data:image/svg+xml");
    expect(m.doneTextLine).toContain("line-through");
    expect(m.doneTextColor).not.toBe(m.todoTextColor);
    expect(m.doneTextDecorationColor).not.toBe(m.todoTextColor);
  }
  expect(result.light.doneBgImage).toContain("%23fafafa");
  expect(result.dark.doneBgImage).toContain("%23181818");
});
