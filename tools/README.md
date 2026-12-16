# Lesson sources

`lessons/*.txt` hold the Hebrew lesson texts. `compile.js` validates every move and builds `../book.js`:

    node tools/compile.js book.js

Data files: `p1check.json` / `p1fix.json` (diagram positions of Part I), `games.json` (the 14 games of Part II, converted from descriptive notation), `gamefigs.json`.
