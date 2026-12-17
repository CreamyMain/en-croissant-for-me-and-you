# Private piece sets

Everything in this folder except this README is ignored by git, so it stays on your computer and is never pushed to GitHub.

## Adding a set

1. Make a folder here named after the set, e.g. `public/pieces/private/My Set/`.
2. Put 12 images in it, named:

   | | Pawn | Knight | Bishop | Rook | Queen | King |
   |---|---|---|---|---|---|---|
   | White | `wP` | `wN` | `wB` | `wR` | `wQ` | `wK` |
   | Black | `bP` | `bN` | `bB` | `bR` | `bQ` | `bK` |

   Any of `.svg`, `.png`, `.webp`, `.jpg`, `.jpeg` or `.gif` works (e.g. `wP.png`). Square images with transparent backgrounds look best.
3. Pick it in Settings → Board → Pieces. It shows up as "My Set (private)".

While `pnpm dev` is running, adding or changing files reloads the app automatically. A folder with any image missing is skipped, and the terminal says which ones are missing.

Sets here are bundled into builds you make on this computer (`pnpm build`), so only share those builds if you have the right to share the images.
