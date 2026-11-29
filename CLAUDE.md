# CLAUDE.md

Guidance for Claude Code (claude.ai/code) when working in this repository.

## What this is

Pellizzola Brothers Studio: an Electron level designer that authors `.lvl`
archives.

Two modes share one window, switched by the tab strip:

- **Level Editor** — canvas in the centre, palette top right, property
  inspector bottom right, the level's file manager on the left.
- **Text Editor** — Monaco (the VS Code editor) for the level's Lua scripts,
  same file manager on the left.

## Commands

```bash
npm install     # also fetches the Electron binary on first run
npm start       # launch
npm run lint    # eslint . - tabs, 'use strict', no dead vars
npm run check   # tools/check.js - collision grep, .lvl round trip
npm run map_animations  # tools/map_animations.js - regenerate builtin_animations.js
                        #   from textures/ (add -- --check to verify, writing nothing)
npm run dist    # electron-builder - packaged, unsigned artefacts in dist/
```

There is no test suite and no build step. Sources are loaded as-is; edit and
relaunch. `npm run check` is not a substitute for exercising the running app -
see "Driving the app headlessly" below for that.

## Layout

```
main.js       Electron main: window, dialogs, the app:// protocol, all IPC.
              The only process that touches the filesystem.
menu.js       The application menu (main process). Rebuilt on every renderer
              state change so Undo/Redo/Close Tab are honestly enabled.
chrome.js     The one place process.platform is read (main process): real
              per-platform BrowserWindow chrome and the unsaved-changes
              dialog's per-platform buttons.
preload.js    contextBridge surface — the renderer's entire view outward.
lvl.js        .lvl read/write plus the level.json validator (main process).
util.js       $() and esc() - loaded first so every other renderer script's
              dependency on them is explicit, not implicit in load order.
builtin_animations.js  The built-in animations' frame offsets (generated, part of
              the format). Loaded before catalog.js.
catalog.js    Block ids, entity definitions, the default backdrop, texture loading.
              Shared: the renderer loads it as a script, lvl.js requires it.
tokens.js     Reads style.css's :root design tokens into a plain object, for
              grid.js's canvas and code.js's Monaco theme to consume.
undo.js       The level document's undo/redo history.
grid.js       The level canvas: rendering, panning, every edit gesture.
panel.js      Palette (top right) and property inspector (bottom right).
layout.js     The four splitters between the panels: drag, keyboard, reset,
              persistence.
code.js       Monaco host: one model per script.
app.js        Document state, tabs, file manager, keyboard commands.
index.html    Markup and script order.
style.css     Colours sampled from `Pellizzola Brothers.svg`.
textures/     The texture library, a git submodule (see Gotchas).
tools/        check.js (npm run check) and probe.js (the headless harness).
build/        electron-builder resources: the app icon (icon.icns/.ico/.png,
              icons/), referenced from package.json's "build" block.
```

## The .lvl format

A ZIP archive:

```
level.lvl
├── background.png  the level's backdrop, one PNG (always present)
├── level.json
├── sheet.png    the level's own sprites, one PNG (optional)
├── scripts/     user-written Lua
└── midi/        MIDI files
```

`level.json`:

```json
{
    "level": {
        "information": {"name": "", "description": "", "author": "", "level_hash": "<sha-256 hex>"},
        "block_data": [["000", "001", "..."]],
        "entity_definitions": {"goomba": {"script": "goomba.lua", "sheet": "builtin", "row": 2, "frame": [32, 32], "animations": {"walk": {"start": 0, "frames": 4}}, "collides": 1}},
        "entities": [{"def": "chapeleira", "pos": [5, 10], "size": [32, 32]}]
    }
}
```

- `"000"` is air, `"001"`+ are block ids, always three digits.
- In memory, every `block_data` row holds **exactly 540** entries. Height is free.
  **On disk**, `write()` replaces `block_data` with `"scenes"`: an object keyed
  by 0-based scene number, each value a flat row-major array of one 20-column
  scene (`H` rows x 20, written 20 to a line). Only scenes holding a block or an
  entity are written; an all-empty level is refused. `read()` re-expands to the
  540-wide grid (`scenes()`/`unscenes()` in `lvl.js`); the legacy `block_data`
  form still opens.
- Tile blocks are the only thing in `block_data`. Enemies, interactives *and*
  the block entities (below) live in `entities`.
- A built-in script is a bare name (`chapeleira_ai`, `flag_end.lua`); a
  level's own script is a path into the archive (`scripts/walker.lua`).
- Every definition carries `sheet` and `row`, none empty. `sheet` is
  `"builtin"` (the textures repo's `sheets/entities.png`), `"player"`
  (`sheets/player.png`) or `"custom"` (`sheet.png` at the archive's root).
  Definitions are an object keyed by id, each `{script, sheet, row, frame,
  animations, collides}` (`sizesout()`/`defsin()` in `lvl.js` convert to and
  from the flat array memory keeps). `frame` is `[n, n]`: the edge, in pixels, of one
  sprite cell in the row. Memory holds it as `frame` too (`defsin()` refuses a
  non-square one, since the renderer is square-only). `animations` is an object
  keyed by name, each `{start, frames}`: `start` is the frame index along the
  row, `frames` the count (`start` 0 or more, `frames` 1 or more). Memory keeps
  it verbatim, `validate()` checks its shape, and `review()` (both copies)
  warns when one runs past the row. The inspector's animation editor
  (`Panel.animapply()`, `panel.js`) repacks sheet.png to the rows custom
  definitions still use, dropping the rest and remapping every such `row`
  (`packsheet()`); the import path only appends, as before. The row's width in frames is
  `floor(sheet width / frame)`, read from sheet.png's header each time and never
  stored. A definition written with `sprite: {sheet, row}` and no `frame` still
  opens: its frame is its first entity's size, as it always was.
  Each entity carries its own `size` on disk as a `[w, h]` pair, like `pos`,
  and in memory as a single square edge, in sprite pixels. It is a whole number
  of cells: `size` must be a positive multiple of `SPRITEPX` (32, `catalog.js`),
  and an entity covers `size / SPRITEPX` cells on each side, from its `pos`'s
  cell down and right. The canvas draws it at `size * B / SPRITEPX` world
  pixels, the same scale-up a block's own 32px sprite gets, so a 32px entity
  fills one cell like a block does and a 64px one fills four (`grid.js`'s draw
  loop). A new entity is `ENTSIZE` (32px) until its inspector changes it, except that a definition whose sheet frame is larger (erick's 64px) starts at that frame (`newsize()`, `grid.js`). Two
  entities of one definition may differ (a double-size goomba is the same
  definition at `size` 64). A definition no entity uses is not written at all.
  `frame`'s edge is the row's square cell - the largest sprite in it - and frames
  run across the row. The inspector refuses a frame larger than sheet.png. On `"custom"`, sprite `(frame, row)`
  sits at `(frame * frame, row * frame)`; the studio's `stitch()` guarantees it
  by starting each imported row at a multiple of its own size, so one
  `sheet.png` mixes sizes. The built-in sheets (`textures/sheets/`) are laid out
  by `textures/convert.py` instead: each folder is a row, its frames are the
  PNGs in it in walk order (a folder's own files, then its subfolders in
  alphanumeric order, so animations come after the regular sprites), packed
  left to right with no padding, and each row starts where the previous one
  ends. A lone file in a source list is a one-frame row. A row's frame `i` is therefore at `x = i * frame`, and its `row` is the
  folder's index among the rows packed, in that order (`ENTS`/`ITEMS`/
  `BLOCKENTS` in `catalog.js`). The frame
  offsets of the built-in animations live in `builtin_animations.js`, which
  `npm run map_animations` generates from those folders (each animation named
  after its folder; every built-in is `idle`, its 00 sprite, and a folder with
  subfolders adds one animation per subfolder), and `App.usedef()` gives a new built-in definition its
  animations from there.
  Levels without the three fields are filled in on open by
  `sprites()` in `lvl.js`.
- `pos` is `[col, row]` in block cells on disk: `[0, 0]` is the first block of
  the first row. In memory it stays `[x, y]` in world pixels (`B` per cell);
  `sizesout()` divides and `posin()` in `lvl.js` multiplies back.
- `information.level_hash` is a SHA-256 (hex) over the archive's *contents*,
  not its bytes: `hashfiles()` in `lvl.js` feeds every file, sorted by name,
  as `name NUL length NUL bytes`, with `level.json` replaced by compact
  `JSON.stringify()` of its parse minus `level_hash`. Zip timestamps,
  compression and `level.json`'s layout do not matter, so a reader unzips,
  recomputes and compares. Any verifier of this hash must equate to this
  recipe, so a change to it here is a change to the format. The document in
  memory never holds the key (Undo would otherwise see it), and any copy read
  from disk is stripped before hashing. `write()` hashes then zips once.

## Key design decisions

**Block size is 100px.** `B = 100` in `catalog.js` is a world block's edge, and
keeps entity `pos` aligned to the grid. It is part of the format: changing it
changes what every saved level means.

**A level's dimensions are fixed, not authored.** `W` (540 columns) and `H`
(12 rows) in `catalog.js` are both the same format contract `B` is - the
studio never lets a level be any size but this one, so the inspector's own
`width`/`rows` fields (`panel.js`'s `levelview()`) are always disabled,
read-only readouts, never inputs. There used to be a `Grid.setheight()` that
resized the grid in place (with its own `Undo.grid()` step type, since a
resize is not describable as a cell diff) - removed outright rather than left
unreachable, along with the UI that drove it, once it became clear no size
but `H` was ever meant to be reachable from here. A level loaded from disk
with some other row count (a legacy or hand-edited file - `block_data`'s
format itself still permits it, "Height is free" above) still opens and
displays correctly; only *creating* or *resizing* to a non-`H` height is gone.

**A level divides into 27 scenes** (12x20 blocks each). Each
scene gets its own backdrop once the format grows a place for it, which it
does not yet (`background.png` is still one image for the whole level, see
"The background is an image" below). `SCENES`/`SCENECOLS` in `grid.js` (`W / SCENECOLS` = 27 and 20
columns, matching `lvl.js`) exist today only for `Grid.fit()`/`Grid.fitW()`: "zoom to fit"
targets the scene nearest the camera rather than the level's full 540-column
width, which no viewport can usefully show at once. The scene count is part
of the format, the same way `B` and `W` are.

`Grid.fit()` ("Fit Scene", `CmdOrCtrl+9`) zooms to a fixed `SCENEZOOM` (100% -
the zoom a single scene reads at, a product decision like `H`'s, not a
computed one) and moves the camera to that scene's own *left* edge, not
`fitscene()`'s own centring (`fitW()`'s helper) - at a fixed
zoom nowhere near the one that makes a scene *almost* fit, `fitscene()`'s
centring could land the camera somewhere in the scene's own middle, cutting
off the very start "fit scene" exists to jump to.

**Sprite sheets: the catalog names the row, the sheet only verifies it.**
Pixels cannot say that row 1 of `entities.png` is the chapeleira, so
`ENTS`/`ITEMS`/`BLOCKENTS` (together `BUILTINS`) in `catalog.js` carry
`sheet`/`row`/`frame` for each built-in - a contract like a block id and its
column. `checksheets()` (run once at boot, `app.js`) reports in the status bar
a sheet too short for the rows named, or a blocks sheet of the wrong width.
It checks sizes only: block sprites are full-bleed, so rows cannot be told
apart by alpha. `npm run map_animations -- --check` is what checks each row
against its source folder or file. Sprites themselves
are still drawn from the individual files in `textures/`; only a *custom*
definition is drawn from a slice of `sheet.png` (`artof()` in `catalog.js`,
`blit()` in `grid.js`, `sliceurl()` in `panel.js`). A custom definition that
points at a built-in row borrows that built-in's individual file.

**Importing a PNG appends a row to `sheet.png`.** `App.importsheet()`
(`app.js`; "Import Sprite Sheet" in the file manager's background menu, or the
button in a definition's inspector, which also assigns the first imported
row to that definition) sends each PNG through `stitch()`, which re-encodes
the whole sheet through a canvas: the new row's `frame` is the PNG's own
height, `frames` its width / height, and nothing is resliced. `doc.sheet` is
a `Uint8Array` replaced whole on import, so `Undo` snapshots it by reference
(`undo.js`), exactly like a MIDI byte array. `lvl.js` checks only that it is a
PNG and, in `review()`, that each custom row lies inside it (via `pngsize()`
in `catalog.js`, IHDR only - no decoder in the main process).

**Block ids are part of the format.** A block's id is its column in
`textures/sheets/blocks.png` plus one (`000` is air): `blocks/00.png` is `001`,
`blocks/11.png` is `012`. The columns of the block entities (below) are
reserved ids, no longer paintable. `catalog.js`
deliberately omits the lucky, gold and bronze blocks, the diamond, silver,
cloud and start blocks and the `interactives/*_flag.png` sprites: they were
dropped from `textures/`, and an id handed out for one would mean a block
that no longer exists. To add a block, add its column to the blocks sheet in
`textures/`, then allocate the id in `catalog.js`.

**Interactives are entities, not tiles.** A pizza, coin or soda is an
entity definition with a script, dragged into place like an enemy; the palette
only keeps them in their own group. Their scripts use an `_item` suffix
(`coin_item`) where the older enemies use `_ai` (`chapeleira_ai`); `planta`
and the block entities use `.lua` names, as the player does.

**Some blocks are entities too.** The exclamation (`exclamation`, once tile
4), arrow (`arrow`, 5), ice exclamation (`ice_exclamation`, 9) and end flag
(`end`, 12, `ENDDEF`) blocks are `BLOCKENTS` in `catalog.js`: entities in
every way (dragged, never painted; scripted), but listed among the blocks in
the palette, in block-id order. Both exclamation blocks share
`exclamation_block.lua`; the end flag's is `flag_end.lua`. The arrow's is
`arrow_block.lua`, built in like the others although it does nothing, since
`validate()` refuses an empty script name. `review()` (both copies) wants
exactly one `end` entity.

Levels that still hold any of these as tile ids in `block_data` (`ENTTILE`:
4, 5, 9, 12, 43-45) are converted on open by `tileents()`, and those ids, with
46, stay reserved so they are never handed to a block.

**A script belongs to a definition, not to an entity.** The schema has no
per-entity script field, so assigning one moves every entity of that kind. The
inspector says which ("shared by 4 entities of this kind"); for a one-off,
make a new definition with `+` in the entities group. Assignment is available
two ways: the `script` dropdown in the inspector, or `assign to <def>` in the
file manager menu while an entity is selected. Both go through
`Panel.assign()`.

**Collision belongs to a definition too.** Each definition carries `collides`,
the number `1` or `0` (never a boolean), on disk and in memory alike;
`validate()` refuses anything else. `collidesof()` (`catalog.js`) gives a new
definition its start value: `1`, except for one whose catalog entry says
`collides: 0`, which among the built-ins is only the arrow. A definition written
without the field (an older level, or one `tileents()` adds) is given that value
by `migrate()` on open, which also drops the per-entity `collides` the format
briefly had. The `collides` checkbox in the entity and definition inspectors
(`collidesfield()`, `panel.js`) sets it for every entity of that kind. Like a
built-in's assigned script, it is pruned with the definition when the last
entity of that kind is removed.

**An entity always owns its cells.** Painting a block where an entity stands
leaves air, and placing or moving an entity clears the blocks under its whole
footprint. Painting goes through `setblock()`, which asks `entat()`; placing and
moving go through `clearunder()` (`grid.js`), called from `onmove()`, `ondown()`,
`Grid.nudge()`, `Grid.duplicate()` and `Grid.kpaint()`.

**Entities snap to the grid.** They are dragged, never painted: a press
creates the entity and the same gesture carries it to its cell. Snapping keeps
"one entity, one footprint" exactly true, which is what makes the rule above
well-defined.

**Two entities never share a cell.** Placing one is already refused (a press
on an entity grabs it), and every path that *moves* or *resizes* one asks
`taken()` (`grid.js`) first, with the footprint it would cover: a drag simply
does not enter an occupied cell, a nudge or an inspector x/y or size edit
refuses with a status message, and a duplicate goes to the next free footprint
in reading order. A footprint that leaves the level is refused the same way,
since `taken()` counts the outside as taken. A level that arrives with
overlapping or out-of-level entities (hand-edited, or from before this rule)
still opens, because refusing on read would make it unopenable; `review()`
warns "shares a cell with entities[n]" and "covers cells past the level
bounds" so they can be fixed. A 64px entity occupies four cells.

**The canvas is keyboard-operable, in parallel with the pointer.**
`Grid.kcur` (`grid.js`) is a second cursor, independent of the mouse-driven
`Grid.hov`, that arrow keys move one cell at a time; Return/Space applies
`Grid.tool` at it through `Grid.kpaint()`, mirroring `ondown()`'s own
precedence exactly (an existing entity is always grabbed first, regardless
of which tool is active); Delete/Backspace erases under it through
`Grid.kerase()`, but only when nothing is already selected via `Grid.sel` -
that case still deletes the selection, as before. Both wrap their single
edit in `Undo.act()` directly, since a keypress is a discrete action with no
drag to bracket with `begin()`/`end()`. Each move announces the cursor's
position and content through `#msg`'s live region (`role="status"`,
A11Y-05). Wired from `keys()` (`app.js`), gated the same way that file's
other canvas-local keys already are.

**The grid is mirrored into a `Uint16Array`.** `block_data` is 540 three-digit
strings per row — fine on disk, poor to paint into. `Grid.load()` unpacks once
and `Grid.commit()` packs back. **Every save path must call `Grid.commit()`
first**, or the canvas and the file diverge.

**Undo stores small parts whole and the grid as a diff.** A step keeps
`information`, `entity_definitions`, `entities`, the background and sheet bytes
and the script and MIDI tables verbatim, and the block grid only as the cells that changed —
so painting a stroke costs a few bytes per cell instead of a copy of a 540-wide
grid, which is what makes the history effectively unbounded. Script and MIDI
tables are copied *shallowly*: their values are immutable strings and byte
arrays, so the copy is a handful of pointers.

**Any new mutation of the level document must be wrapped in `Undo.act(fn)`**,
or `Undo.begin()`/`Undo.end()` around a drag. An unwrapped change does not just
fail to undo — it gets silently folded into whatever step runs next, so undo
starts reverting things the user never did. `setblock()` already reports to
`Undo.cell()`. `Undo` calls `App.refresh()` afterwards, which rebuilds every
view and re-syncs Monaco's models through `Code.sync()`.

A step left open by `Undo.begin()` can also be abandoned instead of finished:
`Undo.cancel()` reverts whatever it had already applied (reusing `apply()`
against the step's own `before` shot) and discards it without ever pushing it
onto `Undo.past`. `Grid.cancel()` (`grid.js`) is the gesture-level wrapper —
called when Escape or a `blur` interrupts a still-open drag or paint stroke —
so a cancelled gesture can never leave a step open for the next unrelated edit
to be folded into.

Ctrl+Z is bound only while the Level Editor tab is active; inside a script tab
it belongs to Monaco, which keeps its own text history. This is enforced by
`menu.js`: the Edit menu's Undo/Redo items are disabled whenever the active
tab is not `'level'`, and a disabled menu item's accelerator does not fire —
that is what hands the key back to Monaco instead of two undo systems racing
for it. `App.syncmenu()` (`app.js`) pushes `{tab, canUndo, canRedo}` to main
on every tab switch and undo/redo step, driven from `undo.js`'s `Undo.end()`
and `shift()`, and main rebuilds the whole menu from that state.

Being on the Level Editor tab is not by itself enough, though: `undocontext()`
(`app.js`) also excludes `#palette-filter` and the settings view
(`Panel.showsettings`) — a plain text input in either would otherwise lose
Ctrl+Z to the level's own undo instead of the ordinary in-field text-undo
every other input gets for free, since neither one edits `App.doc` at all
(the filter only narrows what the palette shows; settings write
`settings.json`, not the level). `App.syncmenu()` folds `undocontext()`'s
answer into `canUndo`/`canRedo` before sending them to main, so the fix lives
entirely in what the renderer reports — main and `menu.js` need no changes.
Two extra call sites keep it live: focus/blur on `#palette-filter`, and both
sides of the settings view's own open/close (`ACTS.settings` in `app.js`, the
"done" button in `panel.js`'s `settingsview()`), since neither of those
otherwise touches anything `App.syncmenu()` is already called from.

The level's dirty flag follows the same depth-tracking idea: `Undo.clean`
(`undo.js`) holds the undo depth that matches what is on disk, and
`App.dirty` is `Undo.depth() !== Undo.clean` (`App.recheck()` in `app.js`),
not "has anything happened since open" — so undoing back to the opened state
clears it and redoing past it sets it again. Script edits bypass `Undo`
entirely (Monaco's own history, above), so they set a separate
`App.textdirty` flag that `App.recheck()` ORs in.

**Rendering is viewport-culled.** `Grid.draw()` walks only visible columns and
rows, so a 540x200 level costs what a 540x12 one does. Tile edges are snapped
to whole device pixels via the precomputed `ex`/`ey` arrays, which is what
keeps pixel art seamless at arbitrary zoom. Redraws are coalesced through
`Grid.redraw()` onto one animation frame.

**Canvas-drawn indicators guarantee contrast against arbitrary content.** The
selection ring, level bounds, hover cell and keyboard cursor are drawn over
the level's own art, which can be any colour a single-tone stroke could
vanish into. `outline()` (a two-tone dark/light stroke) and `diffRect()`
(`globalCompositeOperation: 'difference'`) in `grid.js` are what guarantee
each stays visible regardless — the former for the persistent indicators,
the latter for the ones redrawn every frame, where a second stroke would
cost more than a composite op. `watchcontrast()` mirrors `watchdpr()`'s
`matchMedia` pattern for `prefers-contrast: more`, but *without*
`watchdpr()`'s `{once: true}` self-rearming: a boolean preference query
stays valid indefinitely, unlike a `resolution: Xdppx` query tied to one
exact value, so re-arming it on every change would only leak listeners.

**The level scrollbars are real overflow containers.** `#hbar` holds a spacer
as wide as the level at the current zoom; the browser draws and drives the
thumb, and `Grid.syncbar()` keeps it and `Grid.cam.x` in step. Neither side
uses a re-entrancy flag — each ignores a value within a pixel of what it last
wrote, which survives the asynchronous scroll events a flag would miss.
`Grid.clamp()` holds the camera over the level so the bar can stand for the
whole range of x. Middle-drag and Alt-drag still pan freely in both axes.
`#vbar` mirrors the same technique on the vertical axis (`Grid.syncvbar()`/
`Grid.cam.y`), the one asymmetry the horizontal-only version otherwise left: a
level's rows can still outnumber the viewport (a legacy or hand-edited file
taller than `H`, above) with no way to see where the viewport sits among
them. Hidden via `visibility: hidden` (not `display:
none`, so the layout does not shift) whenever the level fits the viewport
vertically, since unlike `#hbar` — always 540 columns wide regardless of
window size — it has nothing to represent in that case. `#stage` and `#vbar`
both need an explicit `min-height: 0`, or the vertical spacer's own
tens-of-thousands-of-pixels intrinsic height propagates straight up through
the flex chain and the canvas row grows to fit it instead of the window — the
same automatic-minimum-size flex bug `--side`/`--right`'s own `min-width: 0`
already guards against on the horizontal axis.

**Pages are served from `app://studio/`, not `file://`.** Monaco's web workers
cannot `importScripts` across a `file://` opaque origin. The custom protocol in
`main.js` gives the renderer a real same-origin base, so the worker shim blob in
`code.js` resolves normally. Keep `index.html` loading through `app://`.

**Validation lives only in `lvl.js`.** It runs in the main process on read and
on write; `main.js` refuses to write a level that fails, and the renderer shows
the returned message in the inspector and the status bar. There is deliberately
no second copy in the renderer to drift out of sync.

`review()` (BUG-11, same file) is the one deliberate exception, and only
because it is advisory rather than authoritative - it never blocks a save, so
a drift between the two copies could show a stale hint for one frame at
worst, never accept or reject anything wrongly. `App.review()` (`app.js`) is
a renderer-side copy of the same checks against the same source of truth
(`Grid.a` in place of `block_data`'s strings; `App.doc.json.level` and
`App.doc.scripts` otherwise identical to what `review()`'s own `doc`/`l`
name), called from `Undo.end()` and `apply()` (`undo.js`) - once per gesture,
not per cell, so painting a whole stroke costs one scan rather than one per
cell touched. Main's own `review()` still answers every `lvl:new`/`open`/
`save` call (`App.setwarnings()`'s other call sites, `app.js`), since a
document not yet loaded into `Grid` has nothing else to check it against;
`App.review()` is what keeps `#warnbar` (below) live in between those three
moments, where it used to sit stale until the next one.

**Every `ipcRenderer.invoke()` channel answers one shape.** `main.js`'s
`guard()` wraps a handler's result as `{status: 'ok', data}`, a thrown error as
`{status: 'error', message}`, and the one sentinel value `guard()` itself
recognises, `CANCEL`, as `{status: 'cancel'}` for a dialog the user dismissed.
`app.js`'s `call()` is the one place that unwraps it — every call site reduces
to `const r = await call(api.foo()); if (!r) return;`, which cannot forget to
check for a cancelled dialog the way two separate `.ok`/`.cancel` checks
could. A new handler that wraps a dialog returns `CANCEL` on `r.canceled`
rather than inventing its own falsy-result shape. `ask:discard`'s own
`'save'|'discard'|'cancel'` string is deliberately outside this convention —
it names a real three-way user choice the caller branches on directly, not an
operation outcome to unwrap.

**A dropped file's real path is resolved in the preload, not the renderer.**
`File.path` is deprecated in Electron in favour of `webUtils.getPathForFile`,
which only the preload can call — `api.droppath(file)` (`preload.js`) is the
one bridge for it, keeping "the renderer touches no filesystem" true for drag
and drop the same way it already is for every dialog-driven open.

**`lvl.write()` is async; `lvl.read()` is not.** Both were fully synchronous
until a measurement (NAT-19) found a 999-row save's own
compression - not disk I/O, not `Grid.commit()` - costing enough to freeze
the main process. Only that step moved: `write()` now returns a Promise,
using fflate's async `zip()` in place of `zipSync`, while the actual
`fs.writeFileSync`/`renameSync` calls around it stay synchronous, since they
measured as trivially fast. `read()`'s own `unzipSync` measured under
budget even at 999 rows and is untouched. Every caller of `write()` must
`await` or `.then()` it now.

**OS-facing labels are Title Case, converted for GNOME.** The menu bar
(`menu.js`), native context menus and dialog titles/buttons (`main.js`) are
each authored once, in Title Case (macOS/Windows' own convention), and
`chrome.js`'s `oscase()` converts a copy to GNOME's Sentence case at the one
place each reaches the OS. It is a no-op on macOS/Windows. Never apply it to
user-authored content (a filename, an entity definition id) — concatenate
that after the call, not through it. In-window UI (panels, buttons, headers,
tooltips, aria-labels) is lowercase everywhere instead, per the design;
proper nouns (`MIDI`, `Lua`, `Pellizzola Brothers`) keep their own
capitalisation on both sides of that rule.

**Settings persist in `settings.json`, view state does not.** A setting the
user chooses once and expects to stick (grid overlay, palette cell size,
editor font size, the recovery-snapshot interval, the background fit) lives in
`app.getPath('userData')/settings.json`, owned by main
(`settings:get`/`settings:set`) and cached in the renderer as the `Settings`
object (`app.js`), applied once at boot and again live on every change
(`applysettings()`). View state (panel widths, the last zoom, which
splitters were dragged) is a different thing and stays in `localStorage` or
`window.json`, silent and per-machine — do not conflate the two just because
both "persist something."

**The app is packaged with electron-builder (`build` in `package.json`,
`npm run dist`).** `build/` holds the icon set (`icon.icns`/`.ico`/`.png`,
`icons/`), generated by nearest-neighbour resampling from
`textures/characters/pellizola/00.png` (once `leandro.png`) — confirmed the canonical "pellizzola
brother" sprite via `textures/ui/main_menu.png`'s own labelled callout, not
hand-tuned pixel art. `files` excludes `node_modules/monaco-editor/dev/**`
and `/esm/**` (`code.js` only ever loads `min/vs`) but deliberately keeps all
of `textures/` — it is 1MB and required at runtime by every sprite the
`app://` protocol serves, unlike what a packaging config might reflexively
exclude. `asar: false`, chosen outright rather than `asarUnpack`, sidesteps
the fact that `code.js`'s worker blob path resolves through the `app://`
handler's `net.fetch(pathToFileURL(...))`, which is not asar-aware.

**A path to open at launch is queued until the window can receive it.**
`app.on('open-file')` (macOS) and an argv path (Windows/Linux cold start, and
a second instance's own `second-instance` argv, `NAT-08`'s
`requestSingleInstanceLock()`) both funnel through `openpath()` in `main.js`.
`open-file` in particular can fire before `whenReady()`, so a `pendingopen`
path is queued rather than sent immediately, and drained only once `winready`
is set — the same point `showwin()` already gates `win.show()` on (`ui:ready`
from the renderer), since that is the first moment the renderer's own IPC
listeners are provably attached. Sent over the existing `open-recent`
channel (`NAT-06`) so it crosses the renderer's own unsaved-changes guard
like any other open, rather than main opening it directly.

**Dock menu, JumpList and save/open progress are native, not custom UI.**
`setdockmenu()` (macOS only, `main.js`) rebuilds the Dock's own "New
Level"/"Open Recent ▸" menu from the same `loadrecent()` list the File menu's
own submenu reads, called after every `addrecent()`/`clearrecent()` so the
two can never disagree. `app.setUserTasks()` (Windows only) installs a "New
Level" JumpList task; recent documents populate it automatically once
`addRecentDocument()` runs. `withprogress()` wraps `lvl:save`/`lvl:saveas`'s
writes in `win.setProgressBar(2)` (indeterminate) / `(-1)` (clear) —
cross-platform, not gated by `chrome.mac`/`chrome.win32`, since Electron maps
it onto whichever launcher API each platform actually has (Dock on macOS,
taskbar on Windows, best-effort on Linux desktops that support it).

**A MIDI file, once imported, is not a one-way trip.** `midiinfo()`/
`midisummary()` (`app.js`) parse the `MThd` header chunk (format, track
count, division) for the row's own tooltip; "Export…" in the row's context
menu (MIDI rows only) round-trips the bytes back to a real path through a new
`midi:export` IPC handler, the same shape `midi:import` already uses in
reverse.

**Legacy levels migrate on open.** `migrate()` reshapes the old flat
`level.data` array into 540-wide rows and fills in fields that predate the
current schema, so levels from before it still open. Bare `.json` (not zipped) is accepted too.

**The background is an image in the archive, not a preset.** Every level
carries `background.png` at its root; the old `backgrounds` presets
(`foo`/`bar`/`baz`) are gone from `level.json`, and `migrate()` drops the key
from a legacy level on open. A level without `background.png` (new, or
legacy) gets `textures/backdrops/00.png` (`BGFILE`, `catalog.js`) as its
default. In memory it is `doc.background`, a `Uint8Array` replaced whole and
snapshotted by reference by `Undo` (the `bgs` part), exactly like `doc.sheet`.
The inspector's "replace" button (`App.replacebg()`, `app.js`, over
`background:import` in `main.js`) keeps a PNG of the current background's size
byte for byte; any other format or size is decoded, fitted to that size
(the select beside it: `resize` stretches, `crop` covers and cuts the centred
overflow; `Settings.bgfit`, a setting in `settings.json`, not the level) and re-encoded as PNG through `createImageBitmap`/`OffscreenCanvas` -
Chromium's own decoders, so no image dependency. `grid.js`'s `drawbg()` draws
it through `pngimage()` (`catalog.js`), the same byte-keyed cache sheet.png
uses.

**Renames cascade.** Renaming a script rewrites any `entity_definitions.script`
pointing at it, its Monaco model and its open tab. Deleting a script that a
definition still uses is refused.

**Design tokens live once, in `style.css`'s `:root`.** Spacing, row heights,
type, colour, radius, elevation, motion and z-index are each defined there
and nowhere else. `tokens.js` reads the colour custom properties once, at
load, into a plain object (`Tokens`) for the two consumers that cannot
resolve a CSS `var(...)` reference themselves: `grid.js`'s canvas 2D context
(`fillStyle`/`strokeStyle` want a plain string) and `code.js`'s Monaco theme
(`defineTheme()` wants a plain object literal). `main.js`'s
`BrowserWindow`'s `backgroundColor` and `chrome.js`'s `BAR` are the two
sanctioned exceptions — each must be known before any CSS has loaded, so each
duplicates a token's value with a comment naming which one and the rule to
change both together. Not every token has a consumer yet; introduce them
before the components that need them, not after, per the pattern this file's
own row/spacing tokens already set (`--row`, `--row-sm`, `--row-lg`,
`--row-hdr`).

## Deviations from the design file

`Pellizzola Brothers.svg` is the reference for layout and colour. The design
draws a static mockup with no interaction, error or empty state, so several
additions were needed for the app to be usable:

- `new / open / save / save as` in the title bar. On macOS and Windows the
  window has no visible menu bar (real traffic lights via `hiddenInset` and a
  `titleBarOverlay` caption strip respectively, `chrome.js`) even though
  `menu.js` sets a real menu on every platform (its accelerators work
  regardless of whether the bar itself is drawn); Linux falls back to a
  WM-decorated `frame: true` window, which does show one. The hotbar is kept
  on all three for now, by choice rather than necessity, since narrowing it
  to only where it is load-bearing is a deliberate follow-up, not a default.
  Shortcuts (`Ctrl+N/O/S`, `Ctrl+Shift+S`, `Ctrl+W` closes a script tab,
  `Ctrl+Z`/`Ctrl+Shift+Z` for the level's undo/redo) are declared once, in the
  menu template, and dispatched through `App`'s `ACTS` table over a `cmd` IPC
  channel — not matched by hand against `keydown` in the renderer.
- A status bar showing the hovered cell, the last message or error.
- `#warnbar`, a one-line strip docked over the status bar's own left span
  (`#stage`'s width, not the full window) whenever `lvl.js`'s `review()` has
  something to say (a missing/duplicate player or end flag, dangling script
  references, out-of-bounds entities, unused definitions/scripts). Every
  current warning is joined onto that one line (`App.setwarnings()`,
  `app.js`) rather than listed one per row, since unlike the inspector view it
  replaced (BUG-11's original placement), it is sized to its own text height,
  not a list's. It used to live inside `#props`'s level view instead, where
  selecting an entity - which placing one does immediately - swapped that
  view out and hid it; docking it under the canvas instead keeps it visible
  regardless of what is selected.
- A native context menu on a *custom* definition's palette cell (right-click):
  "Remove Definition", with how many placed entities go with it. The same
  `menu:row`/`rowcmd` round trip as the file manager's (`kind: 'def'`), landing
  in `Panel.removedef()`, which the inspector's "remove definition" button
  shares - one undo step either way. Built-in cells have no menu: their
  definition is pulled in and pruned automatically.
- A search/filter field above the palette (`#palette-filter`), narrowing its
  31+ cells by name as the user types.
- A context menu in the file manager, opened only by **right**-clicking a
  row — a native `Menu.popup()`, built in `main.js` from context the renderer
  sends over `menu:row` and dispatched back over `rowcmd`. It carries open,
  assign, rename, delete, new script and import midi; right-clicking the
  panel background offers the last two, via `#side`'s own `oncontextmenu`
  (`app.js`) bound straight to `panelmenu` - `#side` has no `onclick` at all,
  so a left click anywhere in the file manager (a row, a button, or the
  background) does nothing on its own. A left click leaves the row's own
  "open" action to double-click (`app.js`'s `list()`) instead, the gesture
  every other file manager uses for it, rather than costing that
  most-frequent action a trip through the menu.
- Inline renaming, since Electron does not implement `window.prompt`.
- A horizontal scrollbar under the canvas, and (GEO-10) a vertical one
  (`#vbar`) alongside it — the design has no vertical scrollbar for the level
  at all, since nothing in it shows what a level taller than the viewport
  even looks like.
- A right click on the canvas that never dragged deletes whatever is under it
  directly — the same thing a right-*drag* already applies along its path —
  rather than asking first. Only a click with nothing under it to delete (one
  outside the level's own bounds) still opens a menu, the same `menu:row`/
  `rowcmd` round trip as the file manager's, under `kind: 'canvas'`, carrying
  the one action that still applies out there: fit the view. See `grid.js`'s
  `onup()` for the bounds check and `canvasmenu()` for the menu itself. On
  macOS, Ctrl+click arrives as the same button-2 event and never erases
  during a drag regardless of movement, since it is the platform's own reflex
  for reaching a context menu; on release it resolves exactly like any other
  right click, at the cell the press itself was over.

The design draws the active tab's own corner flare at a 26px radius - at the
scale the window itself was drawn at. This tab strip is 34px tall
(`--row-lg`) end to end, where 26px would consume nearly the whole tab in one
curve and read as a pill rather than a flare, so the literal figure does not
transfer to an element this size. `.tab.on` uses `--radius-2` (4px) instead -
the largest radius step actually proportionate here - reused rather than
inventing a token for one consumer. The design's other radius, the window's
own top corners at the same 26px, is the OS's to own now (`hiddenInset`/
`titleBarOverlay`, `chrome.js`).

The design's inspector shows `health`, `damage`, `hit position`. The schema has
no home for those — an entity is `{def, pos, size}` — so the
inspector edits what the format can actually store. Adding them means adding a
field to the schema.

The `▶` button renders per the design but is **inert**: playtesting is not
available yet. Wiring it up means launching a player with a temporary level;
the button already
carries that explanation in its tooltip and, for a screen reader, in
`aria-describedby="run-help"` (`index.html`) - and the View menu's own
disabled "Playtest" item carries it a second way, for a sighted user who
never hovers or tabs into the tab strip at all.

The studio is local-only: it opens and saves files, and talks to no server.

The design's accent is `#7E58BE` (borders/icons/text) plus a second, lighter
`#815AC1` for filled elements; the implementation ships `--acc: #7b56ba`
(non-text use - borders, rings, grid lines) and `--acc-text: #9a74e0` (text
use), retuned off the design's own value for WCAG contrast (4.5:1 for text,
3:1 for non-text boundaries - see `--dim`'s own comment in `style.css` for the
same reasoning applied to the resting text colour). The design's second,
lighter fill accent has no implementation equivalent: nothing in the app
currently fills a shape with it, and `style.css`'s own rule ("introduce a
token before the component that needs it, not after") is why none exists yet.

## Gotchas

**The renderer scripts share one global scope.** `index.html` loads them as
classic scripts, so a `function` or `const` at the top level of `grid.js` and
one in `panel.js` collide, and the later file silently wins. `grid.js` uses
`at()` for the pointer-to-cell helper precisely because `panel.js` already owns
`cell()`. Check for collisions when adding top-level names:

```bash
grep -hoE '^(function [a-z_]+|const [A-Z_a-z]+ =)' util.js catalog.js tokens.js grid.js panel.js layout.js code.js app.js | sort | uniq -d
```

`npm run check` (`tools/check.js`) runs the same check on every invocation, so
a collision fails the command instead of surfacing as one file silently
overwriting another's function at load time.

**`textures/` is a real git submodule** (`.gitmodules`, pinned at a commit in
this repo's own index, mode `160000`) - `git -C textures pull` (or any other
update inside it) only moves its own checkout forward; the pin itself is a
separate change, staged and committed here like any other file (`git add
textures`) once `textures/`'s own working tree is at the commit meant to
ship.

**`catalog.js` is loaded two ways.** The renderer takes it as a classic script
and picks its names up as globals; `lvl.js` `require`s it in the main process
for the migration tables. The `module.exports` at the bottom is guarded, and
nothing above it may touch a browser global at load time — `tex()` may
reference `Image` only because it is never called in the main process.

**Always build texture URLs through `texurl()`** in `catalog.js`, which
encodes each path segment; older texture names carried accents, spaces and
`!`. Characters and enemies are now directories of frames
(`enemies/erick/00.png`); the catalog uses `00.png`, the idle frame. The
library ships one backdrop (`backdrops/00.png`), the default `background.png`
(`BGFILE`), and no `icons/`, so `PLACEHOLDER` is a character sprite.

## Driving the app headlessly

There is no test runner. `tools/probe.js` boots the real app, stubbing the
native dialogs so open/save/discard can be driven, then runs `PB_STEPS` (a
JSON array of `[name, js]` pairs) through `executeJavaScript` once the
renderer has loaded and optionally writes a screenshot:

```bash
PB_SHOT=/tmp/shot.png PB_STEPS='[["h","JSON.stringify(Grid.h)"]]' \
	./node_modules/electron/dist/Electron.app/Contents/MacOS/Electron tools/probe.js   # macOS
./node_modules/electron/dist/electron tools/probe.js                                  # Linux/Windows
```

Run the platform's real binary directly rather than `npx electron` or a
`NODE_OPTIONS=--require` preload — either runs before Electron registers its
built-in `electron` module and fails to resolve it. The macOS binary lives
inside `Electron.app`, not at `dist/electron` as on the other two platforms;
`node_modules/electron/path.txt` names the exact relative path if it moves.

Other env vars `tools/probe.js` reads: `PB_OPEN`/`PB_SAVEAS` (paths a stubbed
Open/Save-As dialog returns), `PB_ANSWER` (the button index a stubbed message
box returns, default 1), `PB_WAIT` (ms before `PB_STEPS` runs, default 3500).
`PB_SHOT` is optional; omit it to skip the screenshot.

Because the renderer scripts share a global scope, internals are reachable from
`executeJavaScript`: `Grid`, `App`, `Panel`, `Code`, `Undo`, `Layout`, `setblock()`,
`stroke()`, `at()`, `newdef()`, `menu()`, `closemenu()`. Synthetic
`MouseEvent`s on `#cv` and on `#scripts li` go through the same handlers as
real input, which is the useful way to test the editing rules and the menu.
Main-process-only behaviour (a crashed or hung renderer, dialog button
choices) is easiest driven from a copy of `tools/probe.js` that calls
`webContents.forcefullyCrashRenderer()` or stubs `dialog.showMessageBox` to
never resolve, rather than from a `PB_STEPS` entry, since those are outside
what `executeJavaScript` can reach.
