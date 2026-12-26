"use client";

import { Check } from "lucide-react";
import type { CSSProperties, ReactElement } from "react";
import { CARD_COLOR_PALETTE, type CardColor } from "../engine/card-colors.js";
import type { ColorScheme } from "../engine/types.js";

export interface ColorSwatchProps {
  color: CardColor;
  selected: boolean;
  compact?: boolean;
  theme?: ColorScheme;
  className?: string;
}

export function ColorSwatch({
  color,
  selected,
  compact = false,
  theme = "light",
  className,
}: ColorSwatchProps): ReactElement {
  const swatch = CARD_COLOR_PALETTE[color].swatch[theme];
  const size = compact ? 16 : 24;
  const style: CSSProperties = {
    width: size,
    height: size,
    backgroundColor: swatch.fill,
    borderColor: swatch.border,
    color: swatch.check,
  };
  return (
    <span
      aria-hidden="true"
      data-color-swatch={color}
      data-compact={compact ? "true" : undefined}
      className={className ? `q-color-swatch ${className}` : "q-color-swatch"}
      style={style}
    >
      {selected && (
        <Check
          aria-hidden="true"
          size={compact ? 10 : 14}
          strokeWidth={compact ? 3 : 2.75}
        />
      )}
    </span>
  );
}
