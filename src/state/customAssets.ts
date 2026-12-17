import { atom, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect } from "react";
import {
    type CustomAssets,
    customAssetsSignature,
    EMPTY_CUSTOM_ASSETS,
    loadCustomAssets,
} from "@/utils/customAssets";

// Custom piece sets and move icons from the app data folder. `loaded` stays
// false until the first scan finishes, so a saved custom piece set isn't
// mistaken for a deleted one while the app starts.
export const customAssetsAtom = atom<CustomAssets & { loaded: boolean }>({
    ...EMPTY_CUSTOM_ASSETS,
    loaded: false,
});

let lastSignature: string | null = null;

export function useCustomAssets() {
    return useAtomValue(customAssetsAtom);
}

// Reloads the custom assets. Without `force`, it skips the reload when no
// file was added, renamed or removed since last time.
export function useReloadCustomAssets() {
    const setAssets = useSetAtom(customAssetsAtom);
    return useCallback(
        async ({ force = true }: { force?: boolean } = {}) => {
            try {
                const signature = await customAssetsSignature();
                if (!force && signature === lastSignature) return;
                lastSignature = signature;
                setAssets({ ...(await loadCustomAssets()), loaded: true });
            } catch (error) {
                console.error("Could not load custom piece sets and icons", error);
                setAssets((prev) => ({ ...prev, loaded: true }));
            }
        },
        [setAssets],
    );
}

// Loads the custom assets at start, and again when the window regains focus,
// so files added in Explorer appear when you switch back to the app.
export function useLoadCustomAssets() {
    const reload = useReloadCustomAssets();
    useEffect(() => {
        void reload();
        const onFocus = () => void reload({ force: false });
        window.addEventListener("focus", onFocus);
        return () => window.removeEventListener("focus", onFocus);
    }, [reload]);
}
