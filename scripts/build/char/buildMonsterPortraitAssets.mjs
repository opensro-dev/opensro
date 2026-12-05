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
(#3104). The renderer fingerprint below only decides whether a still must
be drawn again; the cache outside the public tree holds which published
still each key drew (portraitStillIndex.mjs), never a second copy of its
bytes.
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
import { readFile, readdir, stat } from "node:fs/promises";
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
import {
	EFFECT_PROGRAM_INDEX,
	effectProgramIndexFiles
} from "../../../apps/client-next/src/engine/foundation/assets/effect-programs.ts";

const PREFIX = "/assets/npc/hunting-portraits/";
// Drawn stills wait here between builds, outside the public tree: only the
// content-named publication below is ever claimed or packed.
const CACHE_ROOT = path.join( generatedRoot, "hunting-portrait-cache" );
const CLIENT = path.resolve( import.meta.dirname, "../../../apps/client-next" );
// The client files the viewer loaded on its last complete draw
// (recordRendererClosure): the code every cached still depends on.
const RENDERER_CLOSURE = path.join( CACHE_ROOT, "renderer-closure.json" );
const RENDERER_CLOSURE_FORMAT = "sro-portrait-renderer-closure";
// A cached still whose key the current fingerprint and rows no longer
// produce is dropped once it has been idle this long: the age keeps a
// concurrent build of an older branch (another fingerprint) from losing
// stills it is still drawing (#5029, the block-texture rule of #5033).
// What a closure file that no longer exists hashes as.
const MISSING_FILE = Buffer.from( "\0missing\0" );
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
// The renderer fingerprint's parts, in the order the key hashes them
// (monsterPortraitFingerprintParts).
const FINGERPRINT_PARTS = [ "code", "viewerData", "effects", "models", "builder" ];
// The last build's parts, so a redraw can name the part that moved.
const FINGERPRINT_RECORD = path.join( CACHE_ROOT, "fingerprint-parts.json" );
// Everything the cache folder may hold: the still index and the two records.
const CACHE_FILES = new Set( [ INDEX_NAME, path.basename( RENDERER_CLOSURE ), path.basename( FINGERPRINT_RECORD ) ] );
// The viewport of one still's page.
const STILL_VIEWPORT = { width: MONSTER_PORTRAIT_SIZE, height: MONSTER_PORTRAIT_SIZE };
// The viewer page's own files, keyed beside its code closure.
const VIEWER_PAGE_FILES = [ "src/viewer.ts", "viewer.html" ];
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
monsterPortraitCacheKey

What decides a still is drawn again: the renderer fingerprint and the
reference. The key names only the cache file, never a publication.
================
*/
export function monsterPortraitCacheKey( fingerprint, refObjId ) {
	return createHash( "sha256" ).update( fingerprint ).update( String( refObjId ) ).digest( "hex" );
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
monsterPortraitRendererFingerprint

The viewer's owners and presentation inputs invalidate cached stills. Include
the NPC resources too: a riding unique's still depends on its mount's bytes.
Ambient effects are drawn by the viewer; both their programs and referenced
texture bytes must invalidate a still, even when no model changed.

The viewer's code is the closure when one is recorded: the client files it
loaded on its last complete draw, plus the lockfile that pins the compiler.
Without one it is the whole src/engine tree, so the first build after a cold
cache still keys on every file. The whole tree moved with any client change:
r204m's six UI files (#4356) redrew all 1,102 stills, 89 s of a no-asset
freeze. The client has no import.meta.glob and no computed import(), so a
module can only join the viewer's graph through a change to a file already
in it, which misses the key and records the new closure.

The key is the digest of named parts (monsterPortraitFingerprintParts), so
a build that redraws can say which part moved (#5204: run 9 redrew every
still and logged no reason).
================
*/
export async function monsterPortraitRendererFingerprint( manifest, readAsset = readPortraitAsset, options = {} ) {
	return fingerprintOfParts( await monsterPortraitFingerprintParts( manifest, readAsset, options ) );
}

/*
================
monsterPortraitFingerprintParts

The fingerprint's parts, each a sha256: the viewer's code, the viewer's
data manifests, the effect programs and textures, the NPC models, and
this builder.
================
*/
export async function monsterPortraitFingerprintParts(
	manifest,
	readAsset = readPortraitAsset,
	{ client = CLIENT, closure = null } = {}
) {
	return {
		code: await viewerCodeHash( client, closure ),
		viewerData: await assetsHash( VIEWER_MANIFESTS.map( file => "/" + file ), readAsset ),
		effects: await effectsHash( readAsset ),
		models: await assetsHash( portraitModelPaths( manifest ), readAsset ),
		builder: sha256Hex( await readFile( import.meta.filename ) )
	};
}

/*
================
fingerprintOfParts
================
*/
function fingerprintOfParts( parts ) {
	const hash = createHash( "sha256" );
	for ( const name of FINGERPRINT_PARTS ) hash.update( name ).update( "\0" ).update( parts[name] ).update( "\0" );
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
	return FINGERPRINT_PARTS.filter( name => previous[name] !== parts[name] );
}

/*
================
viewerCodeHash

The recorded closure plus the lockfile, or the whole src/engine tree when
no closure is recorded; with the page entry and its HTML either way.
================
*/
async function viewerCodeHash( client, closure ) {
	const hash = createHash( "sha256" );
	if ( closure ) {
		hash.update( "closure\n" );
		for ( const file of [ ...closure, "../../pnpm-lock.yaml" ] ) {
			hash.update( file ).update( await readOrMissing( path.join( client, file ) ) );
		}
	} else await hashTree( hash, path.join( client, "src/engine" ), client );
	for ( const file of VIEWER_PAGE_FILES ) hash.update( await readFile( path.join( client, file ) ) );
	return hash.digest( "hex" );
}

/*
================
hashTree

Every file under directory, by its path relative to client, in name order.
================
*/
async function hashTree( hash, directory, client ) {
	const entries = (await readdir( directory, { withFileTypes: true } )).sort( ( a, b ) =>
		compareText( a.name, b.name )
	);
	for ( const entry of entries ) {
		const file = path.join( directory, entry.name );
		if ( entry.isDirectory() ) await hashTree( hash, file, client );
		else hash.update( path.relative( client, file ) ).update( await readFile( file ) );
	}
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
effectsHash

The effect programs are one file per effect and per mesh (#3951); the
index, every program and every texture they name.
================
*/
async function effectsHash( readAsset ) {
	const indexBytes = await readAsset( EFFECT_PROGRAM_INDEX );
	const effects = JSON.parse( indexBytes.toString( "utf8" ) );
	const textures = [ ...new Set( Object.values( effects.textures ?? {} ) ) ].sort();
	return assetsHash( [ EFFECT_PROGRAM_INDEX, ...effectProgramIndexFiles( effects ), ...textures ], readAsset );
}

/*
================
portraitModelPaths

Every NPC model and material variant, sorted: a riding unique's still
depends on its mount's bytes.
================
*/
function portraitModelPaths( manifest ) {
	const models = new Set();
	for ( const row of Object.values( npcManifestModels( manifest ) ) ) {
		if ( row.glb ) models.add( row.glb );
		for ( const glb of Object.values( row.materialVariants ?? {} ) ) models.add( glb );
	}
	return [ ...models ].sort();
}

/*
================
readOrMissing

A closure file's bytes, or MISSING_FILE when it was deleted since.
================
*/
async function readOrMissing( file ) {
	try {
		return await readFile( file );
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return MISSING_FILE;
		throw error;
	}
}

/*
================
readRendererClosure

The recorded closure, or null when none is recorded or it is not ours.
================
*/
export async function readRendererClosure( file = RENDERER_CLOSURE ) {
	let record;
	try {
		record = JSON.parse( await readFile( file, "utf8" ) );
	} catch {
		return null;
	}
	if ( record?.format !== RENDERER_CLOSURE_FORMAT || !Array.isArray( record.files ) ) return null;
	if ( !record.files.every( entry => typeof entry === "string" && !entry.startsWith( ".." ) ) ) return null;
	return record.files;
}

/*
================
viewerClosure

The client files the dev server served to the viewer: every module in its
graph inside the client tree, dependencies (pinned by the lockfile) aside,
as sorted client-relative paths.
================
*/
export function viewerClosure( moduleFiles, client = CLIENT ) {
	const files = new Set();
	for ( const file of moduleFiles ) {
		const relative = path.relative( client, file ).split( path.sep ).join( "/" );
		if ( relative.startsWith( "../" ) || path.isAbsolute( relative ) ) continue;
		if ( relative.split( "/" ).includes( "node_modules" ) ) continue;
		files.add( relative );
	}
	return [ ...files ].sort( compareText );
}

/*
================
nextRendererClosure

The closure to record after a draw. A complete draw (every drawable row
drawn) saw everything the stills need, so its set replaces the old one.
A partial draw saw only its own rows, so it can only add to a closure the
key already trusted; with none recorded it records nothing.
================
*/
export function nextRendererClosure( previous, loaded, complete ) {
	if ( complete ) return loaded;
	if ( !previous ) return null;
	return [ ...new Set( [ ...previous, ...loaded ] ) ].sort( compareText );
}

/*
================
recordRendererClosure

Writes the closure and, when it moves the key, the stills' index lines
under the new key first: a build that dies between the two keeps the old
closure, whose lines are all still there. Fallback stills (source
"published") were drawn by an older renderer and never enter the index.
================
*/
async function recordRendererClosure( closure, manifest, fingerprint, run ) {
	const next = await monsterPortraitRendererFingerprint( manifest, readPortraitAsset, { closure } );
	if ( next !== fingerprint ) {
		for ( const outcome of run.outcomes.filter( item => item.source !== "published" ) ) {
			await noteStill(
				run.index,
				monsterPortraitCacheKey( next, outcome.refObjId ),
				monsterPortraitPublishedPath( outcome.bytes )
			);
		}
	}
	await writeJsonIfChanged( RENDERER_CLOSURE, { format: RENDERER_CLOSURE_FORMAT, files: closure } );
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
	const closure = await readRendererClosure();
	const fingerprint = await monsterPortraitRendererFingerprint( manifest, readPortraitAsset, { closure } );
	const index = await openStillIndex( CACHE_ROOT );
	for ( const row of monsterPortraitReferences( manifest ).filter( portraitRowDrawable ) ) {
		if ( !await indexedStill( index, monsterPortraitCacheKey( fingerprint, row.refObjId ) ) ) return true;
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

One still drawn, published and indexed at once: a build that dies later
keeps it. Ref ids have their own presentation (rides, scale, effects):
never collapse them solely because they alias the same base GLB.
================
*/
async function drawStill( run, row, lane ) {
	run.viewer ??= await startViewer();
	const bytes = await renderMonsterPortrait( await viewerPage( run, lane ), run.viewer.base, row.refObjId, row );
	await noteStill( run.index, monsterPortraitCacheKey( run.fingerprint, row.refObjId ), await publishStill( bytes ) );
	return bytes;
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

What collectPortraitRows asks of this build: the indexed still, a draw,
and the published fallback.
================
*/
function drawPorts( run ) {
	return {
		cached: row => indexedStill( run.index, monsterPortraitCacheKey( run.fingerprint, row.refObjId ) ),
		draw: ( row, lane ) => drawStill( run, row, lane ),
		publishedBytes: row => publishedStillBytes( run, row )
	};
}

/*
================
recordDrawnClosure

After a build that drew, the viewer's loaded modules become the
renderer closure the fingerprint keys on (nextRendererClosure).
================
*/
async function recordDrawnClosure( run, collected ) {
	if ( !run.viewer ) return;
	const graph = run.viewer.server.environments?.client?.moduleGraph ?? run.viewer.server.moduleGraph;
	const drawable = run.references.filter( portraitRowDrawable ).length;
	const next = nextRendererClosure(
		run.closure,
		viewerClosure( graph.fileToModulesMap.keys() ),
		collected.drawn === drawable && !collected.down
	);
	if ( next ) {
		await recordRendererClosure( next, run.manifest, run.fingerprint, {
			outcomes: collected.outcomes,
			index: run.index
		} );
	}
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
	const note =
		`${rowCount} native references (${collected.drawn} rendered: ${redrawReason( collected.drawn, moved )}), ` +
		`${collected.missing.length} missing models`;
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

The family's work once its run state is open: the stills, published and
listed, then the cache kept to what this build names.
================
*/
async function publishPortraits( run ) {
	const collected = await collectPortraitRows( run.references, drawPorts( run ), PORTRAIT_DRAW_LANES );
	await recordDrawnClosure( run, collected );
	const rows = [], files = [];
	for ( const outcome of collected.outcomes ) {
		const output = await publishStill( outcome.bytes );
		rows.push( [ outcome.refObjId, output ] );
		files.push( output );
	}
	await writePortraitManifest( rows, collected.missing );
	files.push( PREFIX + "manifest.json" );
	// A key this build names stays; another branch's goes once idle.
	await finishIndex(
		run.index,
		new Set( run.references.map( row => monsterPortraitCacheKey( run.fingerprint, row.refObjId ) ) )
	);
	await keepOnly( CACHE_ROOT, CACHE_FILES );
	await writeJsonIfChanged( FINGERPRINT_RECORD, run.parts );
	return { files, note: familyNote( rows.length, collected, run.moved ) };
}

/*
================
buildMonsterPortraitAssets
================
*/
export async function buildMonsterPortraitAssets() {
	const manifest = JSON.parse( await readFile( path.join( publicRoot, "assets/npc/manifest.json" ), "utf8" ) );
	const closure = await readRendererClosure();
	const parts = await monsterPortraitFingerprintParts( manifest, readPortraitAsset, { closure } );
	const publishedIndex = await readFile( path.join( publicRoot, (PREFIX + "manifest.json").slice( 1 ) ), "utf8" )
		.then( text => portraitManifestIndex( JSON.parse( text ) ) ).catch( () => new Map() );
	// The viewer starts on the first still the cache cannot serve, so a
	// fully cached build never needs a browser - or a GPU - at all.
	const run = {
		manifest,
		closure,
		parts,
		references: monsterPortraitReferences( manifest ),
		fingerprint: fingerprintOfParts( parts ),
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
