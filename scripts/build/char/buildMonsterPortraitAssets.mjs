/*
===========================================================================

buildMonsterPortraitAssets.mjs - the published monster stills' single owner

Port-only, not native. The hunting guide and website catalogue share this
asset family's content-addressed manifest: all monster references, including
uniques and aliases, as 384px transparent PNGs. The production viewer owns
framing, lighting, material selection and readiness; this family owns the
cache and publication ledger. Licensed images never enter source control.

A published still is named by its own PNG bytes, so an unchanged portrait
keeps its name (and its pack) across builds whose other inputs moved
(#3104). The cache outside the public tree holds which published still
each key drew (portraitStillIndex.mjs), never a second copy of its bytes.

One still serves every reference whose drawn picture is the same
(#5204 item 3 PR B): the viewer describes what decides a still's pixels
(viewer-queries.ts StillDescription), this family draws one
representative per description, and on a build that draws at all, up to
VERIFY_DRAW_COUNT non-representatives are drawn too and must come out
byte-identical, or the build stops naming both references. A still's
cache key names the draw path's code (exportsCodeHash over the viewer's
draw entry, not the whole client tree), the description's hash, the
digests of the files the still reads and this builder - so an unrelated
client edit, model or effect redraws nothing. A cached build stays
browser-free: each reference's description is recorded at draw time
(the description record), keyed by the code and the viewer's data; a
build whose record is stale must draw, and so redescribe.
The catalogue's switch to this manifest and retirement of its old publishing
stage are a maintainer follow-up after this family lands.

A machine without a usable GPU cannot draw stills at all (#4015). The
viewer therefore starts lazily, on the first still the cache cannot
serve, and when it cannot draw - the browser will not launch, or the
first draw fails before any still exists - the family falls back to the
stills the previous published manifest carries and says so in its note,
instead of stopping the full build. A draw that fails after a still was
drawn still names its row and stops the family: the viewer works, and
the model is broken. Fallback bytes never enter the fingerprint cache;
they were drawn by an older renderer.

===========================================================================
*/
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { launchProbeBrowser } from "../../lib/probeBrowser.mjs";
import { generatedRoot, publicRoot } from "../world/paths.mjs";
import { npcManifestModels } from "../shared/npcManifest.mjs";
import { containedPublicFile } from "../shared/assetPaths.mjs";
import { writeIntoPublicTree } from "../shared/publicWrite.mjs";
import { claimPublicFile } from "../shared/publicationLedger.mjs";
import { writeJsonIfChanged } from "../shared/jsonOut.mjs";
import { clientBuildDefinitions } from "../../../apps/client-next/tools/build-metadata.mjs";
import { publishedAssets } from "../../../apps/client-next/tools/published-assets.mjs";
import { compareText } from "../shared/textOrder.mjs";
import { sha256Hex } from "../shared/hash.mjs";
import { finishIndex, INDEX_NAME, keepOnly, lookupStill, noteStill, openStillIndex } from "./portraitStillIndex.mjs";
import { exportsCodeHash } from "../shared/codeStamp.mjs";
import {
	EFFECT_PROGRAM_INDEX,
	effectMeshFile,
	effectProgramFile
} from "../../../apps/client-next/src/engine/foundation/assets/effect-programs.ts";

const PREFIX = "/assets/npc/hunting-portraits/";
// Drawn stills wait here between builds, outside the public tree: only the
// content-named publication below is ever claimed or packed.
const CACHE_ROOT = path.join( generatedRoot, "hunting-portrait-cache" );
const CLIENT = path.resolve( import.meta.dirname, "../../../apps/client-next" );
// Each reference's description, recorded at draw time so a cached build
// needs no browser (the file beside the still index in CACHE_ROOT).
const DESCRIPTION_RECORD = path.join( CACHE_ROOT, "description-record.json" );
const DESCRIPTION_RECORD_FORMAT = "sro-portrait-descriptions";
// A cached still whose key the current parts and rows no longer produce
// is dropped once it has been idle this long: the age keeps a concurrent
// build of an older branch (another key) from losing stills it is still
// drawing (#5029, the block-texture rule of #5033).
export const MONSTER_PORTRAIT_SIZE = 384;
// A cached or published still at or under this many bytes is a torn write,
// not a PNG: the family and its cache check treat it as absent.
const MIN_STILL_BYTES = 100;
const STILL_TIMEOUT_MS = 45000;
// Viewer pages drawing at once (collectPortraitRows): four drew 3.2x one
// page's rate with identical bytes, and eight no faster (#4337).
const PORTRAIT_DRAW_LANES = 4;
// Draws a row gets once the viewer has drawn a still (drawLane): the guild
// flags failed a bare "render" now and then, and passed on the rerun of the
// same inputs (#5658). A model that cannot draw fails every attempt.
const LANE_DRAW_ATTEMPTS = 2;
const PNG_DATA_URL = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/;
// Non-representatives drawn to verify a description group on a build
// that draws at all (#5204 item 3 PR B, the 2026-12-03 ruling's K).
const VERIFY_DRAW_COUNT = 8;
// The still key's parts, in the order portraitStillKey hashes them.
const KEY_PARTS = [ "code", "viewerData", "builder" ];
// The last build's parts, so a redraw can name the part that moved.
const FINGERPRINT_RECORD = path.join( CACHE_ROOT, "fingerprint-parts.json" );
// Everything the cache folder may hold: the still index and the two records.
const CACHE_FILES = new Set( [
	INDEX_NAME,
	path.basename( DESCRIPTION_RECORD ),
	path.basename( FINGERPRINT_RECORD )
] );
// The viewport of one still's page.
const STILL_VIEWPORT = { width: MONSTER_PORTRAIT_SIZE, height: MONSTER_PORTRAIT_SIZE };
const VIEWER_MANIFESTS = [
	"assets/char/roster.json",
	"assets/npc/manifest.json",
	"assets/data/missionPresentation.json",
	"assets/audio/effectsound.json",
	"assets/anim/manifest.json",
	"assets/itemdrop/manifest.json",
	"assets/data/skillAudioData.json",
	"assets/data/characterActionData.json"
];

/*
================
monsterPortraitReferences

Select every authored monster, not only the guide's ordinary outdoor set.
The ordinary BMT slot matches the viewer's normal-grade material selection.
================
*/
export function monsterPortraitReferences( manifest ) {
	return Object.values( npcManifestModels( manifest ) ).filter( row =>
		row.kind === "monster" && Number.isInteger( row.refObjId ) && row.refObjId > 0
	).sort( ( a, b ) => a.refObjId - b.refObjId ).map( row => {
		const slot = [ 1, 3, 4 ].includes( row.materialKind ) ? row.materialKind : 0;
		return {
			refObjId: row.refObjId,
			// Named only when the manifest names the row: an undefined
			// key would change the reference's shape for every consumer.
			...(row.codename ? { codename: row.codename } : {}),
			glb: row.materialVariants?.[String( slot )] ?? row.glb
		};
	} );
}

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
description, the bytes of the files the still reads, and this builder.
The key names only the cache entry, never a publication (#3104).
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
	return PREFIX + sha256Hex( bytes ) + ".png";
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
data manifests, and this builder. Per-still inputs (the description and
the files it reads) join them in portraitStillKey, so the parts alone no
longer redraw the catalogue - they only say, for the family's note,
which input class moved (#5204: run 9 redrew every still and logged no
reason).
================
*/
export async function portraitKeyParts( readAsset = readPortraitAsset, { client = CLIENT } = {} ) {
	return {
		code: await drawCodeHash( client ),
		viewerData: await assetsHash( VIEWER_MANIFESTS.map( file => "/" + file ), readAsset ),
		builder: sha256Hex( await readFile( import.meta.filename ) )
	};
}

/*
================
drawCodeHash

The code a still's bytes can depend on: exportsCodeHash over the
viewer's draw entry (startViewerRuntime), whose reach is the viewer
composition - the presentation, the renderer and their foundations.
The whole client tree keyed the stills before #5204 item 3 PR B, so
r204m's six UI files redrew all 1,102 stills (89 s of a no-asset
freeze); the closure a draw recorded is retired with it.
================
*/
async function drawCodeHash( client ) {
	const entry = path.join( client, "src/engine/runtime/viewer-runtime.ts" );
	return exportsCodeHash( [ { file: entry, names: [ "startViewerRuntime" ] } ] );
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
	const walk = value => {
		if ( typeof value === "string" ) {
			if ( index.textures?.[value] ) files.add( index.textures[value] );
			else if ( (index.meshes ?? []).includes( value ) ) files.add( effectMeshFile( value ) );
			else if ( value.startsWith( "/assets/" ) ) files.add( value );
		} else if ( Array.isArray( value ) ) value.forEach( walk );
		else if ( value && typeof value === "object" ) Object.values( value ).forEach( walk );
	};
	walk( program );
	return files;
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
	if ( effects.length > 0 ) {
		const index = JSON.parse( (await readAsset( EFFECT_PROGRAM_INDEX )).toString( "utf8" ) );
		for ( const effect of effects ) {
			const program = effectProgramFile( effect );
			files.add( program );
			for ( const named of programReadFiles( await readAsset( program ), index ) ) files.add( named );
		}
	}
	return assetsHash( [ ...files ].sort(), readAsset );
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

/*
================
publishStill

A still's bytes in the public tree under their content name, written
only when the tree lacks them and claimed either way. Returns the
public path.
================
*/
async function publishStill( bytes ) {
	const output = monsterPortraitPublishedPath( bytes );
	const target = path.join( publicRoot, output.slice( 1 ) );
	if ( await stillStands( target ) ) claimPublicFile( target );
	else await writeIntoPublicTree( target, bytes );
	return output;
}

/*
================
stillStands

A still file present and larger than a torn write.
================
*/
async function stillStands( file ) {
	return stat( file ).then( value => value.size > MIN_STILL_BYTES ).catch( () => false );
}

/*
================
indexedStill

The bytes of the published still the index names for a key, or null
when it names none or the tree no longer holds it.
================
*/
async function indexedStill( index, key ) {
	const still = lookupStill( index, key );
	if ( !still ) return null;
	const file = containedPublicFile( publicRoot, still );
	return await stillStands( file ) ? readFile( file ) : null;
}

/*
================
monsterPortraitFailure

The error a failed still leaves behind: its row, the model it was
drawing and the viewer's own reason. A batch death that only says
"asset-load" cannot be reproduced, because it does not say which of
the 1919 monsters stopped the build.
================
*/
function monsterPortraitFailure( refObjId, row, error ) {
	const message = error instanceof Error ? error.message : String( error );
	const who = row?.codename ? `${refObjId} (${row.codename})` : String( refObjId );
	const what = row?.glb ? ` on ${row.glb}` : "";
	return Error( `Monster portrait ${who} failed${what}: ${message}`, { cause: error } );
}

/*
================
viewerStillInPage

Runs in the viewer page (page.evaluate sends its source, so it names
nothing outside itself): the still the batch viewer draws for id, the
first page's still when id is null, or a timeout's error.
================
*/
async function viewerStillInPage( { id, timeout } ) {
	const still = id === null ? window.__viewerStill : window.__viewerNext( id );
	let timer;
	const expiry = new Promise( ( _, reject ) => {
		timer = setTimeout( () => reject( Error( "Monster portrait timed out" ) ), timeout );
	} );
	return Promise.race( [ still, expiry ] ).finally( () => clearTimeout( timer ) );
}

/*
================
renderMonsterPortrait

Keep one viewer page and renderer for the batch. Reload after a failed
draw, and name the row that failed.
================
*/
export async function renderMonsterPortrait( page, base, refObjId, row ) {
	try {
		let id = refObjId;
		if ( !(await page.evaluate( () => typeof window.__viewerNext === "function" )) ) {
			const url = new URL( "viewer.html", base );
			url.search = new URLSearchParams( {
				monster: String( refObjId ),
				still: "1",
				batch: "1",
				size: String( MONSTER_PORTRAIT_SIZE )
			} ).toString();
			await page.goto( url.href );
			await page.waitForFunction( () => !!window.__viewerStill );
			id = null;
		}
		const png = await page.evaluate( viewerStillInPage, { id, timeout: STILL_TIMEOUT_MS } );
		const match = PNG_DATA_URL.exec( png ?? "" );
		if ( !match ) throw Error( `Monster ${refObjId} did not return a PNG still` );
		return Buffer.from( match[1], "base64" );
	} catch ( error ) {
		await page.goto( "about:blank" );
		throw monsterPortraitFailure( refObjId, row, error );
	}
}

/*
================
viewerDescribeInPage

Runs in the viewer page (page.evaluate sends its source, so it names
nothing outside itself): the batch viewer's description of id, or a
timeout's error.
================
*/
async function viewerDescribeInPage( { id, timeout } ) {
	const described = window.__viewerDescribe( id );
	let timer;
	const expiry = new Promise( ( _, reject ) => {
		timer = setTimeout( () => reject( Error( "Monster portrait description timed out" ) ), timeout );
	} );
	return Promise.race( [ described, expiry ] ).finally( () => clearTimeout( timer ) );
}

/*
================
describeMonsterPortrait

One reference described by the batch viewer, without a picture: the
page loads on the first reference asked, later ones replace it in the
same page. A failed description names its row like a failed still.
================
*/
export async function describeMonsterPortrait( page, base, refObjId, row ) {
	try {
		if ( !(await page.evaluate( () => typeof window.__viewerDescribe === "function" )) ) {
			const url = new URL( "viewer.html", base );
			url.search = new URLSearchParams( {
				monster: String( refObjId ),
				still: "1",
				batch: "1",
				size: String( MONSTER_PORTRAIT_SIZE )
			} ).toString();
			await page.goto( url.href );
			await page.waitForFunction( () => typeof window.__viewerDescribe === "function" );
		}
		return await page.evaluate( viewerDescribeInPage, { id: refObjId, timeout: STILL_TIMEOUT_MS } );
	} catch ( error ) {
		await page.goto( "about:blank" );
		throw monsterPortraitFailure( refObjId, row, error );
	}
}

/*
================
portraitManifestIndex

The stills a previous build published, refObjId -> public path, read
from its manifest rows. Malformed rows are skipped: the fallback must
never invent a name the family did not publish.
================
*/
export function portraitManifestIndex( manifest ) {
	const index = new Map();
	for ( const row of manifest?.rows ?? [] ) {
		if ( !Array.isArray( row ) ) continue;
		const [refObjId, published] = row;
		if (
			Number.isInteger( refObjId ) && refObjId > 0 && typeof published === "string" &&
			published.startsWith( PREFIX ) && published.endsWith( ".png" ) && !index.has( refObjId )
		) {
			index.set( refObjId, published );
		}
	}
	return index;
}

/*
================
portraitRowDrawable

A reference the viewer can be asked to draw: a model under the NPC tree.
Rows without one are missing models, not failures.
================
*/
function portraitRowDrawable( row ) {
	return typeof row.glb === "string" && /^\/assets\/npc\/[a-zA-Z0-9/_.-]+\.glb$/.test( row.glb ) &&
		!row.glb.includes( ".." );
}

/*
================
collectPortraitRows

Where each reference's still comes from, in order: the fingerprint
cache, the viewer, or - only when the viewer cannot draw at all - the
still the previous manifest published. ports.cached and ports.draw
answer PNG bytes or null; ports.publishedBytes answers the published
still's bytes or null. The first draw failure before any still is drawn
means the environment cannot draw (#4015): it is kept in `down` and no
later row asks the viewer again. A draw failure after a drawn still is
the viewer's named error and propagates, once every lane has stopped,
after the row was drawn again on a fresh page (LANE_DRAW_ATTEMPTS).

The draws after the first run on `lanes` viewer pages at once
(ports.draw( row, lane )): one page drew 84-89 ms a still, four pages
26 ms, eight no faster, with byte-identical stills (60 and 120 rows,
2026-12-01, #4337). Whatever the lanes, the outcomes and the missing
list keep the references' order.
================
*/
export async function collectPortraitRows( references, ports, lanes = 1 ) {
	const slots = [];
	for ( const row of references ) {
		const drawable = portraitRowDrawable( row );
		const bytes = drawable ? await ports.cached( row ) : null;
		slots.push( { row, drawable, bytes, source: bytes ? "cache" : null } );
	}
	const queue = slots.filter( slot => slot.drawable && !slot.bytes );
	const drawing = await drawQueue( queue, ports, lanes );
	const reused = drawing.down ? await publishedFallback( queue, ports ) : 0;
	const outcomes = slots.filter( slot => slot.bytes ).map( ( { row, bytes, source } ) => (
		{ refObjId: row.refObjId, bytes, source }
	) );
	const missing = slots.filter( slot => !slot.bytes ).map( slot => slot.row.refObjId );
	return { outcomes, missing, drawn: drawing.drawn, reused, down: drawing.down };
}

/*
================
groupDescriptions

References grouped by their description's hash: one group is drawn
once, by its lowest reference (the representative). descriptions maps
refObjId -> { hash, reads } for every drawable reference.
================
*/
export function groupDescriptions( references, descriptions ) {
	const groups = new Map();
	for ( const row of references ) {
		const described = descriptions.get( row.refObjId );
		if ( !described ) continue;
		const group = groups.get( described.hash ) ?? {
			hash: described.hash,
			reads: described.reads,
			representative: row,
			members: []
		};
		group.members.push( row );
		if ( row.refObjId < group.representative.refObjId ) group.representative = row;
		groups.set( described.hash, group );
	}
	for ( const group of groups.values() ) group.members.sort( ( a, b ) => a.refObjId - b.refObjId );
	return [ ...groups.values() ].sort( ( a, b ) => a.representative.refObjId - b.representative.refObjId );
}

/*
================
verificationPicks

The non-representatives a drawing build verifies: up to
VERIFY_DRAW_COUNT members of groups with more than one, spread across
the groups in an order the seed (the build's key parts) fixes, so two
builds of the same inputs verify the same rows.
================
*/
export function verificationPicks( groups, seed, count = VERIFY_DRAW_COUNT ) {
	const candidates = [];
	for ( const group of groups ) {
		for ( const member of group.members.slice( 1 ) ) candidates.push( { group, member } );
	}
	const order = new Map( candidates.map( ( pick, index ) => [
		pick,
		sha256Hex( Buffer.from( `${seed}:${pick.group.hash}:${pick.member.refObjId}` ) ) + index
	] ) );
	return candidates.sort( ( a, b ) => compareText( order.get( a ), order.get( b ) ) ).slice( 0, count );
}

/*
================
describeQueue

Describes rows on lanes pages, mirroring drawQueue's contract: the
first alone (it starts the viewer; its failure is the environment's
and is returned as down), the rest at once, and a later failure is
thrown once every lane has stopped. Answers refObjId -> description.
================
*/
async function describeQueue( rows, ports, lanes ) {
	const descriptions = new Map();
	if ( rows.length === 0 ) return { descriptions, down: null };
	try {
		const first = rows[0];
		descriptions.set( first.refObjId, await ports.describe( first, 0 ) );
	} catch ( error ) {
		return { descriptions, down: error };
	}
	const state = { next: 1, failure: null };
	const lane = async laneId => {
		while ( !state.failure && state.next < rows.length ) {
			const row = rows[state.next++];
			try {
				descriptions.set( row.refObjId, await ports.describe( row, laneId ) );
			} catch ( error ) {
				state.failure ??= error;
			}
		}
	};
	await Promise.all( Array.from( { length: Math.max( 1, lanes ) }, ( _, laneId ) => lane( laneId ) ) );
	if ( state.failure ) throw state.failure;
	return { descriptions, down: null };
}

/*
================
drawQueue

Draws the queue's stills: the first alone (it starts the viewer, and its
failure is the environment's, not a row's, #4015), the rest on lanes
pages at once. Returns { drawn, down }: down is the first draw's error,
and a later draw's error is thrown once every lane has stopped.
================
*/
async function drawQueue( queue, ports, lanes ) {
	const state = { next: 1, drawn: 0, failure: null };
	if ( queue.length === 0 ) return { drawn: 0, down: null };
	try {
		await drawSlot( queue[0], ports, 0 );
	} catch ( error ) {
		return { drawn: 0, down: error };
	}
	state.drawn = 1;
	await Promise.all(
		Array.from( { length: Math.max( 1, lanes ) }, ( _, lane ) => drawLane( queue, ports, state, lane ) )
	);
	if ( state.failure ) throw state.failure;
	return { drawn: state.drawn, down: null };
}

/*
================
drawSlot
================
*/
async function drawSlot( slot, ports, lane ) {
	slot.bytes = await ports.draw( slot.row, lane );
	slot.source = "drawn";
}

/*
================
drawLane

One lane: takes the next undrawn slot until the queue is done or a draw
has failed anywhere.
================
*/
async function drawLane( queue, ports, state, lane ) {
	while ( !state.failure && state.next < queue.length ) {
		const slot = queue[state.next++];
		await drawSlotAgain( slot, ports, lane ).catch( error => {
			state.failure ??= error;
		} );
		if ( !state.failure ) state.drawn++;
	}
}

/*
================
drawSlotAgain

A lane's draw: a failed one is drawn again (renderMonsterPortrait left
its page blank, so the next attempt loads a fresh viewer), up to
LANE_DRAW_ATTEMPTS, and the last attempt's error stands. Each failed
attempt is logged with its row's error, so a flake stays visible.
================
*/
async function drawSlotAgain( slot, ports, lane ) {
	for ( let attempt = 1; attempt < LANE_DRAW_ATTEMPTS; attempt++ ) {
		const error = await drawSlot( slot, ports, lane ).then( () => null, failed => failed );
		if ( !error ) return;
		console.warn( `[families] hunting-portraits: drawing again after ${error?.message ?? error}` );
	}
	await drawSlot( slot, ports, lane );
}

/*
================
publishedFallback

The viewer could not draw: each queued still is taken from the previous
published set where it has one. Returns how many were.
================
*/
async function publishedFallback( queue, ports ) {
	let reused = 0;
	for ( const slot of queue ) {
		slot.bytes = await ports.publishedBytes( slot.row );
		slot.source = slot.bytes ? "published" : null;
		reused += slot.bytes ? 1 : 0;
	}
	return reused;
}

/*
================
redrawReason

Why stills were drawn, for the family's note: the fingerprint parts that
moved since the last build, or that none did (a new monster, a pruned
cache).
================
*/
function redrawReason( drawn, moved ) {
	if ( drawn === 0 ) return "every still cached";
	if ( moved === null ) return "no fingerprint recorded before";
	return moved.length > 0 ? "fingerprint moved: " + moved.join( ", " ) : "fingerprint unchanged, stills not cached";
}

/*
================
readJsonOrNull
================
*/
async function readJsonOrNull( file ) {
	try {
		return JSON.parse( await readFile( file, "utf8" ) );
	} catch {
		return null;
	}
}

/*
================
portraitsNeedViewer

Whether this tree has a drawable reference whose still the cache cannot
serve under the current fingerprint: only then does the family start the
viewer, which reads packed assets, so only then does the full build pack
early (looseFamilies.mjs produceAllFamilies). Asked right before the
family runs, over the same inputs it reads.
================
*/
export async function portraitsNeedViewer() {
	const manifest = JSON.parse( await readFile( path.join( publicRoot, "assets/npc/manifest.json" ), "utf8" ) );
	const parts = await portraitKeyParts();
	const record = await readDescriptionRecord();
	const trusted = descriptionRecordTrusted( record, parts );
	const index = await openStillIndex( CACHE_ROOT );
	const digests = new Map();
	for ( const row of monsterPortraitReferences( manifest ).filter( portraitRowDrawable ) ) {
		const described = trusted ? record.rows[String( row.refObjId )] : undefined;
		if ( !described ) return true;
		if ( !digests.has( described.hash ) ) {
			digests.set( described.hash, await stillReadsDigest( described.reads ) );
		}
		const key = portraitStillKey( parts, described.hash, digests.get( described.hash ) );
		if ( !await indexedStill( index, key ) ) return true;
	}
	return false;
}

/*
================
startViewer

The Vite server and probe browser behind the draws, started once, on
the first still the cache cannot serve.
================
*/
async function startViewer() {
	// The workspace's one Vite (the root package declares it). A literal
	// specifier: a computed one made the code key take this module whole
	// (scriptReach.mjs), so any unused export here reran every caller.
	const { createServer } = await import( "vite" );
	const server = await createServer( {
		configFile: false,
		root: CLIENT,
		publicDir: false,
		logLevel: "error",
		define: clientBuildDefinitions( CLIENT ),
		resolve: { alias: { "@": path.join( CLIENT, "src" ) } },
		server: { host: "127.0.0.1", port: 0 },
		plugins: [ publishedAssets() ]
	} );
	// A launch that fails here is the GPU-less case this family falls
	// back for (#4015): the server must not outlive it, or its open
	// listener keeps the build process from exiting.
	const launched = await server.listen().then( () => launchProbeBrowser( { viewport: STILL_VIEWPORT } ) ).catch(
		async error => {
			await server.close();
			throw error;
		}
	);
	return {
		server,
		browser: launched.browser,
		pages: [ launched.page ],
		base: `http://127.0.0.1:${server.httpServer.address().port}/`
	};
}

/*
================
viewerPage

The page of one draw lane, opened on its first still.
================
*/
async function viewerPage( run, lane ) {
	run.viewer.pages[lane] ??= await run.viewer.browser.newPage( { viewport: STILL_VIEWPORT } );
	return run.viewer.pages[lane];
}

/*
================
drawStill

One still drawn, published and indexed at once under its group's key:
a build that dies later keeps it.
================
*/
async function drawStill( run, row, lane, key ) {
	run.viewer ??= await startViewer();
	const bytes = await renderMonsterPortrait( await viewerPage( run, lane ), run.viewer.base, row.refObjId, row );
	await noteStill( run.index, key, await publishStill( bytes ) );
	return bytes;
}

/*
================
describeRow

One reference described, starting the viewer on first use like a draw.
================
*/
async function describeRow( run, row, lane ) {
	run.viewer ??= await startViewer();
	return describeMonsterPortrait( await viewerPage( run, lane ), run.viewer.base, row.refObjId, row );
}

/*
================
verifyGroups

The verification draws of a build that drew (verificationPicks): each
drawn non-representative must come out byte-identical to its group's
still, or the description missed a pixel input and the build stops
naming both references and the group.
================
*/
async function verifyGroups( run, groups, groupBytes ) {
	const picks = verificationPicks( groups, `${run.parts.code}:${run.parts.viewerData}` );
	let verified = 0;
	for ( const { group, member } of picks ) {
		const expected = groupBytes.get( group.representative.refObjId );
		if ( !expected ) continue;
		const bytes = await renderMonsterPortrait(
			await viewerPage( run, 0 ),
			run.viewer.base,
			member.refObjId,
			member
		);
		if ( !bytes.equals( expected ) ) {
			throw Error(
				`Monster portrait verification failed: ${group.representative.refObjId} and ` +
					`${member.refObjId} share description ${group.hash} but drew different stills`
			);
		}
		verified++;
	}
	return verified;
}

/*
================
publishedStillBytes

The still the previous published manifest names for a row, for the
build whose viewer cannot draw (#4015), or null.
================
*/
async function publishedStillBytes( run, row ) {
	const published = run.publishedIndex.get( row.refObjId );
	if ( !published ) return null;
	const file = containedPublicFile( publicRoot, published );
	return await stillStands( file ) ? readFile( file ) : null;
}

/*
================
drawPorts

What collectPortraitRows asks of this build for one representative
job: the indexed still under the group's key, or a draw. The published
fallback is answered per reference in publishPortraits (each member's
own published still), never per group, so it is null here.
================
*/
function drawPorts( run ) {
	return {
		cached: job => indexedStill( run.index, job.key ),
		draw: ( job, lane ) => drawStill( run, job, lane, job.key ),
		publishedBytes: () => null
	};
}

/*
================
writePortraitManifest

The family's published manifest: one row a still, and the references
whose model is missing.
================
*/
async function writePortraitManifest( rows, missing ) {
	const manifest = path.join( publicRoot, (PREFIX + "manifest.json").slice( 1 ) );
	await writeJsonIfChanged( manifest, {
		format: "sro-hunting-portraits",
		version: 1,
		image: { mime: "image/png", width: MONSTER_PORTRAIT_SIZE, height: MONSTER_PORTRAIT_SIZE, transparent: true },
		rows,
		missing
	} );
}

/*
================
familyNote
================
*/
function familyNote( rowCount, collected, moved ) {
	const verified = collected.verified ? `, ${collected.verified} verified` : "";
	const note =
		`${rowCount} native references (${collected.drawn} rendered for ${collected.groups} descriptions${verified}: ` +
		`${redrawReason( collected.drawn, moved )}), ${collected.missing.length} missing models`;
	if ( !collected.down ) return note;
	return `${note}; the viewer could not draw (${collected.down.message}), ` +
		`${collected.reused} stills reused from the published set`;
}

/*
================
closeViewer
================
*/
async function closeViewer( run ) {
	await run.viewer?.browser?.close();
	await run.viewer?.server.close();
}

/*
================
publishPortraits

The family's work once its run state is open: describe what the record
cannot answer for, group the references by description, draw one
representative a group (verifying non-representatives on a build that
draws), publish every member under the group's still, then keep the
cache to what this build names and record the descriptions drawn.
================
*/
async function publishPortraits( run ) {
	const drawable = run.references.filter( portraitRowDrawable );
	const descriptions = new Map();
	if ( descriptionRecordTrusted( run.record, run.parts ) ) {
		for ( const row of drawable ) {
			const recorded = run.record.rows[String( row.refObjId )];
			if ( recorded ) descriptions.set( row.refObjId, recorded );
		}
	}
	const undescribed = drawable.filter( row => !descriptions.has( row.refObjId ) );
	let down = null;
	if ( undescribed.length > 0 ) {
		const described = await describeQueue(
			undescribed,
			{ describe: ( row, lane ) => describeRow( run, row, lane ) },
			PORTRAIT_DRAW_LANES
		);
		down = described.down;
		for ( const [refObjId, description] of described.descriptions ) {
			descriptions.set( refObjId, { hash: descriptionHash( description ), reads: description.reads } );
		}
	}
	const groups = groupDescriptions( drawable, descriptions );
	const groupOf = new Map();
	for ( const group of groups ) {
		group.key = portraitStillKey( run.parts, group.hash, await stillReadsDigest( group.reads ) );
		for ( const member of group.members ) groupOf.set( member.refObjId, group );
	}
	const jobs = groups.map( group => ({ ...group.representative, key: group.key }) );
	const collected = down ?
		{ outcomes: [], drawn: 0, down } :
		await collectPortraitRows( jobs, drawPorts( run ), PORTRAIT_DRAW_LANES );
	down ??= collected.down;
	const groupBytes = new Map( collected.outcomes.map( outcome => [ outcome.refObjId, outcome.bytes ] ) );
	const groupSource = new Map( collected.outcomes.map( outcome => [ outcome.refObjId, outcome.source ] ) );
	const verified = !down && collected.drawn > 0 ? await verifyGroups( run, groups, groupBytes ) : 0;
	const outcomes = [], missing = [];
	for ( const row of run.references ) {
		const group = groupOf.get( row.refObjId );
		let bytes = group ? groupBytes.get( group.representative.refObjId ) : null;
		let source = group ? groupSource.get( group.representative.refObjId ) : null;
		if ( !bytes && down ) {
			bytes = await publishedStillBytes( run, row );
			source = bytes ? "published" : null;
		}
		if ( bytes ) outcomes.push( { refObjId: row.refObjId, bytes, source } );
		else missing.push( row.refObjId );
	}
	const rows = [], files = [];
	for ( const outcome of outcomes ) {
		const output = await publishStill( outcome.bytes );
		rows.push( [ outcome.refObjId, output ] );
		files.push( output );
	}
	await writePortraitManifest( rows, missing );
	files.push( PREFIX + "manifest.json" );
	// A key this build names stays; another branch's goes once idle.
	// Fallback stills were drawn by an older renderer and never keep a key.
	const keep = new Set(
		groups.filter( group =>
			groupBytes.has( group.representative.refObjId ) &&
			groupSource.get( group.representative.refObjId ) !== "published"
		).map( group => group.key )
	);
	await finishIndex( run.index, keep );
	await keepOnly( CACHE_ROOT, CACHE_FILES );
	await writeJsonIfChanged( FINGERPRINT_RECORD, run.parts );
	if ( !down ) {
		await writeDescriptionRecord(
			run.parts,
			Object.fromEntries( [ ...descriptions ].map( ( [refObjId, described] ) => [ refObjId, described ] ) )
		);
	}
	const summary = {
		drawn: collected.drawn,
		groups: groups.length,
		verified,
		missing,
		down,
		reused: outcomes.filter( outcome => outcome.source === "published" ).length
	};
	return { files, note: familyNote( rows.length, summary, run.moved ) };
}

/*
================
buildMonsterPortraitAssets
================
*/
export async function buildMonsterPortraitAssets() {
	const manifest = JSON.parse( await readFile( path.join( publicRoot, "assets/npc/manifest.json" ), "utf8" ) );
	const parts = await portraitKeyParts();
	const publishedIndex = await readFile( path.join( publicRoot, (PREFIX + "manifest.json").slice( 1 ) ), "utf8" )
		.then( text => portraitManifestIndex( JSON.parse( text ) ) ).catch( () => new Map() );
	// The viewer starts on the first description or still the cache
	// cannot serve, so a fully cached build never needs a browser -
	// or a GPU - at all.
	const run = {
		parts,
		record: await readDescriptionRecord(),
		references: monsterPortraitReferences( manifest ),
		moved: movedParts( await readJsonOrNull( FINGERPRINT_RECORD ), parts ),
		publishedIndex,
		index: await openStillIndex( CACHE_ROOT ),
		viewer: null
	};
	try {
		return await publishPortraits( run );
	} finally {
		await closeViewer( run );
	}
}
