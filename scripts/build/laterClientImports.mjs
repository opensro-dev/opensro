/*
===========================================================================

laterClientImports.mjs - the later client's imported assets

The M window's dungeon pages and their chrome exist in the later
client only (issues #2661, #3210), so the build imports them from the
pinned VSRO archive and never commits the art: the Python importers
verify the archive against its pin (#2956), publish into the loose public
tree, and these steps claim what they published for the publication
ledger. Which archive is shared/laterClientRoot.mjs's call: the shell's
SRO_VSRO_ROOT, else the one the game tree's variant was built from. Only
a tree with neither prints the one skip line per step and ships the plain
world map; a named root without its archive fails the build.

===========================================================================
*/
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

import { resolveVsroRoot, stampedVsroRoot } from "./shared/laterClientRoot.mjs";
import { runPython } from "./shared/pythonRun.mjs";
import { claimPublicPaths } from "./shared/publicationLedger.mjs";
import { publicRoot, rebuildRoot } from "./world/paths.mjs";

// The later client's dungeon floor pages (#2661) live under this catalogue;
// the client asks for exactly it and the images it names.
const LATER_DUNGEON_MAP_CATALOG = "/assets/data/later-dungeon-map.json";

/*
================
vsroImportPlan

The plan every VSRO step makes for one environment: run its importer
against the resolved later client, or skip with its one line when
neither the shell nor the variant stamp names one. archiveThere says
the folder holds a Media.pk2. A named folder without it throws: the tree
was built to carry the later art, and the quiet skip shipped a release
variant without it (11-17).
================
*/
function vsroImportPlan( step, env, archiveThere, stamped ) {
	const { root, source } = resolveVsroRoot( env, stamped );
	if ( !root ) {
		return {
			run: false,
			line: `${step.label}: skipped (SRO_VSRO_ROOT is not set and no variant stamp names a later client; ` +
				`${step.without})`
		};
	}
	if ( !archiveThere ) {
		throw Error(
			`${step.label}: ${source} names the later client ${root}, but it holds no Media.pk2. Restore that ` +
				`folder or set SRO_VSRO_ROOT to the pinned VSRO client; without it ${step.without}.`
		);
	}
	return { run: true, root, args: [ step.script, "--vsro-root", root ] };
}

/*
================
vsroStepPlan

A step's plan against the real environment: resolves the root once,
looks for its archive, then asks plan.
================
*/
async function vsroStepPlan( plan, stamped ) {
	const { root } = resolveVsroRoot( process.env, stamped );
	const archiveThere = root !== "" &&
		await stat( path.join( root, "Media.pk2" ) ).then( ( entry ) => entry.isFile(), () => false );
	return plan( process.env, archiveThere, stamped );
}

/*
================
laterDungeonMapImportPlan

What the dungeon-map step does with one environment (vsroImportPlan):
run the importer against the resolved later client, or skip with the one
line the build prints. The importer verifies the archive against its pin
before reading a byte, so a wrong archive fails the build rather than
slipping in (#2956).
================
*/
export function laterDungeonMapImportPlan( env = process.env, archiveThere = false, stamped = stampedVsroRoot() ) {
	return vsroImportPlan(
		{
			label: "Later dungeon maps",
			without: "the M window keeps the plain world map",
			script: "scripts/vsro/import_vsro_dungeon_maps.py"
		},
		env,
		archiveThere,
		stamped
	);
}

/*
================
laterDungeonMapPublicPaths

The public paths one import publishes, read back from its own catalogue
so the publication ledger claims exactly what the client will ask for:
the catalogue, one stitched page per floor, and the gate sign icon.
================
*/
export function laterDungeonMapPublicPaths( catalog ) {
	const paths = [ LATER_DUNGEON_MAP_CATALOG ];
	if ( catalog && typeof catalog.imageRoot === "string" ) {
		for ( const map of catalog.maps ?? [] ) {
			if ( typeof map?.image === "string" && map.image ) paths.push( catalog.imageRoot + map.image + ".png" );
		}
		if ( typeof catalog.signIcon === "string" && catalog.signIcon ) {
			paths.push( catalog.imageRoot + catalog.signIcon + ".png" );
		}
	}
	return paths;
}

/*
================
importLaterDungeonMapsStep

The M window's dungeon floor pages are native in the later client only
(#2661), so the build imports them from the pinned archive when one is
configured and never commits the art: the catalogue and its stitched
pages land in the loose public tree after the preload sweep and the
texture variants, in time for the final pack tail, and the step claims
them for the publication ledger. Without the archive the build says so
in one line and ships the plain world map.
================
*/
export async function importLaterDungeonMapsStep( stamped = stampedVsroRoot() ) {
	const plan = await vsroStepPlan( laterDungeonMapImportPlan, stamped );
	if ( !plan.run ) {
		console.log( plan.line );
		return { skipped: true };
	}
	const result = await runPython( plan.args, {
		task: "[dungeon-maps] later-client dungeon map import",
		cwd: rebuildRoot,
		context: [
			"The dungeon floor pages are native to the later client (#2661); the build imports them " +
			"from the pinned VSRO archive (SRO_VSRO_ROOT) and publishes them with the other loose assets."
		]
	} );
	const output = result.stdout.trim();
	if ( output ) console.log( output );
	const catalog = JSON.parse(
		await readFile( path.join( publicRoot, "assets", "data", "later-dungeon-map.json" ), "utf8" )
	);
	claimPublicPaths( laterDungeonMapPublicPaths( catalog ) );
	return { maps: Array.isArray( catalog.maps ) ? catalog.maps.length : 0 };
}

// The later client's M window page sets: the Battle Arena's (#3910) and the
// Forgotten World's (native), one catalogue each with the pictures they name,
// beside the v1.150 world map pictures.
const LATER_ARENA_MAP_CATALOG = "/assets/data/later-arena-map.json";
const LATER_FORGOTTEN_WORLD_MAP_CATALOG = "/assets/data/later-forgotten-world-map.json";
// A later page keeps its picture's own archive folder under the v1.150
// extraction: interface/worldmap/map/ for the arena, the dungeon folder for
// the Forgotten World's gate sign.
const MEDIA_EXTRACTED_ROOT = "/assets/images/Media_extracted/";
const WORLDMAP_ARCHIVE_ROOT = "interface/worldmap/";

/*
================
laterArenaMapImportPlan

What the regional map step does with one environment: the dungeon pages'
contract (SRO_VSRO_ROOT folder, else the one skip line), because one
archive carries both.
================
*/
export function laterArenaMapImportPlan( env = process.env, archiveThere = false, stamped = stampedVsroRoot() ) {
	return vsroImportPlan(
		{
			label: "Later regional maps",
			without: "the M window keeps the overview in a Battle Arena and on the Forgotten World's maps",
			script: "scripts/vsro/import_vsro_arena_maps.py"
		},
		env,
		archiveThere,
		stamped
	);
}

/*
================
laterArenaMapPublicPaths

The public paths one regional page set publishes, read back from its own
catalogue: the catalogue, every page's picture and every sign's, each from
the cell's own archive folder. Kind 1 rows carry label codes, not pictures,
so only kind 2 rows name a sign picture.
================
*/
export function laterArenaMapPublicPaths( catalog, catalogPath = LATER_ARENA_MAP_CATALOG ) {
	const pictures = new Set();
	const add = cell => {
		const path = typeof cell === "string" ? cell.replaceAll( "\\", "/" ).toLowerCase() : "";
		if ( !path.startsWith( WORLDMAP_ARCHIVE_ROOT ) || !path.endsWith( ".ddj" ) || path.includes( ".." ) ) return;
		pictures.add( MEDIA_EXTRACTED_ROOT + path.replace( /\.ddj$/, ".png" ) );
	};
	for ( const row of catalog?.rows ?? [] ) add( row?.[3] );
	for ( const row of catalog?.signs ?? [] ) {
		if ( row?.[1] !== "2" ) continue;
		add( row?.[2] );
	}
	return [ catalogPath, ...pictures ];
}

/*
================
importLaterArenaMapsStep

The M window's Battle Arena pages are the later client's (#3910) and its
Forgotten World pages are native, so the build imports both page sets from
the pinned archive when one is configured, as the dungeon pages are, and
claims them for the publication ledger. One importer writes both
catalogues, so one run publishes both.
================
*/
export async function importLaterArenaMapsStep( stamped = stampedVsroRoot() ) {
	const plan = await vsroStepPlan( laterArenaMapImportPlan, stamped );
	if ( !plan.run ) {
		console.log( plan.line );
		return { skipped: true };
	}
	const result = await runPython( plan.args, {
		task: "[arena-maps] later-client regional map import",
		cwd: rebuildRoot,
		context: [
			"The Battle Arena's M window pages are the later client's (#3910) and its Forgotten World pages " +
			"are native; the build imports both from the pinned VSRO archive (SRO_VSRO_ROOT) and publishes " +
			"them with the other loose assets."
		]
	} );
	const output = result.stdout.trim();
	if ( output ) console.log( output );
	const arena = JSON.parse(
		await readFile( path.join( publicRoot, "assets", "data", "later-arena-map.json" ), "utf8" )
	);
	const forgottenWorld = JSON.parse(
		await readFile( path.join( publicRoot, "assets", "data", "later-forgotten-world-map.json" ), "utf8" )
	);
	claimPublicPaths( [
		...laterArenaMapPublicPaths( arena ),
		...laterArenaMapPublicPaths( forgottenWorld, LATER_FORGOTTEN_WORLD_MAP_CATALOG )
	] );
	const pages = ( catalog ) => Array.isArray( catalog.rows ) ? catalog.rows.length : 0;
	return { pages: pages( arena ) + pages( forgottenWorld ) };
}

// The later client's M window chrome (issue #3210, the v1.188 layout):
// the big globe, the follow pin's two mode faces, the floor selector,
// the window's foot, corner and map edges, the guide tabs and the reverse
// return point's three faces (#3391), under the interface folders the
// v1.150 extraction already publishes.
const LATER_WORLDMAP_BUTTON_ROOT = "/assets/images/Media_extracted/interface/";

/*
================
laterWorldMapButtonsImportPlan

What the world-map button step does with one environment: the same
contract as the dungeon maps beside it (SRO_VSRO_ROOT folder, else the
one skip line), because one archive carries both.
================
*/
export function laterWorldMapButtonsImportPlan( env = process.env, archiveThere = false, stamped = stampedVsroRoot() ) {
	return vsroImportPlan(
		{
			label: "Later world map buttons",
			without: "the dungeon pages keep the plain strip",
			script: "scripts/vsro/import_vsro_worldmap_buttons.py"
		},
		env,
		archiveThere,
		stamped
	);
}

/*
================
laterWorldMapButtonPublicPaths

The public paths one button import publishes: a fixed set, named here
once so the step claims exactly what the map tools will ask for.
================
*/
export function laterWorldMapButtonPublicPaths() {
	return [
		"worldmap/wmap_big_button_world",
		"worldmap/wmap_button_automatic",
		"worldmap/wmap_button_passivity",
		"worldmap/wmap_up_button",
		"worldmap/wmap_up_button_disable",
		"worldmap/wmap_down_button",
		"worldmap/wmap_down_button_disable",
		"worldmap/wmap_floor_box",
		"worldmap/wmap_floor_choice_box",
		"worldmap/wmap_floor_big_box",
		"worldmap/wmap_wnd_bottom_frame",
		"worldmap/wmap_wnd_corner_02",
		"worldmap/wmap_window_edge_1",
		"worldmap/wmap_window_edge_2",
		"worldmap/wmap_window_edge_3",
		"worldmap/wmap_window_edge_4",
		"guide/gd_area_tab_on",
		"guide/gd_area_tab_off",
		"guide/gd_monster_tab_on",
		"guide/gd_monster_tab_off",
		"guide/gd_long_index_open",
		"guide/gd_long_contents_event",
		"worldmap/map/xy_returnicon",
		"worldmap/map/xy_returnicon_focus",
		"worldmap/map/xy_returnicon_press",
		"worldmap/map/map_return",
		"worldmap/map/map_return_focus",
		"worldmap/map/map_return_press"
	].map( ( name ) => LATER_WORLDMAP_BUTTON_ROOT + name + ".png" );
}

/*
================
importLaterWorldMapButtonsStep

The globe, the follow pin and the floor selector of the later client's
dungeon pages (issue #3210) come from the same pinned archive and the
same convention as the floor pages: imported loose beside the v1.150
worldmap images after the preload sweep, claimed for the publication
ledger, and skipped with one line without the archive.
================
*/
export async function importLaterWorldMapButtonsStep( stamped = stampedVsroRoot() ) {
	const plan = await vsroStepPlan( laterWorldMapButtonsImportPlan, stamped );
	if ( !plan.run ) {
		console.log( plan.line );
		return { skipped: true };
	}
	const result = await runPython( plan.args, {
		task: "[dungeon-maps] later-client world map button import",
		cwd: rebuildRoot,
		context: [
			"The dungeon pages' globe, follow pin and floor selector are native to the later client " +
			"(issue #3210); the build imports them from the pinned VSRO archive (SRO_VSRO_ROOT) and " +
			"publishes them with the other loose assets."
		]
	} );
	const output = result.stdout.trim();
	if ( output ) console.log( output );
	const paths = laterWorldMapButtonPublicPaths();
	await assertPublishedFiles( publicRoot, paths, "world map button" );
	claimPublicPaths( paths );
	return { buttons: paths.length };
}

/*
================
assertPublishedFiles

Every public path an import step is about to claim must be a file under
root: a step never claims what its importer did not write. label names
the import in the refusal.
================
*/
export async function assertPublishedFiles( root, publicPaths, label ) {
	for ( const publicPath of publicPaths ) {
		const there = await stat( path.join( root, publicPath ) )
			.then( ( entry ) => entry.isFile(), () => false );
		if ( !there ) throw Error( `The ${label} import published no ${publicPath}` );
	}
}

// The later client's quest windows (#4245): res_ui/questlist.2dt and
// res_ui/questminilist.2dt as JSON layouts, with the art they name.
const LATER_RES_LAYOUT_INDEX = "/assets/data/res-ui/index.json";

/*
================
laterResLayoutsImportPlan

What the quest layout step does with one environment: the same contract
as the world map buttons, because one pinned archive carries both.
================
*/
export function laterResLayoutsImportPlan( env = process.env, archiveThere = false, stamped = stampedVsroRoot() ) {
	return vsroImportPlan(
		{
			label: "Later quest window layouts",
			without: "the quest list keeps the v1.150 page",
			script: "scripts/vsro/import_vsro_res_layouts.py"
		},
		env,
		archiveThere,
		stamped
	);
}

/*
================
laterResLayoutPublicPaths

The public paths one layout import owns, read from the index it writes:
the importer decides which art the layouts name, so the claim follows
its record instead of a second list here.
================
*/
export function laterResLayoutPublicPaths( index ) {
	if ( !index || !Array.isArray( index.published ) || !Array.isArray( index.layouts ) ) {
		throw Error( "The quest layout import wrote no usable index" );
	}
	return [ LATER_RES_LAYOUT_INDEX, ...index.published ];
}

/*
================
importLaterResLayoutsStep

Runs the importer against the pinned archive, checks every file its index
names is there, and claims them; skipped with one line without the archive.
================
*/
export async function importLaterResLayoutsStep( stamped = stampedVsroRoot() ) {
	const plan = await vsroStepPlan( laterResLayoutsImportPlan, stamped );
	if ( !plan.run ) {
		console.log( plan.line );
		return { skipped: true };
	}
	const result = await runPython( plan.args, {
		task: "[quest-layouts] later-client res_ui layout import",
		cwd: rebuildRoot,
		context: [
			"The quest list and the mini quest tracker are the later client's res_ui windows (#4245); " +
			"the build imports their layouts and art from the pinned VSRO archive (SRO_VSRO_ROOT)."
		]
	} );
	const output = result.stdout.trim();
	if ( output ) console.log( output );
	const index = JSON.parse( await readFile( path.join( publicRoot, LATER_RES_LAYOUT_INDEX ), "utf8" ) );
	const paths = laterResLayoutPublicPaths( index );
	await assertPublishedFiles( publicRoot, paths, "quest layout" );
	claimPublicPaths( paths );
	return { layouts: index.layouts.length, files: paths.length };
}

// The renewal M map's guide (issue #3387): its tables, the hunting
// ground masks and the guide's own art, from the operator's pinned
// v1.696 client (SRO_V1696_ROOT), the only client that ships them.
const LATER_WORLDMAP_GUIDE_CATALOG = "/assets/data/worldmap-guide.json";

/*
================
laterWorldMapGuideImportPlan

What the guide step does with one environment: run the importer
against SRO_V1696_ROOT's folder, or skip with the one line the build
prints. The importer verifies the archive against its pin first.
================
*/
export function laterWorldMapGuideImportPlan( env = process.env, archiveThere = false ) {
	const root = (env.SRO_V1696_ROOT ?? "").trim();
	if ( !root ) {
		return {
			run: false,
			line: "Later world map guide: skipped (SRO_V1696_ROOT is not set; the M map guide stays empty)"
		};
	}
	if ( !archiveThere ) {
		return { run: false, line: `Later world map guide: skipped (no Media.pk2 under SRO_V1696_ROOT ${root})` };
	}
	return { run: true, root, args: [ "scripts/vsro/import_v1696_worldmap_guide.py", "--v1696-root", root ] };
}

/*
================
laterWorldMapGuidePublicPaths

The public paths one guide import publishes, read back from its own
catalogue: the catalogue, its art and every monster's tile masks.
================
*/
export function laterWorldMapGuidePublicPaths( catalog ) {
	const paths = [ LATER_WORLDMAP_GUIDE_CATALOG ];
	if ( catalog && typeof catalog.imageRoot === "string" ) {
		for ( const name of catalog.art ?? [] ) {
			if ( typeof name === "string" && name ) paths.push( catalog.imageRoot + name + ".png" );
		}
		for ( const monster of catalog.monsters ?? [] ) {
			for ( const tile of monster?.tiles ?? [] ) {
				if ( typeof tile?.[2] === "string" && tile[2] ) paths.push( catalog.imageRoot + tile[2] + ".png" );
			}
		}
	}
	return paths;
}

/*
================
importLaterWorldMapGuideStep

The guide's data and art are imported loose beside the v1.150 interface
images after the preload sweep, claimed for the publication ledger, and
skipped with one line without the archive, as the steps above.
================
*/
export async function importLaterWorldMapGuideStep() {
	const root = (process.env.SRO_V1696_ROOT ?? "").trim();
	const archiveThere = root !== "" &&
		await stat( path.join( root, "Media.pk2" ) ).then( ( entry ) => entry.isFile(), () => false );
	const plan = laterWorldMapGuideImportPlan( process.env, archiveThere );
	if ( !plan.run ) {
		console.log( plan.line );
		return { skipped: true };
	}
	const result = await runPython( plan.args, {
		task: "[worldmap-guide] later-client world map guide import",
		cwd: rebuildRoot,
		context: [
			"The M map guide's tables and art are native to the v1.696 client (#3387); the build imports " +
			"them from the pinned archive (SRO_V1696_ROOT) and publishes them with the other loose assets."
		]
	} );
	const output = result.stdout.trim();
	if ( output ) console.log( output );
	const catalog = JSON.parse(
		await readFile( path.join( publicRoot, "assets", "data", "worldmap-guide.json" ), "utf8" )
	);
	claimPublicPaths( laterWorldMapGuidePublicPaths( catalog ) );
	return { monsters: Array.isArray( catalog.monsters ) ? catalog.monsters.length : 0 };
}

// CIFMacroSystemGuide's under-minimap icon (#3907): icon/etc/mecro_0.ddj
// from the pinned v1.696 Media.pk2 (SRO_V1696_ROOT).
const LATER_MACRO_GUIDE_ICON = "/assets/images/Media_extracted/icon/etc/mecro_0.png";

/*
================
laterMacroGuideImportPlan
================
*/
export function laterMacroGuideImportPlan( env = process.env, archiveThere = false ) {
	const root = (env.SRO_V1696_ROOT ?? "").trim();
	if ( !root ) {
		return {
			run: false,
			line: "Later macro guide: skipped (SRO_V1696_ROOT is not set; the under-minimap macro icon stays missing)"
		};
	}
	if ( !archiveThere ) {
		return { run: false, line: `Later macro guide: skipped (no Media.pk2 under SRO_V1696_ROOT ${root})` };
	}
	return { run: true, root, args: [ "scripts/vsro/import_v1696_macro_guide.py", "--v1696-root", root ] };
}

/*
================
laterMacroGuidePublicPaths
================
*/
export function laterMacroGuidePublicPaths() {
	return [ LATER_MACRO_GUIDE_ICON ];
}

/*
================
importLaterMacroGuideStep

Publishes mecro_0.png for CIFMacroSystemGuide. Without the archive the
build says so in one line; the HUD hides the button when the image is
missing.
================
*/
export async function importLaterMacroGuideStep() {
	const root = (process.env.SRO_V1696_ROOT ?? "").trim();
	const archiveThere = root !== "" &&
		await stat( path.join( root, "Media.pk2" ) ).then( ( entry ) => entry.isFile(), () => false );
	const plan = laterMacroGuideImportPlan( process.env, archiveThere );
	if ( !plan.run ) {
		console.log( plan.line );
		return { skipped: true };
	}
	const result = await runPython( plan.args, {
		task: "[macro-guide] later-client SRO Macro guide icon import",
		cwd: rebuildRoot,
		context: [
			"CIFMacroSystemGuide's mecro_0 icon is native to the v1.696 client (#3907); the build imports " +
			"it from the pinned archive (SRO_V1696_ROOT) beside the other Media_extracted icons."
		]
	} );
	const output = result.stdout.trim();
	if ( output ) console.log( output );
	const paths = laterMacroGuidePublicPaths();
	for ( const publicPath of paths ) {
		const there = await stat( path.join( publicRoot, publicPath ) )
			.then( ( entry ) => entry.isFile(), () => false );
		if ( !there ) throw Error( `The macro guide import published no ${publicPath}` );
	}
	claimPublicPaths( paths );
	return { icons: paths.length };
}

// The Collection Book's data and art (#4898 slice 2): the 32 talismans'
// big icons and the underbar's book icon from the pinned v1.696 Media.pk2
// (SRO_V1696_ROOT), plus the client's theme/item catalogue. The window is
// shown only on a shard running SRO_CAP110_TEMPLE, so the step runs only
// with that switch on; its Python importer owns the same flag.
const LATER_COLLECTION_BOOK_CATALOG = "/assets/data/collection-book.json";

/*
================
laterCollectionBookImportPlan

What the Collection Book step does with one environment: publish the
catalogue and art from SRO_V1696_ROOT with SRO_CAP110_TEMPLE on, or skip
with one line while the switch is off. The switch on with no pinned client
refuses, as the talisman layer itself does: an operator who turned the
book on gets the book or a failure, never a quiet shard without it.
================
*/
export function laterCollectionBookImportPlan( env = process.env, archiveThere = false ) {
	const flag = (env.SRO_CAP110_TEMPLE ?? "").trim().toLowerCase();
	if ( ![ "1", "on", "true" ].includes( flag ) ) {
		return { run: false, line: "Collection Book: skipped (SRO_CAP110_TEMPLE is off)" };
	}
	const root = (env.SRO_V1696_ROOT ?? "").trim();
	if ( !root ) {
		throw Error(
			"Collection Book: SRO_CAP110_TEMPLE is on, but SRO_V1696_ROOT is not set. " +
				"Pass the pinned v1.696 client folder or set SRO_V1696_ROOT."
		);
	}
	if ( !archiveThere ) {
		throw Error(
			`Collection Book: SRO_CAP110_TEMPLE is on, but ${root} holds no Media.pk2. ` +
				"Set SRO_V1696_ROOT to the pinned v1.696 client folder."
		);
	}
	return {
		run: true,
		root,
		args: [ "scripts/content/temple_talisman_import.py", "--publish", "--v1696-root", root ]
	};
}

/*
================
laterCollectionBookPublicPaths

The public paths the importer's own catalogue names: the data file, the
32 big icons and the underbar icon, each .ddj published as .png.
================
*/
export function laterCollectionBookPublicPaths( catalog ) {
	if ( !catalog || !Array.isArray( catalog.items ) ) {
		throw Error( "The Collection Book import wrote no usable catalogue" );
	}
	const imageRoot = typeof catalog.imageRoot === "string" ? catalog.imageRoot : "/assets/images/Media_extracted/";
	const paths = [ LATER_COLLECTION_BOOK_CATALOG ];
	for ( const item of catalog.items ) {
		if ( typeof item?.bigIcon === "string" && item.bigIcon ) {
			paths.push( imageRoot + item.bigIcon.replace( /\.ddj$/, ".png" ) );
		}
	}
	if ( typeof catalog.underbarIcon === "string" && catalog.underbarIcon ) {
		paths.push( imageRoot + catalog.underbarIcon.replace( /\.ddj$/, ".png" ) );
	}
	return paths;
}

/*
================
importLaterCollectionBookStep

Runs the shared talisman importer's publication entry point, checks every
path its catalogue names is there, and claims them; the switch off is one
skip line, and the switch on without the pinned client refuses before the
importer runs.
================
*/
export async function importLaterCollectionBookStep() {
	const root = (process.env.SRO_V1696_ROOT ?? "").trim();
	const archiveThere = root !== "" &&
		await stat( path.join( root, "Media.pk2" ) ).then( ( entry ) => entry.isFile(), () => false );
	const plan = laterCollectionBookImportPlan( process.env, archiveThere );
	if ( !plan.run ) {
		console.log( plan.line );
		return { skipped: true };
	}
	const result = await runPython( plan.args, {
		task: "[collection-book] later-client Collection Book import",
		cwd: rebuildRoot,
		context: [
			"The Collection Book's themes, stories, icons and underbar entry are native to the v1.696 " +
			"client (#4898); the build imports them from the pinned archive (SRO_V1696_ROOT)."
		]
	} );
	const output = result.stdout.trim();
	if ( output ) console.log( output );
	const catalog = JSON.parse( await readFile( path.join( publicRoot, LATER_COLLECTION_BOOK_CATALOG ), "utf8" ) );
	const paths = laterCollectionBookPublicPaths( catalog );
	await assertPublishedFiles( publicRoot, paths, "Collection Book" );
	claimPublicPaths( paths );
	return { themes: catalog.themes?.length ?? 0, items: catalog.items.length, files: paths.length };
}

// The centre banner's plate art (#3260): interface/ifcommon/com_center_*
// from the pinned v1.696 Media.pk2 (SRO_V1696_ROOT). v1.150 has neither
// the banner nor the art; the success announcements wear this violet
// plate centred on screen when the import is published.
const LATER_CENTRE_BANNER_ROOT = "/assets/images/Media_extracted/interface/ifcommon/";
/*
================
laterCentreBannerImportPlan
================
*/
export function laterCentreBannerImportPlan( env = process.env, archiveThere = false ) {
	const root = (env.SRO_V1696_ROOT ?? "").trim();
	if ( !root ) {
		return {
			run: false,
			line:
				"Later centre banner: skipped (SRO_V1696_ROOT is not set; the success announcements keep the notice plate)"
		};
	}
	if ( !archiveThere ) {
		return { run: false, line: `Later centre banner: skipped (no Media.pk2 under SRO_V1696_ROOT ${root})` };
	}
	return { run: true, root, args: [ "scripts/vsro/import_v1696_centre_banner.py", "--v1696-root", root ] };
}

/*
================
laterCentreBannerPublicPaths
================
*/
export function laterCentreBannerPublicPaths() {
	return [ "corner", "edge", "edge2" ].map( ( part ) => LATER_CENTRE_BANNER_ROOT + `com_center_${part}.png` );
}

/*
================
importLaterCentreBannerStep

Publishes the centre banner's three plate PNGs for the reinforcement
success announcements. Without the archive the build says so in one
line; the HUD keeps the native notice plate when the art is missing.
================
*/
export async function importLaterCentreBannerStep() {
	const root = (process.env.SRO_V1696_ROOT ?? "").trim();
	const archiveThere = root !== "" &&
		await stat( path.join( root, "Media.pk2" ) ).then( ( entry ) => entry.isFile(), () => false );
	const plan = laterCentreBannerImportPlan( process.env, archiveThere );
	if ( !plan.run ) {
		console.log( plan.line );
		return { skipped: true };
	}
	const result = await runPython( plan.args, {
		task: "[centre-banner] later-client centre banner plate import",
		cwd: rebuildRoot,
		context: [
			"The centre banner's plate art is native to the v1.696 client (#3260); the build imports " +
			"it from the pinned archive (SRO_V1696_ROOT) beside the v1.150 notice plates."
		]
	} );
	const output = result.stdout.trim();
	if ( output ) console.log( output );
	const paths = laterCentreBannerPublicPaths();
	for ( const publicPath of paths ) {
		const there = await stat( path.join( publicRoot, publicPath ) )
			.then( ( entry ) => entry.isFile(), () => false );
		if ( !there ) throw Error( `The centre banner import published no ${publicPath}` );
	}
	claimPublicPaths( paths );
	return { plates: paths.length };
}

// The reverse return map's destination table (SRO_REVERSE_RETURN_MAP):
// the later client's refoptionalteleport.txt, written beside the v1.150
// extraction (extracted/VsroOptionalTeleport_extracted) for the server
// game-data build to project. Without it the server infers its points
// from the recall gates and every unique nest, which is not the table
// the later client offers.

/*
================
laterOptionalTeleportImportPlan

What the reverse return table step does with one environment: the same
contract as the map buttons (SRO_VSRO_ROOT folder, else the one skip
line), because one archive carries both. The importer verifies the
archive against its pin before reading a byte.
================
*/
export function laterOptionalTeleportImportPlan(
	env = process.env,
	archiveThere = false,
	stamped = stampedVsroRoot()
) {
	return vsroImportPlan(
		{
			label: "Later reverse return table",
			without: "the server infers its map points",
			script: "scripts/vsro/import_vsro_optional_teleport.py"
		},
		env,
		archiveThere,
		stamped
	);
}

/*
================
importLaterOptionalTeleportStep

Writes the import into the game root, not the public tree: the client
receives the points from the server's world references, so nothing is
published or claimed here. Skipped with one line without the archive.
================
*/
export async function importLaterOptionalTeleportStep( stamped = stampedVsroRoot() ) {
	const plan = await vsroStepPlan( laterOptionalTeleportImportPlan, stamped );
	if ( !plan.run ) {
		console.log( plan.line );
		return { skipped: true };
	}
	const result = await runPython( plan.args, {
		task: "[reverse-return] later-client optional teleport import",
		cwd: rebuildRoot,
		context: [
			"The reverse return map's destinations are the later client's refoptionalteleport.txt; the build " +
			"imports them from the pinned VSRO archive (SRO_VSRO_ROOT) for the server game-data build."
		]
	} );
	const output = result.stdout.trim();
	if ( output ) console.log( output );
	return { imported: true };
}

// The later client's dungeon floor minimaps: v1.150 ships floor art for
// Donwhang Stone Cave alone, the pinned later client also has minimap_d/jinsi
// (the Ch'in Tomb's floors) and minimap_d/flame_dungeon (Flame Mountain's) on
// the same grid. Their own catalogue sits beside the retail one, which never
// changes; the client merges it into the dungeons' empty floors
// (runtime/ui/hud/minimap.ts).
const LATER_TOMB_MINIMAP_CATALOG = "/assets/data/later-dungeon-minimap.json";

/*
================
laterTombMinimapImportPlan

What the dungeon minimap step does with one environment: the same contract
as the dungeon maps (SRO_VSRO_ROOT folder, else the one skip line),
because one archive carries both. The importer verifies the archive
against its pin before reading a byte.
================
*/
export function laterTombMinimapImportPlan( env = process.env, archiveThere = false, stamped = stampedVsroRoot() ) {
	return vsroImportPlan(
		{
			label: "Later dungeon minimap",
			without: "the Ch'in Tomb and Flame Mountain keep an empty minimap",
			script: "scripts/vsro/import_vsro_tomb_minimap.py"
		},
		env,
		archiveThere,
		stamped
	);
}

/*
================
laterTombMinimapPublicPaths

The public paths one import publishes, read back from its own catalogue
so the publication ledger claims exactly what the client will ask for:
the catalogue and every tile it names.
================
*/
export function laterTombMinimapPublicPaths( catalog ) {
	const paths = [ LATER_TOMB_MINIMAP_CATALOG ];
	for ( const tile of catalog?.tilePaths ?? [] ) {
		if ( typeof tile === "string" && tile ) paths.push( tile );
	}
	return paths;
}

/*
================
importLaterTombMinimapStep

Before this step the import ran by hand only, so a full build retired a
tree's dungeon tiles and the radar lost its background in the Ch'in Tomb
and in Flame Mountain. Now the tiles land in the loose public tree with the
other later-client imports, in time for the final pack tail, and the step
claims them. Without the archive the build says so in one line.
================
*/
export async function importLaterTombMinimapStep( stamped = stampedVsroRoot() ) {
	const plan = await vsroStepPlan( laterTombMinimapImportPlan, stamped );
	if ( !plan.run ) {
		console.log( plan.line );
		return { skipped: true };
	}
	const result = await runPython( plan.args, {
		task: "[tomb-minimap] later-client dungeon minimap import",
		cwd: rebuildRoot,
		context: [
			"The Ch'in Tomb's and Flame Mountain's floor minimaps are native to the later client; the build " +
			"imports them from the pinned VSRO archive (SRO_VSRO_ROOT) and publishes them with the other loose assets."
		]
	} );
	const output = result.stdout.trim();
	if ( output ) console.log( output );
	const catalog = JSON.parse(
		await readFile( path.join( publicRoot, "assets", "data", "later-dungeon-minimap.json" ), "utf8" )
	);
	claimPublicPaths( laterTombMinimapPublicPaths( catalog ) );
	return { tiles: Array.isArray( catalog.tilePaths ) ? catalog.tilePaths.length : 0 };
}

// The later client's renewal Item Mall window, the client's desktop Item
// Mall whenever this import is published (owner 2026-11-20): its layouts,
// caption strings and art. The art lands under Media_extracted/later/ so no v1.150 picture
// of the same name is replaced; the client keeps the classic window when
// the catalogue is absent.
const LATER_RENEWAL_MALL_CATALOG = "/assets/data/renewal-mall.json";

/*
================
laterRenewalMallImportPlan

What the renewal mall step does with one environment: the same contract
as the dungeon maps (SRO_VSRO_ROOT folder, else the one skip line),
because one archive carries both. The importer verifies the archive
against its pin before reading a byte.
================
*/
export function laterRenewalMallImportPlan( env = process.env, archiveThere = false, stamped = stampedVsroRoot() ) {
	return vsroImportPlan(
		{
			label: "Later renewal mall",
			without: "the Item Mall keeps the classic window",
			script: "scripts/vsro/import_vsro_renewal_mall.py"
		},
		env,
		archiveThere,
		stamped
	);
}

/*
================
laterRenewalMallPublicPaths

The public paths one import publishes, read back from its own catalogue
so the publication ledger claims exactly what the client will ask for:
the catalogue and every picture it lists.
================
*/
export function laterRenewalMallPublicPaths( catalog ) {
	const paths = [ LATER_RENEWAL_MALL_CATALOG ];
	for ( const image of catalog?.images ?? [] ) {
		if ( typeof image?.path === "string" && image.path ) paths.push( image.path );
	}
	return paths;
}

/*
================
importLaterRenewalMallStep

The renewal mall's layouts and art land in the loose public tree with
the other later-client imports, in time for the final pack tail, and
the step claims them. Without the archive the build says so in one line.
================
*/
export async function importLaterRenewalMallStep( stamped = stampedVsroRoot() ) {
	const plan = await vsroStepPlan( laterRenewalMallImportPlan, stamped );
	if ( !plan.run ) {
		console.log( plan.line );
		return { skipped: true };
	}
	const result = await runPython( plan.args, {
		task: "[renewal-mall] later-client renewal Item Mall import",
		cwd: rebuildRoot,
		context: [
			"The renewal Item Mall window is native to the later client; the build imports its layouts and art " +
			"from the pinned VSRO archive (SRO_VSRO_ROOT); the client draws it as its desktop Item Mall."
		]
	} );
	const output = result.stdout.trim();
	if ( output ) console.log( output );
	const catalog = JSON.parse(
		await readFile( path.join( publicRoot, "assets", "data", "renewal-mall.json" ), "utf8" )
	);
	claimPublicPaths( laterRenewalMallPublicPaths( catalog ) );
	return { images: Array.isArray( catalog.images ) ? catalog.images.length : 0 };
}
