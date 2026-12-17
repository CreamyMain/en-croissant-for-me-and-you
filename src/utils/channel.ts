// Which build this is. The `unstable` branch is a sister build of master with
// experimental features (such as the Chess.com tab). It shares master's saved
// data (same app ID), and is labelled so the two are never mixed up: a badge in
// the title bar, the window title, About, and the zip's name.
export const RELEASE_CHANNEL: "stable" | "unstable" = "unstable";

export const APP_TITLE = RELEASE_CHANNEL === "unstable" ? "En Croissant (Unstable)" : "En Croissant";
