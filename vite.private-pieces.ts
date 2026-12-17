import { existsSync, readdirSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import type { Plugin } from "vite";

// Private piece sets live in public/pieces/private/<Set Name>/ and are ignored by git.
// Each folder holds 12 images named wP, wN, wB, wR, wQ, wK, bP, bN, bB, bR, bQ, bK
// (any of .svg, .png, .webp, .jpg, .jpeg, .gif). This plugin finds them and
// exposes them to the app through the virtual module "virtual:private-piece-sets".

const VIRTUAL_ID = "virtual:private-piece-sets";
const RESOLVED_ID = `\0${VIRTUAL_ID}`;
const URL_BASE = "/pieces/private";
const EXTENSIONS = [".svg", ".png", ".webp", ".jpg", ".jpeg", ".gif"];

const PIECES = [
    ["P", "pawn"],
    ["N", "knight"],
    ["B", "bishop"],
    ["R", "rook"],
    ["Q", "queen"],
    ["K", "king"],
] as const;
const COLORS = [
    ["w", "white"],
    ["b", "black"],
] as const;

export type PrivatePieceSet = { label: string; value: string; css: string };

function findImage(dir: string, base: string): string | null {
    const files = readdirSync(dir);
    for (const ext of EXTENSIONS) {
        const match = files.find((f) => f.toLowerCase() === `${base.toLowerCase()}${ext}`);
        if (match) return match;
    }
    return null;
}

export function scanPrivatePieceSets(root: string, warn: (msg: string) => void): PrivatePieceSet[] {
    if (!existsSync(root)) return [];
    const sets: PrivatePieceSet[] = [];
    for (const name of readdirSync(root).sort()) {
        const dir = join(root, name);
        if (!statSync(dir).isDirectory()) continue;

        const rules: string[] = [];
        const missing: string[] = [];
        for (const [c, color] of COLORS) {
            for (const [p, role] of PIECES) {
                const file = findImage(dir, `${c}${p}`);
                if (!file) {
                    missing.push(`${c}${p}`);
                    continue;
                }
                const url = `${URL_BASE}/${encodeURIComponent(name)}/${encodeURIComponent(file)}`;
                rules.push(`.${role}.${color} {background-image:url('${url}')}`);
            }
        }
        if (missing.length > 0) {
            warn(`[private pieces] Skipping "${name}": missing ${missing.join(", ")}`);
            continue;
        }
        sets.push({ label: name, value: `private:${name}`, css: rules.join("\n") });
    }
    return sets;
}

export default function privatePieceSets(): Plugin {
    let root = "";
    let warn: (msg: string) => void = console.warn;

    return {
        name: "private-piece-sets",
        configResolved(config) {
            root = resolve(config.publicDir, "pieces", "private");
            warn = (msg) => config.logger.warn(msg);
        },
        resolveId(id) {
            if (id === VIRTUAL_ID) return RESOLVED_ID;
        },
        load(id) {
            if (id !== RESOLVED_ID) return;
            const sets = scanPrivatePieceSets(root, warn);
            return `export default ${JSON.stringify(sets)};`;
        },
        configureServer(server) {
            server.watcher.add(root);
            const onChange = (file: string) => {
                const normalized = resolve(file);
                if (!normalized.startsWith(root)) return;
                if (
                    extname(normalized) &&
                    !EXTENSIONS.includes(extname(normalized).toLowerCase())
                ) {
                    return;
                }
                const mod = server.moduleGraph.getModuleById(RESOLVED_ID);
                if (mod) server.moduleGraph.invalidateModule(mod);
                server.ws.send({ type: "full-reload" });
            };
            server.watcher.on("add", onChange);
            server.watcher.on("change", onChange);
            server.watcher.on("unlink", onChange);
            server.watcher.on("addDir", onChange);
            server.watcher.on("unlinkDir", onChange);
        },
    };
}
