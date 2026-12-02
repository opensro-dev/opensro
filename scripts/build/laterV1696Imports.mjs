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
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

import { assertPublishedFiles } from "./laterClientImports.mjs";
import { runPython } from "./shared/pythonRun.mjs";
import { claimPublicPaths } from "./shared/publicationLedger.mjs";
import { publicRoot, rebuildRoot } from "./world/paths.mjs";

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
