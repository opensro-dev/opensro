/*
===========================================================================

check_build_writes.mjs - the build writes a file whole, by rename, or says why

A built tree shares bytes by hard link: a published image is the store's
object, a stored region bundle, another published file (fileLink.mjs).
A write in place through one name changes the bytes under every other,
so no writer of the build writes into an existing file. A file reaches a
built tree through atomicPublish.mjs (a temp name renamed over the
target, or a linked publish), stateFile.mjs for state, or fileLink.mjs
for a link; those are the owners.

This gate refuses, in every tracked module under the build and its
library (BUILD_ROOTS) but the owners, each shape of a raw write:
	writeFile and writeFileSync (fs.promises.writeFile too)
	copyFile and copyFileSync
	appendFile and appendFileSync
	createWriteStream
	cpSync
A module may keep a raw write for a reason it states (EXCEPTIONS): a
temp name it renames itself, a new file in a folder the run emptied or
created, scratch for a child process, a report outside the built trees,
a content-named cache entry. The list only shrinks: an entry whose
write is gone fails the gate until it is removed.

Comments are prose and do not count.

===========================================================================
*/
import { ruleHits, staleExceptions, trackedSources } from "./rawWriteScan.mjs";

// The modules that build a tree: the asset build and the library it runs on.
const BUILD_ROOTS = [
	"scripts/build/",
	"scripts/lib/"
];

// The writers every other module goes through.
const OWNERS = new Set( [
	"scripts/build/shared/atomicPublish.mjs",
	"scripts/build/shared/fileLink.mjs",
	"scripts/build/shared/stateFile.mjs"
] );

const RULES = [
	{ why: "writeFile", pattern: /\bwriteFile(?:Sync)?\s*\(/ },
	{ why: "copyFile", pattern: /\bcopyFile(?:Sync)?\s*\(/ },
	{ why: "appendFile", pattern: /\bappendFile(?:Sync)?\s*\(/ },
	{ why: "createWriteStream", pattern: /\bcreateWriteStream\s*\(/ },
	{ why: "cpSync", pattern: /\bcpSync\s*\(/ }
];

const STAGED = "a temp name this module renames over its target itself";
const EXCLUSIVE = "an exclusive create (wx, COPYFILE_EXCL) under a name nothing else holds";
const FRESH = "a new file in a folder this run emptied or created";
const SCRATCH = "input or scratch for a child process or a tool, in a scratch folder";
const REPORT = "a report, trace or marker outside the built trees";

// Files a rule does not apply to, each with its reason.
const EXCEPTIONS = {
	"scripts/lib/chromeTraceCapture.mjs": { writeFile: REPORT },
	"scripts/lib/probeFailureCapture.mjs": { writeFile: REPORT },
	"scripts/lib/rebuildLock.mjs": { writeFile: STAGED },
	// The run's scratch owner: its record, and the one scratch append
	// (appendScratchLine, a sink in a folder runScratchFolder made).
	"scripts/lib/runTemp.mjs": { writeFile: REPORT, appendFile: SCRATCH },
	"scripts/build/artifacts/generatedArtifactArchive.mjs": { writeFile: EXCLUSIVE, copyFile: EXCLUSIVE },
	"scripts/build/catalogue/buildCatalogue.mjs": {
		writeFile: "the catalogue's output folder, removed before the run, and its encoders' job lists"
	},
	"scripts/build/catalogue/cachedFiles.mjs": {
		writeFile: "a cache entry by temp and rename, and a target removed before the copy a refused link falls back to"
	},
	"scripts/build/catalogue/publishedPortraits.mjs": { writeFile: SCRATCH },
	"scripts/build/catalogue/tooltipBundle.mjs": { writeFile: FRESH },
	"scripts/build/char/npcModelRoster.mjs": { writeFile: STAGED },
	"scripts/build/char/portraitStillIndex.mjs": {
		appendFile: "the still index, a state file this module alone writes and never links"
	},
	"scripts/build/laterV1696Imports.mjs": { writeFile: SCRATCH },
	"scripts/build/server/aiNavProjection.mjs": { writeFile: FRESH },
	"scripts/build/server/buildServerGameDataBundle.mjs": {
		writeFile: "the projection's temp root, renamed over the published one whole"
	},
	"scripts/build/server/projectionFiles.mjs": { writeFile: FRESH },
	"scripts/build/server/serverGameDataArchive.mjs": { createWriteStream: STAGED },
	"scripts/build/server/structureZones.mjs": { writeFile: FRESH },
	"scripts/build/shared/nativeCharacterTextures.mjs": { writeFile: SCRATCH },
	// The lens archive files laid in a mkdtemp folder for the mip generator.
	"scripts/build/shared/nativeLensResources.mjs": { writeFile: SCRATCH },
	"scripts/build/shared/textDataIo.mjs": { writeFile: STAGED },
	"scripts/build/shared/publicationLedger.mjs": {
		writeFile: "the ledger's marker (wx) and its record by temp and rename"
	},
	// The BC7 encoder's TGA hand-off to texconv, in scratch (#2060).
	"scripts/build/textures/bc7VariantEncode.mjs": { writeFile: SCRATCH },
	"scripts/build/textures/buildBc7TextureVariants.mjs": {
		writeFile: "--roundtrip's mirror in the folder the operator named"
	},
	"scripts/build/textures/buildHdTextureVariants.mjs": {
		writeFile: "the encoder's TGA inputs in scratch, and cache entries named by their content's digest"
	},
	"scripts/build/textures/buildTextureVariants.mjs": {
		writeFile: "a temp name renamed over its target, and --roundtrip's mirror in the folder the operator named"
	},
	"scripts/build/textures/encoders.mjs": { writeFile: "a pinned encoder download in its own staging folder" },
	"scripts/build/textures/textureVariantEncode.mjs": { writeFile: SCRATCH },
	"scripts/build/world/assets/blockTextures.mjs": {
		writeFile: "the encoder's job list in scratch, and a staged container renamed over its target"
	}
};

/*
================
codeLines

The lines of one module that are code: line comments and the body of
every block comment (the banners) are prose.
================
*/
function codeLines( text ) {
	const lines = [];
	let inBlock = false;
	text.split( "\n" ).forEach( ( line, index ) => {
		const code = codeOfLine( line, inBlock );
		inBlock = code.inBlock;
		if ( code.text.trim() ) lines.push( { line: index + 1, text: code.text } );
	} );
	return lines;
}

/*
================
codeOfLine

One line's code outside comments, and whether a block comment is still
open after it. A comment marker inside a string is rare enough in these
modules that a string is not tracked.
================
*/
function codeOfLine( line, inBlock ) {
	let rest = line, text = "", open = inBlock;
	while ( rest.length ) {
		if ( open ) {
			const end = rest.indexOf( "*/" );
			if ( end < 0 ) return { text, inBlock: true };
			rest = rest.slice( end + 2 );
			open = false;
			continue;
		}
		const start = rest.search( /\/\*|\/\// );
		if ( start < 0 ) return { text: text + rest, inBlock: false };
		text += rest.slice( 0, start );
		if ( rest.startsWith( "//", start ) ) return { text, inBlock: false };
		rest = rest.slice( start + 2 );
		open = true;
	}
	return { text, inBlock: open };
}

/*
================
findBuildWrites

The lines of one module that write a file around the owners, with the
rule each breaks. file (repository-relative) selects the rules
EXCEPTIONS lifts for it.
================
*/
export function findBuildWrites( text, file = "" ) {
	return ruleHits( codeLines( text ), RULES, Object.keys( EXCEPTIONS[file] || {} ) );
}

/*
================
isBuildModule
================
*/
export function isBuildModule( file ) {
	return file.endsWith( ".mjs" ) && !OWNERS.has( file ) && BUILD_ROOTS.some( root => file.startsWith( root ) );
}

/*
================
main
================
*/
export function main() {
	const files = trackedSources( BUILD_ROOTS, isBuildModule );
	const violations = [];
	for ( const [file, text] of files ) {
		for ( const hit of findBuildWrites( text, file ) ) {
			violations.push( `${file}:${hit.line}: ${hit.why}: ${hit.text}` );
		}
	}
	const stale = staleExceptions( files, EXCEPTIONS, RULES, codeLines );
	if ( violations.length ) {
		console.error( "build-writes: these write a file around the build's writers." );
		console.error(
			"Publish through atomicPublish.mjs (publishBytesAtomically, replaceFileSync, publishLinked) or " +
				"stateFile.mjs: a write in place goes through every hard link to the file."
		);
		for ( const violation of violations ) console.error( "  " + violation );
	}
	if ( stale.length ) {
		console.error( "build-writes: these EXCEPTIONS entries excuse a write that is gone; remove them." );
		for ( const entry of stale ) console.error( "  " + entry );
	}
	if ( violations.length || stale.length ) process.exit( 1 );
	console.log(
		`build-writes: ${files.size} build modules write through their owners (${
			Object.keys( EXCEPTIONS ).length
		} stated exceptions)`
	);
}
