/*
===========================================================================

laterV1696Imports.mjs - the v1.696 client's imported assets

The renewal M map guide, the under-minimap macro icon, the Collection
Book and the violet centre banner exist only in the v1.696 client, so
the build imports them from the operator's pinned v1.696 archive
(SRO_V1696_ROOT) and never commits the art. The Python importers verify
the archive against its pin, publish into the loose public tree, and
these steps claim what they published for the publication ledger. The
VSRO steps, which read the other later archive, are laterClientImports.mjs's.

===========================================================================
*/
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { assertPublishedFiles } from "./laterClientImports.mjs";
import { runPython } from "./shared/pythonRun.mjs";
import { claimPublicPaths } from "./shared/publicationLedger.mjs";
import { publicRoot, rebuildRoot } from "./world/paths.mjs";
import { parseCifDefines, applyCifPreprocessor } from "./shared/cifPreprocessor.mjs";
import { describeSpriteFile, expandAuthoredDdjPaths, parseCifLayout } from "./shared/cifResources.mjs";
import { attachCifSpriteResources } from "./shared/cifSpriteResources.mjs";
import { normalizeAssetPath, readText, writeJson } from "./shared/resourceIo.mjs";

// The v1.696 interface import's output paths and staging names (#5118).
const INTERFACE_INDEX = "/assets/data/res-ui-v1696/index.json";
// The resinfo layouts' publication index.
const RESINFO_INDEX = "/assets/cif/layouts-v1696/index.json";
// English text shared by the interface layouts.
const INTERFACE_TEXT = "/assets/data/v1696-text/textuisystem.json";
// Separate image root for textures changed at v1.150 paths.
const V1696_IMAGE_ROOT = "/assets/images/v1696/";
// Public root for preprocessed resinfo layouts.
const V1696_LAYOUT_ROOT = "/assets/cif/layouts-v1696/";
// Stable archive source name recorded in each layout.
const V1696_SOURCE_ROOT = "v1696/Media.pk2/resinfo/";
// Temporary staging directory prefix.
const V1696_STAGE_PREFIX = "sro-v1696-resinfo-";
// Staged authored layout directory.
const V1696_RESINFO_DIR = "resinfo";
// Pinned archive's staged preprocessor definitions.
const V1696_DEFINES_FILE = "define.txt";
// Node-to-Python reference list.
const V1696_REFS_FILE = "refs.json";
// Python-to-Node publication result.
const V1696_RESULT_FILE = "result.json";
// Python program that stages and publishes resinfo assets.
const V1696_RESINFO_IMPORTER = "scripts/vsro/import_v1696_resinfo.py";
// Python program that publishes executable-loaded layouts.
const V1696_LAYOUT_IMPORTER = "scripts/vsro/import_v1696_res_layouts.py";
// Pinned archive required by both importers.
const V1696_MEDIA_ARCHIVE = "Media.pk2";
// Staged authored layout suffix.
const V1696_TEXT_SUFFIX = ".txt";
// Published layout suffix.
const V1696_JSON_SUFFIX = ".json";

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

/*
================
v1696ImagePublicPath

Map an authored DDJ path or frame prefix to the separate v1.696 art tree.
================
*/
export function v1696ImagePublicPath( ddjPath ) {
	return V1696_IMAGE_ROOT + normalizeAssetPath( ddjPath ).replace( /\.ddj$/i, ".png" );
}

/*
================
laterV1696ResLayoutsImportPlan

Run the pinned-archive importer when the root and Media.pk2 are present;
otherwise return the single line explaining why the interface assets skip.
================
*/
export function laterV1696ResLayoutsImportPlan( env = process.env, archiveThere = false ) {
	const root = (env.SRO_V1696_ROOT ?? "").trim();
	if ( !root ) {
		return {
			run: false,
			line:
				"Later v1.696 interface layouts: skipped (SRO_V1696_ROOT is not set; the v1.696 interface option has no layouts or art)"
		};
	}
	if ( !archiveThere ) {
		return {
			run: false,
			line: `Later v1.696 interface layouts: skipped (no Media.pk2 under SRO_V1696_ROOT ${root})`
		};
	}
	return { run: true, root, args: [ V1696_LAYOUT_IMPORTER, "--v1696-root", root ] };
}

/*
================
laterV1696ResLayoutPublicPaths

Validate the import index and return the index followed by its publications.
================
*/
export function laterV1696ResLayoutPublicPaths( index ) {
	if ( !Array.isArray( index?.layouts ) || !Array.isArray( index?.published ) ) {
		throw Error( "The v1.696 interface layout import wrote no usable index" );
	}
	return [ INTERFACE_INDEX, ...index.published ];
}

/*
================
importLaterV1696ResLayoutsStep

Run the layout importer, verify its indexed files and claim them for packing.
================
*/
export async function importLaterV1696ResLayoutsStep() {
	const root = (process.env.SRO_V1696_ROOT ?? "").trim();
	const there = root !== "" &&
		await stat( path.join( root, V1696_MEDIA_ARCHIVE ) ).then( entry => entry.isFile(), () => false );
	const plan = laterV1696ResLayoutsImportPlan( process.env, there );
	if ( !plan.run ) {
		console.log( plan.line );
		return { skipped: true };
	}
	const result = await runPython( plan.args, { task: "[v1696-interface] layouts", cwd: rebuildRoot } );
	if ( result.stdout.trim() ) console.log( result.stdout.trim() );
	const index = JSON.parse( await readFile( path.join( publicRoot, INTERFACE_INDEX ), "utf8" ) );
	const paths = laterV1696ResLayoutPublicPaths( index );
	await assertPublishedFiles( publicRoot, paths, "v1.696 interface layout" );
	claimPublicPaths( paths );
	return { layouts: index.layouts.length, files: paths.length };
}

/*
================
laterV1696ResinfoImportPlan

Select the staging command or the appropriate single-line skip message.
================
*/
export function laterV1696ResinfoImportPlan( env = process.env, archiveThere = false, stageDir ) {
	const root = (env.SRO_V1696_ROOT ?? "").trim();
	if ( !root ) {
		return {
			run: false,
			line:
				"Later v1.696 interface resinfo: skipped (SRO_V1696_ROOT is not set; the v1.696 interface option has no resinfo layouts or text)"
		};
	}
	if ( !archiveThere ) {
		return {
			run: false,
			line: `Later v1.696 interface resinfo: skipped (no Media.pk2 under SRO_V1696_ROOT ${root})`
		};
	}
	return {
		run: true,
		root,
		args: [ V1696_RESINFO_IMPORTER, "stage", "--v1696-root", root, "--out", stageDir ]
	};
}

/*
================
importLaterV1696ResinfoStep

Stage archive data with Python, then preprocess and parse it using the
v1.150 CIF parser and v1.696 defines. Python publishes the resulting art and
text references; Node describes sprites against the v1.696 image root,
writes layouts and the index, and claims paths the layout step did not.
Two Python passes keep archive access in Python and the CIF parser and
ifdef preprocessor in Node as the single authority for both clients.
================
*/
export async function importLaterV1696ResinfoStep() {
	const root = (process.env.SRO_V1696_ROOT ?? "").trim();
	const there = root !== "" &&
		await stat( path.join( root, V1696_MEDIA_ARCHIVE ) ).then( entry => entry.isFile(), () => false );
	const plan = laterV1696ResinfoImportPlan( process.env, there );
	if ( !plan.run ) {
		console.log( plan.line );
		return { skipped: true };
	}
	const stage = await mkdtemp( path.join( os.tmpdir(), V1696_STAGE_PREFIX ) );
	try {
		const stagePlan = laterV1696ResinfoImportPlan( process.env, there, stage );
		await runPython( stagePlan.args, { task: "[v1696-interface] stage resinfo", cwd: rebuildRoot } );
		const staged = await readV1696StagedLayouts( stage );
		const output = await publishV1696ResinfoRefs( { stage, root, staged } );
		const paths = await writeV1696ResinfoLayouts( staged, output );
		await claimV1696ResinfoArt( paths, output );
		const text = JSON.parse( await readFile( path.join( publicRoot, INTERFACE_TEXT ), "utf8" ) );
		return { layouts: staged.names.length, files: paths.length, textKeys: Object.keys( text ).length };
	} finally {
		await rm( stage, { recursive: true, force: true } );
	}
}

/*
================
collectV1696SectionRefs

Collect one section's authored paths and text while preserving node order.
================
*/
function collectV1696SectionRefs( section, refs ) {
	for ( const node of section.nodes ) {
		for ( const ddj of node.ddj ? expandAuthoredDdjPaths( node ) : [] ) refs.paths.add( ddj );
		if ( node.text ) refs.textKeys.add( node.text );
	}
}

/*
================
readV1696StagedLayouts

Preprocess each staged file with the pinned archive's defines.
================
*/
async function readV1696StagedLayouts( stage ) {
	const defines = parseCifDefines( await readText( path.join( stage, V1696_DEFINES_FILE ) ) );
	const names = (await readdir( path.join( stage, V1696_RESINFO_DIR ) )).filter( name =>
		name.endsWith( V1696_TEXT_SUFFIX )
	).sort();
	const layouts = [], art = new Set(), textKeys = new Set();
	for ( const name of names ) {
		const file = path.join( stage, V1696_RESINFO_DIR, name );
		const layout = parseCifLayout( applyCifPreprocessor( await readText( file ), defines ), file );
		layout.sourcePath = V1696_SOURCE_ROOT + name;
		const paths = new Set();
		layout.sections.forEach( section => collectV1696SectionRefs( section, { paths, textKeys } ) );
		paths.forEach( ddj => art.add( ddj ) );
		layouts.push( { layout, paths } );
	}
	return { names, layouts, art, textKeys };
}

/*
================
publishV1696ResinfoRefs

Send the collected references to Python and read its art publication result.
================
*/
async function publishV1696ResinfoRefs( { stage, root, staged } ) {
	const refs = path.join( stage, V1696_REFS_FILE ), resultFile = path.join( stage, V1696_RESULT_FILE );
	await writeFile( refs, JSON.stringify( { art: [ ...staged.art ], textKeys: [ ...staged.textKeys ] } ) );
	const result = await runPython( [
		V1696_RESINFO_IMPORTER,
		"publish",
		"--v1696-root",
		root,
		"--refs",
		refs,
		"--result",
		resultFile,
		"--cache",
		path.join( publicRoot, RESINFO_INDEX )
	], { task: "[v1696-interface] publish resinfo", cwd: rebuildRoot } );
	if ( result.stdout.trim() ) console.log( result.stdout.trim() );
	return JSON.parse( await readFile( resultFile, "utf8" ) );
}

/*
================
repointV1696Section

Keep missing sprites and frame prefixes in the version-specific image tree.
================
*/
function repointV1696Section( section, resources ) {
	for ( const node of section.nodes ) {
		if ( !node.ddj || resources[normalizeAssetPath( node.ddj.sourcePath )] ) continue;
		const sourcePath = node.ddj.sourcePath;
		node.ddj = { sourcePath, publicPath: v1696ImagePublicPath( sourcePath ) };
	}
}

/*
================
attachV1696Sprites

Describe published images and repoint missing authored resources.
================
*/
async function attachV1696Sprites( { layout, paths }, available ) {
	await attachCifSpriteResources( layout, paths, ddj => {
		const publicPath = v1696ImagePublicPath( ddj );
		if ( !available.has( publicPath ) ) return null;
		return describeSpriteFile( ddj, publicPath, path.join( publicRoot, publicPath ) );
	} );
	for ( const section of layout.sections ) repointV1696Section( section, layout.resourcesByDdjPath );
}

/*
================
writeV1696ResinfoLayouts

Write parsed layouts and their publication index without rewriting equal JSON.
================
*/
async function writeV1696ResinfoLayouts( staged, output ) {
	const available = new Set( output.published ), published = [];
	for ( let i = 0; i < staged.layouts.length; i++ ) {
		const entry = staged.layouts[i];
		await attachV1696Sprites( entry, available );
		const publicPath = V1696_LAYOUT_ROOT + staged.names[i].replace( /\.txt$/, V1696_JSON_SUFFIX );
		await writeJson( path.join( publicRoot, publicPath ), entry.layout );
		published.push( publicPath );
	}
	const index = {
		layouts: staged.names.map( name => name.slice( 0, -V1696_TEXT_SUFFIX.length ) ),
		published: [ ...published, INTERFACE_TEXT, ...output.published ],
		missing: output.missing,
		sources: output.sources
	};
	await writeJson( path.join( publicRoot, RESINFO_INDEX ), index );
	return [ RESINFO_INDEX, ...index.published ];
}

/*
================
claimV1696ResinfoArt

Verify outputs and claim only text and art not already claimed by layouts.
================
*/
async function claimV1696ResinfoArt( paths, output ) {
	await assertPublishedFiles( publicRoot, paths, "v1.696 interface resinfo" );
	let existing;
	try {
		existing = JSON.parse( await readFile( path.join( publicRoot, INTERFACE_INDEX ), "utf8" ) );
	} catch ( error ) {
		if ( error.code !== "ENOENT" ) throw error;
		existing = { published: [] };
	}
	const claimed = new Set( existing.published );
	claimPublicPaths( [ INTERFACE_TEXT, ...output.published ].filter( item => !claimed.has( item ) ) );
}
