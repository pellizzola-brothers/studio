/* catalog.js - what the palette can paint and place.
 *
 * A block's id is its column in textures/sheets/blocks.png plus one, since
 * "000" is air: blocks/00.png is "001", blocks/11.png is "012".  The game
 * reads the same table, so an id may never be reused or renumbered here alone.
 *
 * Deliberately absent: the lucky, gold and bronze blocks, the diamond, silver,
 * cloud and start blocks, and the interactives/*_flag sprites were dropped
 * from the texture library, as were star.png and enemies/gombacrack*.png.
 * Nothing here may name a file textures/ no longer ships. */
'use strict';

/* ENDDEF, PLACEHOLDER, BLANKDEF, tex, ready and the sheet helpers are
 * consumed by app.js, grid.js and panel.js in the renderer's shared global
 * scope (CLAUDE.md), not by this file itself. */
/* exported ENDDEF, PLACEHOLDER, BLANKDEF, tex, ready, pngimage, artof, collidesof, checksheets */

const B = 100;		/* world pixels per block: part of the format */
const W = 540;		/* entries per block_data row */
const H = 12;		/* rows in a fresh level - a product decision, not a format one */

const BLOCKS = [
	{id:  1, name: 'brick',                 file: 'blocks/00.png'},
	{id:  2, name: 'floor block',           file: 'blocks/01.png'},
	{id:  3, name: 'ice floor block',       file: 'blocks/02.png'},
	{id:  6, name: 'sponge',                file: 'blocks/05.png'},
	{id:  7, name: 'gravel',                file: 'blocks/06.png'},
	{id:  8, name: 'frozen floor block',    file: 'blocks/07.png'},
	{id: 10, name: 'note block',            file: 'blocks/09.png'},
	{id: 11, name: 'sand',                  file: 'blocks/10.png'}
];

/* Blocks that are entities: dragged into place and scripted like any other,
 * but listed with the blocks in the palette, at `tile`'s place among them.
 * `tile` is the block id each one was once, and its column in blocks.png. */
const BLOCKENTS = [
	{id: 'exclamation',     name: 'exclamation block',     tile: 4,  script: 'exclamation_block.lua',   file: 'blocks/03.png', sheet: 'builtin', row: 9,  frame: 32},
	{id: 'arrow',           name: 'arrow',                 tile: 5,  script: 'arrow_block.lua',         file: 'blocks/04.png', sheet: 'builtin', row: 10, frame: 32, collides: 0},
	{id: 'ice_exclamation', name: 'ice exclamation block', tile: 9,  script: 'exclamation_block.lua',   file: 'blocks/08.png', sheet: 'builtin', row: 11, frame: 32},
	{id: 'end',             name: 'end flag',              tile: 12, script: 'flag_end.lua',            file: 'blocks/11.png', sheet: 'builtin', row: 12, frame: 32}
];

const ENDDEF = 'end';	/* the unique goal; review() in lvl.js and app.js count it */

/* Interactives are entities, not tiles: they are dragged into place and carry a
 * script like any other entity.  The palette keeps them in their own group. */
const ITEMS = [
	{id: 'pizza', script: 'pizza_item', file: 'interactives/pizza/00.png',      sheet: 'builtin', row: 7, frame: 32},
	{id: 'coin',  script: 'coin_item',  file: 'interactives/coin/00.png',       sheet: 'builtin', row: 5, frame: 32},
	{id: 'soda',  script: 'soda_item',  file: 'interactives/energy_drink/00.png', sheet: 'builtin', row: 6, frame: 32}
];

/* Block ids that are entities now: the interactives were 43-45 once, and
 * BLOCKENTS name their own.  Levels holding them are converted on load, so the
 * ids stay reserved and must not be handed to a block.  46 (star) lost its
 * sprite and entity, so it is not converted; review() flags it. */
const ENTTILE = {43: 'pizza', 44: 'coin', 45: 'soda'};
for (const e of BLOCKENTS)
	ENTTILE[e.tile] = e.id;

/* Built-in entity definitions.  `script` is a bare name: the game resolves it
 * against its own script table.  Custom definitions instead carry a path into
 * the level's own scripts/ directory. */
const PLAYER_DEF = 'player';	/* singleton: at most one entity may ever use it */
const SPRITEPX = 32;		/* the edge a block or entity sprite is authored at: drawn at B, or at its size / SPRITEPX of B */
const ENTSIZE = 32;		/* the edge, in sprite pixels, of a newly placed entity */

/* Where each built-in sprite sits in the sheets the game reads.  `row` is
 * the n-th row textures/convert.py packs into sheets/entities.png (top to
 * bottom), or 0 in player.png; `frame` is the edge of that row's cell, the
 * largest sprite in it.  Which row is which entity is a contract, like a
 * block id and its column in the block sheet - pixels cannot say it - so
 * checksheets() only *verifies* the table against the real sheet.  Sprites are
 * still drawn from `file`.  BLOCKENTS and ITEMS carry the same fields. */
const ENTS = [
	/* Each character/enemy is a directory of frames now; 00.png is the idle
	 * one.  characters/pellizzola/ was leandro.png, the canonical player sprite
	 * (textures/ui/main_menu.png's own labelled callout).  The ids and scripts
	 * are the game's and predate the renames, so
	 * only the files moved. */
	{id: PLAYER_DEF, script: 'player.lua', file: 'characters/pellizzola/00.png', sheet: 'player',  row: 0, frame: 32},
	{id: 'chapeleira', script: 'chapeleira.lua', file: 'enemies/chapeleira/00.png', sheet: 'builtin', row: 1, frame: 32},
	{id: 'erick',      script: 'erick.lua',      file: 'enemies/erick/00.png',      sheet: 'builtin', row: 2, frame: 64},
	{id: 'pranta',     script: 'pranta.lua',     file: 'enemies/pranta/00.png',     sheet: 'builtin', row: 3, frame: 32},
	{id: 'pinguim',    script: 'pinguim.lua',    file: 'enemies/tux/00.png',        sheet: 'builtin', row: 4, frame: 32},
	{id: 'bullet',     script: 'bullet.lua',     file: 'enemies/bullet/00.png',     sheet: 'builtin', row: 0, frame: 32},
	{id: 'planta',     script: 'planta.lua',    file: 'characters/plant/00.png',   sheet: 'builtin', row: 8, frame: 32}
];

/* Every built-in definition, whatever palette group lists it. */
const BUILTINS = ENTS.concat(ITEMS, BLOCKENTS);

/* The three values a definition's `sheet` may take: the game's own entity
 * sheet, the player's sheet, or sheet.png at the root of the level's archive.
 * A custom sheet is composed by the studio (app.js's stitch()) so that
 * sprite (frame, row) of size s always sits at (frame * s, row * s). */
const SHEETKINDS = ['builtin', 'player', 'custom'];
const SHEETFILES = {builtin: 'sheets/entities.png', player: 'sheets/player.png', blocks: 'sheets/blocks.png'};
const BLANKDEF = 'pranta';	/* the art a new custom definition starts with */

/* The backdrop a level's background.png starts as (lvl.js's blank()/read()). */
const BGFILE = 'backdrops/00.png';

/* icons/ is gone from the library; any real sprite will do for "no art". */
const PLACEHOLDER = 'characters/plant/00.png';

const tiles = new Map();	/* block id -> catalog entry */
for (const t of BLOCKS)
	tiles.set(t.id, t);

const entdefs = new Map();	/* definition id -> catalog entry */
for (const e of BUILTINS)
	entdefs.set(e.id, e);

/* The {sheet, row, frame} a built-in definition is written with; anything
 * the catalog does not know gets BLANKDEF's, so no field is ever empty. */
function spriteof(id)
{
	const c = entdefs.get(id) || entdefs.get(BLANKDEF);
	return {sheet: c.sheet, row: c.row, frame: c.frame};
}

/* The `collides` (1 or 0) a new definition `id` starts with: 1, unless the
 * catalog entry says otherwise. */
function collidesof(id)
{
	const c = entdefs.get(id);
	return c && c.collides === 0 ? 0 : 1;
}

/* Width and height of a PNG from its IHDR chunk, or null if `b` is not one.
 * Enough to validate a sheet without decoding it. */
function pngsize(b)
{
	const sig = [137, 80, 78, 71, 13, 10, 26, 10];
	if (!b || b.length < 24 || sig.some((v, i) => b[i] !== v))
		return null;
	const u32 = i => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
	return {w: u32(16), h: u32(20)};
}

/* Encode each path segment, in case a name is not URL-safe. */
function texurl(file)
{
	return 'textures/' + file.split('/').map(encodeURIComponent).join('/');
}

const cache = new Map();

/* Images decode asynchronously; `redraw` fires once each one lands. */
function tex(file, redraw)
{
	let im = cache.get(file);
	if (im)
		return im;
	im = new Image();
	im.onload = im.onerror = redraw;
	im.src = texurl(file);
	cache.set(file, im);
	return im;
}

function ready(im) { return im && im.complete && im.naturalWidth > 0; }

/* A PNG the level carries (sheet.png, background.png), decoded.  Keyed on the
 * byte array itself, which is replaced (never mutated) on import and by undo,
 * so a changed image is exactly a changed reference; a WeakMap lets the old
 * ones go with the undo history that still holds them. */
const pngcache = new WeakMap();

function pngimage(bytes, redraw)
{
	if (!bytes)
		return null;
	let im = pngcache.get(bytes);
	if (!im) {
		im = new Image();
		const url = URL.createObjectURL(new Blob([bytes], {type: 'image/png'}));
		im.onload = () => { URL.revokeObjectURL(url); redraw(); };
		im.src = url;
		pngcache.set(bytes, im);
	}
	return im;
}

/* What to draw for definition `id`: a catalog entry (an individual file), or
 * {custom: def} for a slice of the level's sheet.png.  A custom definition
 * that points at a built-in row borrows that entry's file; art the catalog
 * has no file for is PLACEHOLDER. */
function artof(id, defs)
{
	const c = entdefs.get(id);
	if (c)
		return c;
	const d = defs.find(v => v.id === id);
	if (d && d.sheet === 'custom')
		return {custom: d};
	return (d && BUILTINS.find(e => e.sheet === d.sheet && e.row === d.row)) ||
		{file: PLACEHOLDER};
}

/* Reads each built-in sheet and checks it holds the rows ENTS, ITEMS and
 * BLOCKENTS claim.  Only the size can be checked: a full-bleed block sprite
 * leaves no transparent gap between its row and the next.  Resolves to a list
 * of problems, empty when the table and the sheets agree. */
async function checksheets()
{
	const out = [];

	for (const kind of Object.keys(SHEETFILES)) {
		const im = new Image();
		im.src = texurl(SHEETFILES[kind]);
		try {
			await im.decode();
		} catch (e) {
			out.push(SHEETFILES[kind] + ' did not load');
			continue;
		}
		/* Rows stack, so the named ones need the sum of their frames. */
		const need = BUILTINS.filter(e => e.sheet === kind).reduce((h, e) => h + e.frame, 0);
		if (im.naturalHeight < need)
			out.push(SHEETFILES[kind] + ' is ' + im.naturalHeight + 'px tall, catalog.js names ' + need);
		/* The blocks sheet is one row, one SPRITEPX column per block id, entities' former ids included. */
		const cols = BLOCKS.length + BLOCKENTS.length;
		if (kind === 'blocks' && im.naturalWidth !== cols * SPRITEPX)
			out.push(SHEETFILES[kind] + ' is ' + im.naturalWidth + 'px wide, catalog.js names ' + cols + ' blocks');
	}
	return out;
}

/* lvl.js pulls the tables in from the main process; the renderer loads this as
 * a plain script and picks the same names up as globals. */
if (typeof module !== 'undefined' && module.exports)
	module.exports = {B, W, H, BLOCKS, ITEMS, ENTS, BLOCKENTS, BUILTINS, BGFILE, ENTTILE, ENDDEF, PLAYER_DEF, ENTSIZE, SPRITEPX,
		SHEETKINDS, spriteof, collidesof, pngsize};
