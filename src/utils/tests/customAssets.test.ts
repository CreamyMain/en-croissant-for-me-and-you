import { expect, test } from "vitest";
import { findImageFile, moveClassForFile } from "../customAssets";

test("findImageFile matches the name case-insensitively and prefers SVG", () => {
    const files = ["wp.PNG", "wP.svg", "notes.txt", "bK.jpg"];
    expect(findImageFile(files, "wP")).toBe("wP.svg");
    expect(findImageFile(files, "bk")).toBe("bK.jpg");
    expect(findImageFile(files, "bQ")).toBeNull();
    expect(findImageFile(["wP.txt"], "wP")).toBeNull();
});

test("moveClassForFile accepts label names and Chess.com aliases", () => {
    expect(moveClassForFile("best.svg")).toBe("best");
    expect(moveClassForFile("Blunder.PNG")).toBe("blunder");
    expect(moveClassForFile("great_find.svg")).toBe("great");
    expect(moveClassForFile("missed_win.webp")).toBe("miss");
    expect(moveClassForFile("checkmate_white.svg")).toBeNull();
    expect(moveClassForFile("best.txt")).toBeNull();
});
