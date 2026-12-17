import { useTranslation } from "react-i18next";
import { MOVE_CLASS_INFO, MOVE_CLASSES, type MoveClass } from "@/utils/moveClass";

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

// Icons from src/assets/move-icons/private (git-ignored; see the README there).
// A file is named after its label, or after an alias below.
const ICON_ALIASES: Record<string, MoveClass> = {
  great_find: "great",
  missed_win: "miss",
};

const privateIconFiles = import.meta.glob<string>(
  "../../assets/move-icons/private/*.{svg,png,webp}",
  { eager: true, query: "?url", import: "default" },
);

export const PRIVATE_MOVE_ICONS: Partial<Record<MoveClass, string>> = {};
for (const [path, url] of Object.entries(privateIconFiles)) {
  const name = path.split("/").pop()!.replace(/\.[^.]+$/, "");
  const moveClass = ICON_ALIASES[name] ?? name;
  if ((MOVE_CLASSES as readonly string[]).includes(moveClass)) {
    PRIVATE_MOVE_ICONS[moveClass as MoveClass] = url;
  }
}

// Icon for a move label: the private image if there is one, otherwise a
// placeholder coloured circle with a short symbol. `size` is in pixels, or
// "100%" to fill the parent (used on the board).
function MoveClassIcon({ moveClass, size = 16 }: { moveClass: MoveClass; size?: number | "100%" }) {
  const getLabel = useMoveClassLabel();
  const { color, symbol } = MOVE_CLASS_INFO[moveClass];
  const label = getLabel(moveClass);
  const privateIcon = PRIVATE_MOVE_ICONS[moveClass];
  if (privateIcon) {
    return (
      <img
        src={privateIcon}
        alt={label}
        title={label}
        width={size}
        height={size}
        draggable={false}
        style={{ display: "block", flexShrink: 0, objectFit: "contain" }}
      />
    );
  }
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
