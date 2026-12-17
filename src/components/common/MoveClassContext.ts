import { createContext, useContext } from "react";

// Game-review labels (icons in the move list and on the board) are an
// Analysis tab feature. Only BoardAnalysis turns this on; the Play tab,
// puzzles and database previews keep the plain move symbols.
export const ShowMoveClassesContext = createContext(false);

export function useShowMoveClasses() {
    return useContext(ShowMoveClassesContext);
}
