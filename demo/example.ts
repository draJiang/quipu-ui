import type { BoardScene } from "@quipu/ui";

// A self-contained illustration so the example JSON also works offline.
function waves() {
  const canvas = document.createElement("canvas");
  canvas.width = 880;
  canvas.height = 584;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(2, 2);
  ctx.fillStyle = "#142633";
  ctx.fillRect(0, 0, 440, 292);
  ctx.fillStyle = "#94caca67";
  for (let x = 20; x < 440; x += 16) for (let y = 50; y < 260; y += 16) ctx.fillRect(x, y, 1, 1);
  for (let i = 0; i < 39; i++) {
    const t = i / 38;
    ctx.beginPath();
    for (let x = 0; x <= 440; x += 2) {
      const u = x / 440;
      const y = 146 + 15 * Math.sin(11 * u + t) +
        Math.pow(Math.sin(Math.PI * u), 2) * (83 * Math.sin(16 * u - t * 4) + 22 * Math.sin(29 * u + t * 6));
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = `hsl(${171 + t * 52} 82% ${78 - t * 12}%)`;
    ctx.lineWidth = .95;
    ctx.stroke();
  }
  ctx.fillStyle = "#e1f7f5";
  ctx.font = "bold 12px monospace";
  ctx.fillText("01   /   SUPERPOSITION", 22, 28);
  ctx.font = "11px monospace";
  ctx.fillText("PRESSURE", 22, 270);
  ctx.fillText("TIME  →", 369, 270);
  return canvas.toDataURL();
}

export const initial: BoardScene = {
  cards: [
    { id: "note", kind: "note", title: "Sound waves", x: 0, y: 15, width: 320, height: 246,
      content: "A vibrating string pushes and pulls the air around it. These tiny changes in ==air pressure== travel outward as a wave.\n\nWhat changes when we play a higher note?" },
    { id: "pitch", kind: "custom", x: 0, y: 340, width: 320, height: 205,
      title: "Frequency & pitch", data: [220, 440] },
    { id: "wave", kind: "image", x: 420, y: 0, width: 440, height: 292,
      image: waves(), alt: "Overlapping pressure waves" },
    { id: "experiment", kind: "text", x: 430, y: 395, width: 420, height: 174, color: "blue",
      content: "## Try it yourself\nStretch a rubber band across an empty box. Pluck it gently, then pull it tighter and pluck again. **What happens to the pitch?**" },
    { id: "quote", kind: "highlight", x: 964, y: 30, width: 324, height: 196,
      title: "Observation 01", quote: "A flute and a violin can play the same note. Why do they still sound different?",
      content: "Listen for the texture of the sound." },
    { id: "timbre", kind: "note", x: 964, y: 326, width: 324, height: 213, title: "Timbre",
      content: "The **mix of overtones** gives an instrument its character.\n\n- Flute · soft and airy\n- Violin · rich and bright" },
  ],
  groups: [{ id: "listen", name: "Listening notes", x: 942, y: 6, width: 368, height: 557, nodeIds: ["quote", "timbre"] }],
  edges: [
    { id: "a", source: "note", sourceSide: "right", target: "wave", targetSide: "left", arrow: "target" },
    { id: "b", source: "note", sourceSide: "bottom", target: "pitch", targetSide: "top", label: "Pitch", arrow: "target" },
    { id: "c", source: "wave", sourceSide: "right", target: "quote", targetSide: "left", arrow: "target" },
    { id: "d", source: "quote", sourceSide: "bottom", target: "timbre", targetSide: "top", label: "Tone color", arrow: "target" },
    { id: "e", source: "pitch", sourceSide: "right", target: "experiment", targetSide: "left", arrow: "target" },
  ],
};
