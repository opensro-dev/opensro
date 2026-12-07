/*
===========================================================================

monsterPortraitStills.mjs - what a monster still is, as bytes and as a key

Port-only, not native. buildMonsterPortraitAssets.mjs owns drawing and
publishing the hunting-guide stills; this module owns their identity:
the description hash a still groups by, the cache key that decides a
redraw, the content name a still publishes under, and the description
record that lets a cached build stay browser-free. A still's key names
the draw path's code (exportsCodeHash over the viewer's draw entry), the
description's hash, the digests of the files the description reads and
the portrait builder - so an unrelated client edit, model or effect
redraws nothing (#5204 item 3 PR B; run 9 redrew every still under the
retired whole-tree key and logged no reason).

===========================================================================
*/
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { generatedRoot, publicRoot } from "../world/paths.mjs";
import { containedPublicFile } from "../shared/assetPaths.mjs";
import { writeJsonIfChanged } from "../shared/jsonOut.mjs";
import { compareText } from "../shared/textOrder.mjs";
import { sha256Hex } from "../shared/hash.mjs";
import { build } from "esbuild";
import {
	EFFECT_PROGRAM_INDEX,
	effectMeshFile,
	effectProgramFile
} from "../../../apps/client-next/src/engine/foundation/assets/effect-programs.ts";

// The public folder every still publishes into (buildMonsterPortraitAssets.mjs
// serves the manifest from the same prefix).
export const MONSTER_PORTRAIT_PREFIX = "/assets/npc/hunting-portraits/";
// The portrait cache folder, outside the public tree: the still index, the
// fingerprint record and the description record all live here, and only
// content-named publications leave it (buildMonsterPortraitAssets.mjs).
export const PORTRAIT_CACHE_ROOT = path.join( generatedRoot, "hunting-portrait-cache" );
// Each reference's description, recorded at draw time so a cached build
// needs no browser; it sits beside the still index in PORTRAIT_CACHE_ROOT.
export const DESCRIPTION_RECORD = path.join( PORTRAIT_CACHE_ROOT, "description-record.json" );
// The record's format tag: a file that is not ours is no record at all.
const DESCRIPTION_RECORD_FORMAT = "sro-portrait-descriptions";
// The still key's parts, in the order portraitStillKey hashes them.
const KEY_PARTS = [ "code", "viewerData", "builder" ];
// A published path's prefix: a program string that starts with it names a
// published file outright (the public tree's root, paths.mjs).
const PUBLISHED_PREFIX = "/assets/";
// The viewer's data manifests: what a description is resolved from.
// Source: the bundles servePublishedViewer serves the portrait page.
const VIEWER_MANIFESTS = [
	"/assets/char/roster.json",
	"/assets/npc/manifest.json",
	"/assets/data/missionPresentation.json",
	"/assets/audio/effectsound.json",
	"/assets/anim/manifest.json",
	"/assets/itemdrop/manifest.json",
	"/assets/data/skillAudioData.json",
	"/assets/data/characterActionData.json"
];
// The client tree the draw entry and the viewer's data live under; sibling
// modules resolve the same tree from this folder for their own entries.
const CLIENT = path.resolve( import.meta.dirname, "../../../apps/client-next" );
// The viewer's draw entry, under CLIENT: a still's pixels are a function of
// what it imports.
const VIEWER_ENTRY = "src/engine/runtime/viewer-runtime.ts";
// The client's compiler settings, under CLIENT: its path aliases ("@/").
const CLIENT_TSCONFIG = "tsconfig.json";

/*
================
canonicalDescription

A description as one value: object keys sorted at every depth, so two
draws of the same picture hash alike however the viewer assembled the
object. Arrays keep their order (a worn part order is presentation).
================
*/
function canonicalDescription( value ) {
	if ( Array.isArray( value ) ) return value.map( canonicalDescription );
	if ( value && typeof value === "object" ) {
		return Object.fromEntries(
			Object.entries( value )
				.filter( ( [, entry] ) => entry !== undefined )
				.sort( ( a, b ) => compareText( a[0], b[0] ) )
				.map( ( [key, entry] ) => [ key, canonicalDescription( entry ) ] )
		);
	}
	return value;
}

/*
================
descriptionHash

The hash a description groups and keys by: the canonical description's
SHA-256. Identity never enters it (the viewer resolves none in), so
references that draw alike share the hash and one still.
================
*/
export function descriptionHash( description ) {
	return sha256Hex( Buffer.from( JSON.stringify( canonicalDescription( description ) ) ) );
}

/*
================
portraitStillKey

What decides a still is drawn again: the draw path's code, the
description, the bytes of the files the still reads, and the portrait
builder. The key names only the cache entry, never a publication (#3104).
================
*/
export function portraitStillKey( parts, hash, readsDigest ) {
	const key = createHash( "sha256" );
	for ( const name of KEY_PARTS ) key.update( name ).update( "\0" ).update( parts[name] ).update( "\0" );
	key.update( "description" ).update( "\0" ).update( hash ).update( "\0" );
	key.update( "reads" ).update( "\0" ).update( readsDigest );
	return key.digest( "hex" );
}

/*
================
monsterPortraitPublishedPath

The public name of a still: the SHA-256 of its PNG bytes. Same bytes,
same name, whatever else the build changed; a redrawn still that comes
out byte-identical keeps the name its players already hold (#3104).
================
*/
export function monsterPortraitPublishedPath( bytes ) {
	return MONSTER_PORTRAIT_PREFIX + sha256Hex( bytes ) + ".png";
}

/*
================
readPortraitAsset

Resolve published dependencies through the shared containment boundary.
================
*/
async function readPortraitAsset( publicPath ) {
	return readFile( containedPublicFile( publicRoot, publicPath ) );
}

/*
================
portraitKeyParts

The still key's parts, each a sha256: the draw path's code, the viewer's
data manifests, and the portrait builder. Per-still inputs (the description
and the files it reads) join them in portraitStillKey, so the parts alone
no longer redraw the catalogue - they only say, for the family's note,
which input class moved (#5204: run 9 redrew every still and logged no
reason). The builder part is the drawing module's own bytes, handed in
by its caller: this module's bytes decide nothing a still is drawn from.
================
*/
export async function portraitKeyParts( builderFile, readAsset = readPortraitAsset, { client = CLIENT } = {} ) {
	return {
		code: await drawCodeHash( client ),
		viewerData: await assetsHash( VIEWER_MANIFESTS, readAsset ),
		builder: sha256Hex( await readFile( builderFile ) )
	};
}

/*
================
drawCodeHash

The code a still's bytes can depend on: every source file the viewer's
draw entry imports, by path and bytes, as esbuild resolves the client's
TypeScript (extensionless imports, the "@/" alias). Package imports stay
out: the lockfile pins them. The whole client tree keyed the stills before
#5204 item 3 PR B, so r204m's six UI files redrew all 1,102 stills. That
PR's exportsCodeHash reached only .mjs and .js and refused the .ts entry,
so every build with a portrait to draw stopped (#5835).
================
*/
async function drawCodeHash( client ) {
	const tsconfig = path.join( client, CLIENT_TSCONFIG );
	const result = await build( {
		entryPoints: [ path.join( client, VIEWER_ENTRY ) ],
		absWorkingDir: client,
		tsconfig: existsSync( tsconfig ) ? tsconfig : undefined,
		bundle: true,
		write: false,
		metafile: true,
		packages: "external",
		platform: "browser",
		format: "esm",
		logLevel: "silent"
	} );
	const hash = createHash( "sha256" );
	for ( const input of Object.keys( result.metafile.inputs ).sort( compareText ) ) {
		hash.update( input ).update( "\0" ).update( await readFile( path.join( client, input ) ) ).update( "\0" );
	}
	return hash.digest( "hex" );
}

/*
================
movedParts

The parts that differ from the last build's, or null when none was
recorded.
================
*/
export function movedParts( previous, parts ) {
	if ( !previous ) return null;
	return KEY_PARTS.filter( name => previous[name] !== parts[name] );
}

/*
================
assetsHash

Published assets by path and bytes, in the order given.
================
*/
async function assetsHash( paths, readAsset ) {
	const hash = createHash( "sha256" );
	for ( const file of paths ) hash.update( file ).update( await readAsset( file ) );
	return hash.digest( "hex" );
}

/*
================
programReadFiles

The published files one effect program's bytes name: the textures and
meshes the effect index keys, and any published path named outright.
A program that does not parse names none - its own bytes still key it.
================
*/
function programReadFiles( programBytes, index ) {
	const files = new Set();
	let program;
	try {
		program = JSON.parse( programBytes.toString( "utf8" ) );
	} catch {
		return files;
	}
	collectProgramReads( program, index, files );
	return files;
}

/*
================
collectProgramReads

Every published file one parsed program value names, at any depth:
a texture the index keys, a mesh the index lists, or a published path
named outright. Anything else in the program is not a read.
================
*/
function collectProgramReads( value, index, files ) {
	if ( typeof value === "string" ) return noteProgramRead( value, index, files );
	if ( Array.isArray( value ) ) return value.forEach( entry => collectProgramReads( entry, index, files ) );
	if ( value && typeof value === "object" ) {
		return Object.values( value ).forEach( entry => collectProgramReads( entry, index, files ) );
	}
}

/*
================
noteProgramRead

One program string as a read, when it names a published file.
================
*/
function noteProgramRead( value, index, files ) {
	if ( index.textures?.[value] ) files.add( index.textures[value] );
	else if ( (index.meshes ?? []).includes( value ) ) files.add( effectMeshFile( value ) );
	else if ( value.startsWith( PUBLISHED_PREFIX ) ) files.add( value );
}

/*
================
stillReadsDigest

The digest of the bytes a still is drawn from: its models, its effect
programs, and the textures and meshes those programs name - the reads
its description declares (viewer-queries.ts), nothing else's. An
unrelated model or effect moving leaves the digest standing.
================
*/
export async function stillReadsDigest( reads, readAsset = readPortraitAsset ) {
	const files = new Set( reads.models ?? [] );
	const effects = [ ...(reads.effects ?? []) ].sort();
	if ( effects.length > 0 ) await addEffectReads( files, effects, readAsset );
	return assetsHash( [ ...files ].sort(), readAsset );
}

/*
================
addEffectReads

Each effect's program file and every file its bytes name, added to the
read set. The effect index is read once for the whole set.
================
*/
async function addEffectReads( files, effects, readAsset ) {
	const index = JSON.parse( (await readAsset( EFFECT_PROGRAM_INDEX )).toString( "utf8" ) );
	for ( const effect of effects ) {
		const program = effectProgramFile( effect );
		files.add( program );
		for ( const named of programReadFiles( await readAsset( program ), index ) ) files.add( named );
	}
}

/*
================
readDescriptionRecord

The recorded descriptions, or null when none is recorded or it is not
ours. A record is trusted only under the code and viewer data it was
recorded at (descriptionRecordTrusted); its rows are never trusted
piecemeal.
================
*/
export async function readDescriptionRecord( file = DESCRIPTION_RECORD ) {
	let record;
	try {
		record = JSON.parse( await readFile( file, "utf8" ) );
	} catch {
		return null;
	}
	if ( record?.format !== DESCRIPTION_RECORD_FORMAT || !record.rows || typeof record.rows !== "object" ) {
		return null;
	}
	return record;
}

/*
================
descriptionRecordTrusted

Whether a record was written under this build's draw code and viewer
data: both halves of what a description is resolved from.
================
*/
export function descriptionRecordTrusted( record, parts ) {
	return !!record && record.code === parts.code && record.viewerData === parts.viewerData;
}

/*
================
writeDescriptionRecord

Records this build's descriptions under its code and viewer data. A
build that falls back to published stills never writes one: nothing
was described at draw time by this renderer.
================
*/
export async function writeDescriptionRecord( parts, rows, file = DESCRIPTION_RECORD ) {
	await writeJsonIfChanged( file, {
		format: DESCRIPTION_RECORD_FORMAT,
		code: parts.code,
		viewerData: parts.viewerData,
		rows
	} );
}
