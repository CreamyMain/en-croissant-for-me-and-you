import { useTranslation } from "react-i18next";
import { MOVE_CLASS_INFO, type MoveClass } from "@/utils/moveClass";

// Translated name of a move label. The keys are spelled out so i18next-cli can find them.
export function useMoveClassLabel() {
  const { t } = useTranslation();
  return (moveClass: MoveClass): string => {
    switch (moveClass) {
      case "brilliant":
        return t("Board.Analysis.Class.Brilliant");
      case "great":
        return t("Board.Analysis.Class.Great");
      case "best":
        return t("Board.Analysis.Class.Best");
      case "excellent":
        return t("Board.Analysis.Class.Excellent");
      case "good":
        return t("Board.Analysis.Class.Good");
      case "book":
        return t("Board.Analysis.Class.Book");
      case "inaccuracy":
        return t("Board.Analysis.Class.Inaccuracy");
      case "mistake":
        return t("Board.Analysis.Class.Mistake");
      case "miss":
        return t("Board.Analysis.Class.Miss");
      case "blunder":
        return t("Board.Analysis.Class.Blunder");
    }
  };
}

// Placeholder icon for a move label: a coloured circle with a short symbol.
// Drawn as SVG so it stays sharp at any size; `size` is in pixels, or "100%"
// to fill the parent (used on the board).
function MoveClassIcon({ moveClass, size = 16 }: { moveClass: MoveClass; size?: number | "100%" }) {
  const getLabel = useMoveClassLabel();
  const { color, symbol } = MOVE_CLASS_INFO[moveClass];
  const label = getLabel(moveClass);
  const fontSize = symbol.length > 1 ? 50 : 62;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox="0 0 100 100"
      width={size}
      height={size}
      style={{ display: "block", flexShrink: 0, overflow: "visible" }}
    >
      <title>{label}</title>
      <circle cx="50" cy="50" r="50" fill={color} />
      <text
        x="50"
        y="50"
        dy="0.35em"
        textAnchor="middle"
        fill="white"
        fontSize={fontSize}
        fontWeight={700}
        letterSpacing={symbol.length > 1 ? -3 : 0}
        style={{ fontFamily: "system-ui, sans-serif" }}
      >
        {symbol}
      </text>
    </svg>
  );
}

export default MoveClassIcon;
