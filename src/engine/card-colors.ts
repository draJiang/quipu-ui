import type { ColorScheme } from "./types.js";

export const CARD_COLORS = ["default", "blue", "green", "amber", "rose"] as const;
export type CardColor = (typeof CARD_COLORS)[number];
export type TintedCardColor = Exclude<CardColor, "default">;

export interface CardColorPalette {
  id: CardColor;
  label: string;
  surface: Record<ColorScheme, {
    bg: string;
    border: string;
    fg: string;
    muted: string;
    link: string;
  }>;
  swatch: Record<ColorScheme, {
    fill: string;
    border: string;
    check: string;
  }>;
}

const TINTED_SET = new Set<string>(["blue", "green", "amber", "rose"]);

export function isCardColor(value: unknown): value is CardColor {
  return typeof value === "string" && (value === "default" || TINTED_SET.has(value));
}

export function normalizeCardColor(value: unknown): CardColor {
  return isCardColor(value) ? value : "default";
}

export function storedCardColor(value: unknown): TintedCardColor | undefined {
  return typeof value === "string" && TINTED_SET.has(value) ? (value as TintedCardColor) : undefined;
}

export const CARD_COLOR_PALETTE: Record<CardColor, CardColorPalette> = {
  default: {
    id: "default",
    label: "Default",
    surface: {
      light: { bg: "#ffffff", border: "#e5e5e5", fg: "#171717", muted: "#525252", link: "#1d4ed8" },
      dark: { bg: "#171717", border: "#2e2e2e", fg: "#f5f5f5", muted: "#b0b0b8", link: "#93c5fd" },
    },
    swatch: {
      light: { fill: "#ffffff", border: "#8c8c8c", check: "#171717" },
      dark: { fill: "#171717", border: "#737373", check: "#f5f5f5" },
    },
  },
  blue: {
    id: "blue",
    label: "Blue",
    surface: {
      light: { bg: "#eef4fc", border: "#bdd3f0", fg: "#171717", muted: "#525252", link: "#1d4ed8" },
      dark: { bg: "#172233", border: "#2c4466", fg: "#f5f5f5", muted: "#b0b0b8", link: "#93c5fd" },
    },
    swatch: {
      light: { fill: "#dceafe", border: "#2563eb", check: "#171717" },
      dark: { fill: "#1e3352", border: "#60a5fa", check: "#f5f5f5" },
    },
  },
  green: {
    id: "green",
    label: "Green",
    surface: {
      light: { bg: "#edf7f0", border: "#b7dfc5", fg: "#171717", muted: "#525252", link: "#1d4ed8" },
      dark: { bg: "#16261d", border: "#284836", fg: "#f5f5f5", muted: "#b0b0b8", link: "#93c5fd" },
    },
    swatch: {
      light: { fill: "#d8f5e3", border: "#15803d", check: "#171717" },
      dark: { fill: "#1a3827", border: "#4ade80", check: "#f5f5f5" },
    },
  },
  amber: {
    id: "amber",
    label: "Amber",
    surface: {
      light: { bg: "#fcf6e6", border: "#e8d39b", fg: "#171717", muted: "#525252", link: "#1d4ed8" },
      dark: { bg: "#292114", border: "#4d3d22", fg: "#f5f5f5", muted: "#b0b0b8", link: "#93c5fd" },
    },
    swatch: {
      light: { fill: "#fbecc4", border: "#b45309", check: "#171717" },
      dark: { fill: "#3b2c15", border: "#fbbf24", check: "#f5f5f5" },
    },
  },
  rose: {
    id: "rose",
    label: "Rose",
    surface: {
      light: { bg: "#fcf0f2", border: "#eec2c9", fg: "#171717", muted: "#525252", link: "#1d4ed8" },
      dark: { bg: "#2b181f", border: "#522b38", fg: "#f5f5f5", muted: "#b0b0b8", link: "#93c5fd" },
    },
    swatch: {
      light: { fill: "#fce0e5", border: "#be123c", check: "#171717" },
      dark: { fill: "#3e1d28", border: "#fb7185", check: "#f5f5f5" },
    },
  },
};
