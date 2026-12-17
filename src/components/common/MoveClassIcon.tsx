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
      case "blunder":
        return t("Board.Analysis.Class.Blunder");
    }
  };
}

// Placeholder icon for a move label: a coloured circle with a short symbol.
function MoveClassIcon({ moveClass, size = 16 }: { moveClass: MoveClass; size?: number }) {
  const getLabel = useMoveClassLabel();
  const { color, symbol } = MOVE_CLASS_INFO[moveClass];
  const label = getLabel(moveClass);
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        width: size,
        height: size,
        borderRadius: "50%",
        backgroundColor: color,
        color: "white",
        fontSize: size * (symbol.length > 1 ? 0.5 : 0.62),
        fontWeight: 700,
        lineHeight: 1,
        letterSpacing: symbol.length > 1 ? -0.5 : 0,
        verticalAlign: "middle",
      }}
    >
      {symbol}
    </span>
  );
}

export default MoveClassIcon;
