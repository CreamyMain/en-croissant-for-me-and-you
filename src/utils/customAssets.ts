import { basename, resolve } from "@tauri-apps/api/path";
import { copyFile, exists, mkdir, readDir, readFile, remove } from "@tauri-apps/plugin-fs";
import { commands } from "@/bindings";
import { MOVE_CLASSES, type MoveClass } from "./moveClass";

// Custom piece sets and move-label icons live in a `custom` folder next to the
// app, so a portable copy carries them along:
//   custom/pieces/<Set Name>/wP.svg … bK.svg
//   custom/move-icons/best.svg, blunder.png, …
// They are read while the app runs, so files added there (by hand or with the
// import buttons in Settings → Appearance) show up without rebuilding.

export const IMAGE_EXTENSIONS = ["svg", "png", "webp", "jpg", "jpeg", "gif"] as const;

const MIME_TYPES: Record<string, string> = {
    svg: "image/svg+xml",
    png: "image/png",
    webp: "image/webp",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
};

export const PIECE_FILES = [
    ["wP", "pawn", "white"],
    ["wN", "knight", "white"],
    ["wB", "bishop", "white"],
    ["wR", "rook", "white"],
    ["wQ", "queen", "white"],
    ["wK", "king", "white"],
    ["bP", "pawn", "black"],
    ["bN", "knight", "black"],
    ["bB", "bishop", "black"],
    ["bR", "rook", "black"],
    ["bQ", "queen", "black"],
    ["bK", "king", "black"],
] as const;

// Other file names accepted for a move label (Chess.com's names).
const MOVE_ICON_ALIASES: Record<string, MoveClass> = {
    great_find: "great",
    missed_win: "miss",
};

export const CUSTOM_PIECE_PREFIX = "custom:";

export type CustomPieceSet = { label: string; value: string; css: string };
export type IncompletePieceSet = { name: string; missing: string[] };
export type CustomAssets = {
    pieceSets: CustomPieceSet[];
    incompletePieceSets: IncompletePieceSet[];
    moveIcons: Partial<Record<MoveClass, string>>;
};

export const EMPTY_CUSTOM_ASSETS: CustomAssets = {
    pieceSets: [],
    incompletePieceSets: [],
    moveIcons: {},
};

async function ensureDir(path: string): Promise<string> {
    if (!(await exists(path))) {
        await mkdir(path, { recursive: true });
    }
    return path;
}

// The `custom` folder next to the app (see get_custom_dir in src-tauri/src/fs.rs).
let customDirPromise: Promise<string> | null = null;

export async function getCustomDir(kind?: "pieces" | "move-icons"): Promise<string> {
    customDirPromise ??= commands.getCustomDir().then((result) => {
        if (result.status === "error") {
            customDirPromise = null;
            throw new Error(result.error);
        }
        return result.data;
    });
    const base = await customDirPromise;
    return ensureDir(kind ? await resolve(base, kind) : base);
}

function splitName(file: string): [string, string] {
    const dot = file.lastIndexOf(".");
    if (dot <= 0) return [file, ""];
    return [file.slice(0, dot), file.slice(dot + 1).toLowerCase()];
}

function isImage(file: string): boolean {
    return (IMAGE_EXTENSIONS as readonly string[]).includes(splitName(file)[1]);
}

// Finds the file for `base` (case-insensitive) among `files`, preferring the
// extension order of IMAGE_EXTENSIONS.
export function findImageFile(files: string[], base: string): string | null {
    const wanted = base.toLowerCase();
    for (const ext of IMAGE_EXTENSIONS) {
        const match = files.find((f) => {
            const [name, e] = splitName(f);
            return name.toLowerCase() === wanted && e === ext;
        });
        if (match) return match;
    }
    return null;
}

// Move label a file name stands for, or null.
export function moveClassForFile(file: string): MoveClass | null {
    if (!isImage(file)) return null;
    const name = splitName(file)[0].toLowerCase();
    const moveClass = MOVE_ICON_ALIASES[name] ?? name;
    return (MOVE_CLASSES as readonly string[]).includes(moveClass) ? (moveClass as MoveClass) : null;
}

async function listFiles(dir: string): Promise<string[]> {
    const entries = await readDir(dir);
    return entries.filter((e) => e.isFile).map((e) => e.name);
}

// Names of every folder and file under custom/, to tell whether anything
// was added, renamed or removed since the last load.
export async function customAssetsSignature(): Promise<string> {
    const parts: string[] = [];
    const piecesDir = await getCustomDir("pieces");
    for (const entry of await readDir(piecesDir)) {
        if (!entry.isDirectory) continue;
        const files = await listFiles(await resolve(piecesDir, entry.name));
        parts.push(`${entry.name}/${files.sort().join("|")}`);
    }
    parts.sort();
    parts.push(`icons/${(await listFiles(await getCustomDir("move-icons"))).sort().join("|")}`);
    return parts.join("\n");
}

// Object URLs from the last load, freed on the next one.
let objectUrls: string[] = [];

async function toObjectUrl(path: string): Promise<string> {
    const bytes = await readFile(path);
    const type = MIME_TYPES[splitName(path)[1]] ?? "application/octet-stream";
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    objectUrls.push(url);
    return url;
}

export async function loadCustomAssets(): Promise<CustomAssets> {
    const old = objectUrls;
    objectUrls = [];

    const pieceSets: CustomPieceSet[] = [];
    const incompletePieceSets: IncompletePieceSet[] = [];
    const piecesDir = await getCustomDir("pieces");
    const setDirs = (await readDir(piecesDir))
        .filter((e) => e.isDirectory)
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b));
    for (const name of setDirs) {
        const dir = await resolve(piecesDir, name);
        const files = await listFiles(dir);
        const missing = PIECE_FILES.filter(([base]) => !findImageFile(files, base)).map(([b]) => b);
        if (missing.length > 0) {
            incompletePieceSets.push({ name, missing });
            continue;
        }
        const rules: string[] = [];
        for (const [base, role, color] of PIECE_FILES) {
            const url = await toObjectUrl(await resolve(dir, findImageFile(files, base)!));
            rules.push(`.${role}.${color} {background-image:url('${url}')}`);
        }
        pieceSets.push({ label: name, value: `${CUSTOM_PIECE_PREFIX}${name}`, css: rules.join("\n") });
    }

    const moveIcons: Partial<Record<MoveClass, string>> = {};
    const iconsDir = await getCustomDir("move-icons");
    const iconFiles = await listFiles(iconsDir);
    for (const moveClass of MOVE_CLASSES) {
        // The label's own name wins over an alias (best.svg over a stray alias file).
        const file =
            findImageFile(iconFiles, moveClass) ??
            iconFiles.find((f) => moveClassForFile(f) === moveClass) ??
            null;
        if (file) {
            moveIcons[moveClass] = await toObjectUrl(await resolve(iconsDir, file));
        }
    }

    for (const url of old) URL.revokeObjectURL(url);
    return { pieceSets, incompletePieceSets, moveIcons };
}

// Copies a folder of 12 piece images into custom/pieces/<folder name>.
// Returns the new set's value, or the list of missing pieces.
export async function importPieceSet(
    sourceDir: string,
): Promise<{ value: string } | { missing: string[] }> {
    const files = await listFiles(sourceDir);
    const missing = PIECE_FILES.filter(([base]) => !findImageFile(files, base)).map(([b]) => b);
    if (missing.length > 0) return { missing };

    const piecesDir = await getCustomDir("pieces");
    const baseName = (await basename(sourceDir)) || "Custom";
    let name = baseName;
    for (let i = 2; await exists(await resolve(piecesDir, name)); i++) {
        name = `${baseName} (${i})`;
    }
    const target = await ensureDir(await resolve(piecesDir, name));
    for (const [base] of PIECE_FILES) {
        const file = findImageFile(files, base)!;
        const ext = splitName(file)[1];
        await copyFile(await resolve(sourceDir, file), await resolve(target, `${base}.${ext}`));
    }
    return { value: `${CUSTOM_PIECE_PREFIX}${name}` };
}

export async function removePieceSet(name: string): Promise<void> {
    const dir = await resolve(await getCustomDir("pieces"), name);
    if (await exists(dir)) {
        await remove(dir, { recursive: true });
    }
}

async function removeMoveIconFiles(iconsDir: string, moveClass: MoveClass): Promise<void> {
    for (const file of await listFiles(iconsDir)) {
        if (moveClassForFile(file) === moveClass) {
            await remove(await resolve(iconsDir, file));
        }
    }
}

// Sets one label's icon from an image file.
export async function importMoveIcon(moveClass: MoveClass, sourceFile: string): Promise<void> {
    const iconsDir = await getCustomDir("move-icons");
    const ext = splitName(sourceFile)[1];
    await removeMoveIconFiles(iconsDir, moveClass);
    await copyFile(sourceFile, await resolve(iconsDir, `${moveClass}.${ext}`));
}

// Copies every recognised icon from a folder. Returns the labels it set.
export async function importMoveIconFolder(sourceDir: string): Promise<MoveClass[]> {
    const files = await listFiles(sourceDir);
    const imported: MoveClass[] = [];
    for (const moveClass of MOVE_CLASSES) {
        const file =
            findImageFile(files, moveClass) ??
            files.find((f) => moveClassForFile(f) === moveClass) ??
            null;
        if (!file) continue;
        await importMoveIcon(moveClass, await resolve(sourceDir, file));
        imported.push(moveClass);
    }
    return imported;
}

export async function resetMoveIcon(moveClass: MoveClass): Promise<void> {
    await removeMoveIconFiles(await getCustomDir("move-icons"), moveClass);
}
