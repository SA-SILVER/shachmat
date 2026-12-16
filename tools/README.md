# Lesson sources

`lessons/*.txt` hold the Hebrew lesson texts. `compile.js` validates every move and builds `../book.js`:

    node tools/compile.js book.js

Data files: `p1check.json` / `p1fix.json` (diagram positions of Part I), `games.json` (the 14 games of Part II, converted from descriptive notation), `gamefigs.json`.

`quiz-alts.json`: for "find the move" steps where the book move mates, other moves that Stockfish 18 found to mate at least as fast. The app accepts them and says the book played a different move.

Checks done (December 2026): every move was replayed with chess.js, compared with the original descriptive notation in the Gutenberg text (piece, square, captures, check marks, origin squares), and analysed with Stockfish 18.

Releasing a new version: change the number in three places together: `version.json`, `APP_VERSION` in `index.html`, and `CACHE` in `sw.js`. The app compares its own number with `version.json` on the server every time it opens.
