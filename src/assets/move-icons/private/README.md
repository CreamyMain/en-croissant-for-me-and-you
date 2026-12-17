# Private move-label icons

Everything in this folder except this README is ignored by git, so it stays on your computer and is never pushed to GitHub.

Put an image here for any move label to replace its built-in placeholder icon (the coloured circle). Name each file after the label:

| Label | File name |
|---|---|
| Brilliant | `brilliant` |
| Great | `great` or `great_find` |
| Best | `best` |
| Excellent | `excellent` |
| Good | `good` |
| Book | `book` |
| Inaccuracy | `inaccuracy` |
| Mistake | `mistake` |
| Miss | `miss` or `missed_win` |
| Blunder | `blunder` |

Any of `.svg`, `.png` or `.webp` works (e.g. `best.svg`). Labels with no file here keep the placeholder. Restart `pnpm dev` after adding or removing files.

Icons here are bundled into builds you make on this computer (`pnpm build`), so only share those builds if you have the right to share the images.
