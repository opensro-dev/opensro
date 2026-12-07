/*
===========================================================================

outdoorSharedStores.mjs - the shared stores every outdoor region resolves through

The two stores a region bundle names but does not carry: the shared
render resources (sky and water) and the shared object index with its
content-addressed meshes. The region builder builds or reuses them once
per world build, before the regions, because every region's input digest
folds in the subset it actually consumed (regionSharedDigest, keyed by
these stores' committed records); a retained store claims what it names
and is trusted only while its recorded shape still describes the current
inputs.

===========================================================================
*/
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { compareText } from "../shared/textOrder.mjs";
import { normalizeAssetPath, publicPathToFile } from "../shared/assetPaths.mjs";
import { mapWithConcurrency, settleAll } from "../shared/asyncUtils.mjs";
import { GAME_READ, isNamedRead, trackReads } from "../graph/reads.mjs";
import { readDigest } from "../graph/readDigests.mjs";
import { decodeJmxText } from "../shared/jmxBinaryReader.mjs";
import { buildGameTree, EXTRACTED_LAYOUT, GAME_ARCHIVES, gameReadDigest } from "../../lib/gameTree.mjs";
import { isSettingsDocument } from "../../lib/buildSettings.mjs";
import { isHearingSink } from "../../lib/heardSettings.mjs";
import { isRunScratchFile } from "../../lib/runTemp.mjs";
import { sha256Hex } from "../shared/hash.mjs";
import { outdoorFileDigest } from "./outdoorFileDigests.mjs";
import { rebuildRoot } from "./paths.mjs";
import { claimKeptOutput, claimPublicFile } from "../shared/publicationLedger.mjs";
import { refuseKeyPart } from "../shared/keyRefusal.mjs";
import { writeIntoPublicTree } from "../shared/publicWrite.mjs";
import {
	commitSectorUsageDelta,
	commitSharedRecord,
	outdoorBuilderHash,
	outdoorRecordsRoot,
	readObjectUsageAggregate,
	readSectorUsage,
	readSharedRecord,
	withOutdoorPublicationLock
} from "./outdoorRegionLedger.mjs";
import {
	OUTDOOR_WORLD_AREA,
	OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH,
	OUTDOOR_WORLD_OBJECT_MESH_ROOT_PUBLIC_PATH,
	OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH,
	WATER_NORMAL_FRAME_DURATION_MS
} from "./constants.mjs";
import { copyReferencedSkyImages, resolveSkyTextures } from "./assets/copySkyImages.mjs";
import { copyReferencedWaterImages, resolveWaterTextures } from "./assets/copyWaterImages.mjs";
import { exists, publishedFile, publishedJson, retireRawJson } from "./io.mjs";
import { publishedGzipJson } from "../shared/compressionUtils.mjs";
import { publishBytesAtomically } from "../shared/atomicPublish.mjs";
import { parseJmxMapObjectInfo, parseJmxMapObjectPlacementO2 } from "./jmx/index.mjs";
import { buildTitleSectorObjectResources } from "./objects/buildTitleSectorObjectResources.mjs";
import { holdKeptToItsCode, proveMade } from "./outdoorRegenerationProof.mjs";
import { generatedRoot, publicRoot } from "./paths.mjs";

export { OUTDOOR_WORLD_OBJECT_MESH_ROOT_PUBLIC_PATH };

// The documents the two stores publish, and the one a kept index is read
// back as for the region bundles.
const SHARED_RENDER_FORMAT = "sro-world-shared-render-resources";
const SHARED_RENDER_VERSION = 1;
const OBJECT_MESH_FORMAT = "sro-world-object-mesh-resource";
const OBJECT_MESH_VERSION = 1;
const OBJECT_INDEX_FORMAT = "sro-world-object-resource-index";
const OBJECT_INDEX_VERSION = 1;
const COLLISION_RESOURCES_FORMAT = "sro-title-sector-object-resources";
// Which water blocks take the animated normal map: block type 0 with a
// nonzero wave type.
const WATER_NORMAL_BLOCK_TYPE = 0;
// How many objects of a kept object store a build converts again to hold
// the byte code's seed list to its claim (assertKeptObjectStoreRegenerates).
const BYTE_CODE_SAMPLE_OBJECTS = 8;
// The name the shared key refusal (keyRefusal.mjs) reports for this
// builder: the outdoor file-set digest (contentDigestOfFileSet, #5569).
const KEY_BUILDER = "outdoor file-set digest";
// A tracked read that is a directory listing, and the digest of a file
// that is not there (contentDigestOfFileSet).
const LISTING_PREFIX = "list:";
// The prefix a read of one of this repository's own files carries:
// keyed by repository-relative path, never by the checkout it ran from.
const REPO_READ = "repo:";
// The file that marks a checkout of this repository (repoReadKey): the
// build table every build checkout carries (buildSettings.mjs reads it),
// so a path standing in some checkout is told from a lookalike path.
const CHECKOUT_MARKER = "scripts/data/build-settings.json";
const MISSING_DIGEST = "missing";
// A recorded read that names a folder now (the file it names has become
// a directory): its digest is this marker, so the record is stale and rebuilds.
const DIRECTORY_DIGEST = "directory";
// The object catalogue's game path; the stores digest it and parse it
// through the game tree.
const OBJECT_INFO_GAME_PATH = "Map/object.ifo";
// The Map folders whose every file the render store can consume
// (renderDependencyFiles).
const RENDER_DEPENDENCY_FOLDERS = [ "Map/weather", "Map/skybox", "Map/water" ];

/*
================
sharedStorePaths

The two stores' files under one public root (the builder's output
root, never a second root of this module's choosing).
================
*/
function sharedStorePaths( root ) {
	return {
		objectIndexPath: publicPathToFile( OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH, root ),
		sharedRenderPath: publicPathToFile( OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH, root )
	};
}

/*
================
archiveFolder

The archive a laid folder names, in either spelling a tree lays it:
the extracted tree's <Archive>_extracted or a plain <Archive>.
================
*/
function archiveFolder( folder ) {
	return GAME_ARCHIVES.find( ( name ) => folder === name || folder === EXTRACTED_LAYOUT( name ) );
}

/*
================
laidGamePath

The game path a filesystem read of a laid file names, or null when the
file is no overlay's: the file under one of the tree's overlay roots,
in an archive's folder. A read of a laid file is a read of that game
entry, so a record keys it by the entry, never by the extracted
address it happened to be laid at (#5204 lane D).
================
*/
function laidGamePath( file ) {
	for ( const root of buildGameTree().roots().overlayRoots ) {
		const relative = path.relative( root, file );
		if ( !relative || relative.startsWith( ".." ) || path.isAbsolute( relative ) ) continue;
		const [folder, ...inner] = relative.split( path.sep );
		const archive = folder === undefined ? undefined : archiveFolder( folder );
		if ( archive && inner.length ) return `${archive}/${inner.join( "/" )}`;
	}
	return null;
}

/*
================
contentDigestOfFileSet

SHA-256 over the sorted (path, content-hash) pairs of a file set: any
content change at the same path, addition or removal moves the digest.
"list:<dir>" entries (from a tracked-reads scope) fold the directory's
entry names in, so a file appearing in a listed directory counts too.
An entry may name a filesystem file (an absolute path, or a recorded
"generated:" key already resolved to one), or a game read
("game:<path>", "game:list:<folder>") digested through the game tree.
A recorded "extracted:" key - written when a laid read was still keyed
by the file it was laid as - resolves to the game read of the entry it
names before it gets here (#5204 lane D).
================
*/
export async function contentDigestOfFileSet( filePaths ) {
	const hash = createHash( "sha256" );
	const entries = [ ...new Set( filePaths ) ].sort( compareText );
	// One row per dependency fact, hashed in row order: a game entry
	// and the laid file it was read as are two entries naming one read
	// (fileSetRow keys both by the entry), and how the entries happen
	// to sort - an absolute path before a "game:" key - must not move
	// the set's identity either.
	const rows = new Set();
	for ( const entry of entries ) rows.add( await fileSetRow( entry ) );
	for ( const row of [ ...rows ].sort( compareText ) ) {
		// A row keys what was read, never where (#5569).
		refuseKeyPart( KEY_BUILDER, row );
		hash.update( row );
	}
	return hash.digest( "hex" );
}

/*
================
fileSetRow

One entry's line in a file set's digest: a listed directory's entry
names, or a file's content digest. A game entry digests through the
tree (gameReadDigest, "missing" for a file no layer holds) through the
build's stat-keyed cache (outdoorFileDigest), as every other file here
does; any other named read by what it answers (readDigests.mjs
readDigest). Until 2026-12-04 a game read was hashed from its bytes on
every pass: the shared object store's 22,389 game reads took 18.4 s of
each of its two file-set digests, on a pass that built nothing (#625).
================
*/
async function fileSetRow( entry ) {
	if ( isNamedRead( entry ) && !entry.startsWith( GAME_READ ) ) return `${entry}\0${await readDigest( entry )}\n`;
	if ( entry.startsWith( GAME_READ ) ) {
		const name = entry.slice( GAME_READ.length );
		const digest = await gameReadDigest( name, ( file ) => outdoorFileDigest( file ) );
		return entry.startsWith( GAME_READ + LISTING_PREFIX ) ?
			`list\0${entry}\0${digest}\n` :
			`${entry}\0${digest}\n`;
	}
	if ( !entry.startsWith( LISTING_PREFIX ) ) {
		// The digest reads the file the entry's key names in this tree:
		// a "repo:" entry (its own spelling, or an absolute path from
		// another checkout that keys as one) digests this checkout's
		// file, never the path the record was written against.
		const key = portableReadKey( entry );
		const file = key.startsWith( REPO_READ ) ? resolveReadKey( key ) : entry;
		return `${key}\0${await digestOrMissing( file )}\n`;
	}
	const directory = entry.slice( LISTING_PREFIX.length );
	const key = portableReadKey( directory );
	const listed = key.startsWith( REPO_READ ) ? resolveReadKey( key ) : directory;
	const names = await readdir( listed ).catch( () => [] );
	return `list\0${key}\0${names.sort( compareText ).join( "\0" )}\n`;
}

/*
================
digestOrMissing

Absence is a digestible fact; a permission or I/O failure is not
"missing" and must not be folded into an identity.
================
*/
async function digestOrMissing( file ) {
	return outdoorFileDigest( file ).catch( ( error ) => {
		if ( error.code === "EISDIR" ) return DIRECTORY_DIGEST;
		if ( error.code !== "ENOENT" ) throw error;
		return MISSING_DIGEST;
	} );
}

/*
================
portableReadKey / resolveReadKey

A tracked read's identity, so a checkout relocation produces the same
dependency identity: a game read by its entry ("game:<path>", a
listing "game:list:<folder>"), a read of a laid file by the game entry
it is laid from (laidGamePath), a read under the generated root as
"generated:<rel>" (forward slashes), a read of one of this
repository's own files as "repo:<rel>" (repoReadKey). A path under
none of those keeps its absolute form. resolveReadKey is the way
back: a game read resolves to itself, a "generated:" or "repo:" key
to its file, and a legacy "extracted:" key to the game read of the
entry it names - its content digests through the tree, never at the
extracted address the record was written against (#5204 lane D).
================
*/
function portableReadKey( file ) {
	if ( file.startsWith( REPO_READ ) ) return file;
	// A game read is already portable: its name is the game path, no
	// tree location in it.
	if ( isNamedRead( file ) ) return file;
	// A directory listing keeps its prefix through the encoding: a
	// listed laid directory is the tree's listing of its game folder,
	// spelled as the tree itself names it ("game:list:").
	if ( file.startsWith( LISTING_PREFIX ) ) {
		const inner = portableReadKey( file.slice( LISTING_PREFIX.length ) );
		return inner.startsWith( GAME_READ ) ?
			GAME_READ + LISTING_PREFIX + inner.slice( GAME_READ.length ) :
			LISTING_PREFIX + inner;
	}
	const laid = laidGamePath( file );
	if ( laid ) return GAME_READ + laid;
	const relative = path.relative( generatedRoot, file );
	if ( relative && !relative.startsWith( ".." ) && !path.isAbsolute( relative ) ) {
		return `generated:${relative.split( path.sep ).join( "/" )}`;
	}
	const repo = repoReadKey( file );
	if ( repo ) return repo;
	return file;
}

/*
================
repoReadKey

The "repo:" key of a read of one of this repository's own files - a
tool script a step ran, a repository directory it listed - or
undefined when the read is no repository file. A path under this
checkout keys by its relative path directly. A path under another
checkout of the same repository (a release tree's record, read back
by a later build in a different tree) keys by the longest tail of
its path, at least two segments deep, that also stands in this
checkout - and only when the root it stands under is itself a
checkout (CHECKOUT_MARKER stands in it): a lookalike tail under an
unrelated folder keys nothing (#5569).
================
*/
function repoReadKey( file ) {
	const relative = path.relative( rebuildRoot, file );
	if ( relative && !relative.startsWith( ".." ) && !path.isAbsolute( relative ) ) {
		return REPO_READ + relative.split( path.sep ).join( "/" );
	}
	const segments = file.split( /[\\/]/ );
	for ( let at = 1; at < segments.length - 1; at++ ) {
		const tail = segments.slice( at );
		if ( !existsSync( path.join( rebuildRoot, ...tail ) ) ) continue;
		const root = segments.slice( 0, at ).join( path.sep );
		if ( existsSync( path.join( root, ...CHECKOUT_MARKER.split( "/" ) ) ) ) {
			return REPO_READ + tail.join( "/" );
		}
	}
	return undefined;
}

function resolveReadKey( key ) {
	// A game read resolves to itself: contentDigestOfFileSet digests
	// it through the tree. Legacy keys name files under a root.
	if ( isNamedRead( key ) ) return key;
	if ( key.startsWith( LISTING_PREFIX ) ) {
		const inner = resolveReadKey( key.slice( LISTING_PREFIX.length ) );
		return inner.startsWith( GAME_READ ) ?
			GAME_READ + LISTING_PREFIX + inner.slice( GAME_READ.length ) :
			LISTING_PREFIX + inner;
	}
	const generated = /^generated:(.+)$/.exec( key );
	if ( generated ) return path.join( generatedRoot, ...generated[1].split( "/" ) );
	const repo = /^repo:(.+)$/.exec( key );
	if ( repo ) return path.join( rebuildRoot, ...repo[1].split( "/" ) );
	const extracted = /^extracted:(.+)$/.exec( key );
	if ( extracted ) {
		const [folder, ...inner] = extracted[1].split( "/" );
		const archive = folder === undefined ? undefined : archiveFolder( folder );
		if ( archive && inner.length ) return GAME_READ + archive + "/" + inner.join( "/" );
	}
	return key;
}

/*
================
foreignReads

The recorded reads another writer could move: those outside the public
tree this build publishes into. The previous build read some of its own
outputs (published textures and meshes); this build rewrites them, so a
"changed during build" check over them fails whenever the outputs
change, as on the first build after a publishing change.
================
*/
function foreignReads( reads, outputPublicRoot ) {
	const own = path.resolve( outputPublicRoot ) + path.sep;
	const outside = ( read ) => !path.resolve( read.replace( LISTING_PREFIX, "" ) ).startsWith( own );
	return reads.filter( ( read ) => isNamedRead( read ) || outside( read ) );
}

/*
================
recordedReads

A shared record's dependency entries ({read}) resolved back to the
reads they name under this call's tree. A read a record kept from
before its reader ran untracked - a hearing sink (#5958), any file
under a run scratch folder, as the lens staging reads were, or a
settings document (a step keys settings by name, never by the whole
table: #5638) - is dropped: it was never an input, and its absolute
path is refused as a key part. The drop stales the record once,
never refuses it.
================
*/
function recordedReads( record ) {
	return (record?.references ?? [])
		.filter( ( reference ) =>
			typeof reference === "object" && reference !== null && typeof reference.read === "string"
		)
		.map( ( reference ) => resolveReadKey( reference.read ) )
		.filter( ( read ) => !isHearingSink( read ) && !isRunScratchFile( read ) && !isSettingsDocument( read ) );
}

/*
================
fingerprintPublicOutputs

Per-output stat fingerprints for a shared record's references: the
output's public path with its content hash, size and mtime as published.
================
*/
async function fingerprintPublicOutputs( publicPaths, root ) {
	const fingerprints = [];
	for ( const publicPath of [ ...new Set( publicPaths ) ].sort( compareText ) ) {
		const filePath = publishedFile( publicPath, root );
		let info;
		try {
			info = await stat( filePath );
		} catch ( error ) {
			// A named output that does not exist fails the action: a
			// record must never certify an output the publish did not
			// produce (the old size -1 fingerprint did exactly that).
			throw new Error( `Required shared output missing or unreadable: ${filePath}`, { cause: error } );
		}
		fingerprints.push( {
			path: publicPath,
			sha256: sha256Hex( await readFile( filePath ) ),
			size: info.size,
			mtimeMs: info.mtimeMs
		} );
	}
	return fingerprints;
}

/*
================
sharedRecordOutputsStand

Every output the shared record names still stands: its bytes hash to
the recorded content hash. Size is only a cheap reject; stat never
vouches, because a rewrite preserving size and mtime is corruption,
not a cache hit. A missing, unhashed or divergent output fails the
record.
================
*/
async function sharedRecordOutputsStand( record, root ) {
	for ( const reference of record.references ?? [] ) {
		if ( typeof reference !== "object" || reference === null ) {
			return false;
		}
		if ( typeof reference.path !== "string" ) {
			// A dependency entry ({read}), not a published output.
			continue;
		}
		if ( !/^[0-9a-f]{64}$/.test( reference.sha256 ?? "" ) ) {
			return false;
		}
		const filePath = publishedFile( reference.path, root );
		let info;
		try {
			info = await stat( filePath );
		} catch {
			return false;
		}
		if ( info.size !== reference.size ) {
			return false;
		}
		if ( (await outdoorFileDigest( filePath, info )) !== reference.sha256 ) {
			return false;
		}
	}
	return true;
}

/*
================
collectPublicPaths
================
*/
function collectPublicPaths( value, into = new Set() ) {
	if ( typeof value === "string" ) {
		if ( value.startsWith( "/assets/" ) ) {
			into.add( value );
		}
	} else if ( Array.isArray( value ) ) {
		for ( const entry of value ) {
			collectPublicPaths( entry, into );
		}
	} else if ( value && typeof value === "object" ) {
		for ( const entry of Object.values( value ) ) {
			collectPublicPaths( entry, into );
		}
	}
	return into;
}

/*
================
buildOutdoorSharedRenderResources

A transactional action like the regions: reuse needs a committed
record under this builder whose dependency digest - the content of
every sky/water source file the store can consume - still matches and
whose outputs still stand. Publish is atomic; the record commits only
after the published bytes verify.
================
*/
export async function buildOutdoorSharedRenderResources( options = {} ) {
	return withOutdoorPublicationLock(
		options,
		() => buildOutdoorSharedRenderResourcesUnlocked( options )
	);
}

async function buildOutdoorSharedRenderResourcesUnlocked( options ) {
	options = { ...options };
	options.builderHash ??= await outdoorBuilderHash();
	const outputPublicRoot = options.publicRoot ?? publicRoot;
	const recordsRoot = outdoorRecordsRoot( options.recordsRoot );
	const { sharedRenderPath } = sharedStorePaths( outputPublicRoot );
	const dependencyFiles = renderDependencyFiles();
	const record = readSharedRecord( recordsRoot, "render-assets" );
	const previousReads = recordedReads( record );
	const inputDigest = await contentDigestOfFileSet( [ ...dependencyFiles, ...previousReads ] );
	const foreign = [ ...dependencyFiles, ...foreignReads( previousReads, outputPublicRoot ) ];
	const foreignDigest = await contentDigestOfFileSet( foreign );
	if (
		!options.force && record && record.builderHash === options.builderHash &&
		record.inputDigest === inputDigest &&
		(await sharedRecordOutputsStand( record, outputPublicRoot )) &&
		(await exists( sharedRenderPath ))
	) {
		const existing = JSON.parse( await readFile( sharedRenderPath, "utf8" ) );
		validateSharedRenderResources( existing );
		await holdKeptToItsCode( {
			...storeProof( recordsRoot, record, options ),
			regenerate: () => assertKeptRenderStoreRegenerates( record )
		} );
		await claimKeptOutput( sharedRenderPath );
		return existing;
	}

	const { result: rendered, reads } = await trackReads( publishSharedRenderImages, { complete: true } );
	const shared = sharedRenderResources( rendered.sky, rendered.waterTextures );
	const bytes = Buffer.from( JSON.stringify( shared ), "utf8" );
	await publishBytesAtomically( sharedRenderPath, bytes );
	if ( sha256Hex( await readFile( sharedRenderPath ) ) !== sha256Hex( bytes ) ) {
		throw new Error( `Shared render resources at ${sharedRenderPath} do not hold the published bytes` );
	}
	const references = await fingerprintPublicOutputs(
		[ OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH, ...collectPublicPaths( shared ) ],
		outputPublicRoot
	);
	if (
		await contentDigestOfFileSet( foreign ) !== foreignDigest
	) {
		throw new Error( "Known render dependencies changed during build" );
	}
	// Commit the identity actually consumed (this build's tracked
	// reads), not the previous build's read set the check ran against.
	const built = {
		kind: "render-assets",
		builderHash: options.builderHash ?? "",
		inputDigest: await contentDigestOfFileSet( [ ...dependencyFiles, ...reads ] ),
		outputSha256: sha256Hex( bytes ),
		references: [
			...references,
			...[ ...reads ].sort( compareText ).map( ( read ) => ({
				read: portableReadKey( read )
			}) )
		]
	};
	commitSharedRecord( recordsRoot, built );
	await proveMade( storeProof( recordsRoot, built, options ) );
	return shared;
}

/*
================
publishSharedRenderImages

The sky and water textures the render store names, resolved and
published. With sharedRenderResources below, a seed of the outdoor
builder's identity (outdoorRegionLedger.mjs OUTDOOR_BYTE_CODE): the two
hold everything the render store's bytes come from, and no record or
lock.
================
*/
export async function publishSharedRenderImages() {
	const sky = resolveSkyTextures();
	const waterTextures = resolveWaterTextures();
	await settleAll( [ copyReferencedSkyImages( sky ), copyReferencedWaterImages( waterTextures ) ] );
	return { sky, waterTextures };
}

/*
================
sharedRenderResources

The shared render document, from the textures publishSharedRenderImages
resolved.
================
*/
export function sharedRenderResources( sky, waterTextures ) {
	return {
		format: SHARED_RENDER_FORMAT,
		version: SHARED_RENDER_VERSION,
		sky,
		water: {
			normalBlockCondition: {
				type: WATER_NORMAL_BLOCK_TYPE,
				nonzeroWaveType: true
			},
			normalFrameDurationMs: WATER_NORMAL_FRAME_DURATION_MS,
			normalFramePublicPaths: waterTextures.normalFramePublicPaths,
			reflectionBumpPublicPath: waterTextures.reflectionBumpPublicPath,
			specialTexturePublicPath: waterTextures.specialTexturePublicPath,
			waveTexturePublicPaths: waterTextures.waveTexturePublicPaths
		}
	};
}

/*
================
renderDependencyFiles

Every sky/water source file the render store can consume, as the
game reads ("game:<path>") the dependency digest folds: every file
of the tree's three texture folders.
================
*/
function renderDependencyFiles() {
	const tree = buildGameTree();
	const files = [];
	for ( const folder of RENDER_DEPENDENCY_FOLDERS ) {
		for ( const gamePath of tree.files( folder ) ) files.push( `${GAME_READ}${gamePath}` );
	}
	return files;
}

/*
================
assertOutdoorSharedStoresCurrent

The production gate for the shared stores: both records exist under
this builder, their dependency digests still describe the sources,
and every output they name still holds its committed bytes. Throws
naming the stale store; used before routing may publish.
================
*/
export async function assertOutdoorSharedStoresCurrent( options ) {
	return withOutdoorPublicationLock(
		options,
		() => assertSharedStoresCurrentUnlocked( options )
	);
}

async function assertSharedStoresCurrentUnlocked( options ) {
	const outputPublicRoot = options.publicRoot ?? publicRoot;
	const recordsRoot = outdoorRecordsRoot( options.recordsRoot );
	const builderHash = options.builderHash ?? (await outdoorBuilderHash());
	const render = readSharedRecord( recordsRoot, "render-assets" );
	const objects = readSharedRecord( recordsRoot, "object-index" );
	if ( !render || !objects || render.builderHash !== builderHash || objects.builderHash !== builderHash ) {
		throw new Error( "Outdoor shared stores have no current records under this builder" );
	}
	const renderReads = recordedReads( render );
	const renderDigest = await contentDigestOfFileSet(
		[ ...renderDependencyFiles(), ...renderReads ]
	);
	if ( render.inputDigest !== renderDigest || !(await sharedRecordOutputsStand( render, outputPublicRoot )) ) {
		throw new Error( "Outdoor shared render store is stale" );
	}
	const objectInfo = parseJmxMapObjectInfo(
		decodeJmxText( buildGameTree().read( OBJECT_INFO_GAME_PATH ) ),
		OBJECT_INFO_GAME_PATH
	);
	const usage = await collectOutdoorObjectUsage( options.sectors, {
		jobs: options.jobs,
		recordsRoot,
		builderHash,
		readOnly: true,
		// The builder's verified generation flows through when
		// the caller holds it (same action, same lock): those
		// sectors are not re-read or re-parsed for this gate.
		preparedSectorUsage: options.preparedSectorUsage ?? null
	} );
	const [uncatalogued] = uncataloguedObjectIds( objectInfo, usage );
	if ( uncatalogued !== undefined ) throw new Error( `Outdoor object ${uncatalogued} is missing from object.ifo` );
	const definitions = outdoorObjectDefinitions( objectInfo, usage );
	const objectReads = recordedReads( objects );
	const dependencyDigest = await contentDigestOfFileSet(
		[ `${GAME_READ}${OBJECT_INFO_GAME_PATH}`, ...objectReads ]
	);
	if (
		objects.inputDigest !==
			sha256Hex( Buffer.from( `${dependencyDigest}\0${objectUsageDigest( definitions )}`, "utf8" ) ) ||
		!(await sharedRecordOutputsStand( objects, outputPublicRoot ))
	) {
		throw new Error( "Outdoor shared object store is stale" );
	}
}

/*
================
uncataloguedObjectIds

The object ids the sectors place that object.ifo does not hold, in usage
order.
================
*/
function uncataloguedObjectIds( objectInfo, usage ) {
	return usage.objectIds.filter( ( objectId ) => !objectInfo.entriesById[String( objectId )] );
}

/*
================
buildOutdoorSharedObjectResources
================
*/
export async function buildOutdoorSharedObjectResources( options ) {
	return withOutdoorPublicationLock(
		options,
		() => buildOutdoorSharedObjectResourcesUnlocked( options )
	);
}

async function buildOutdoorSharedObjectResourcesUnlocked( options ) {
	options = { ...options };
	options.builderHash ??= await outdoorBuilderHash();
	// A test-injected resource builder must never contaminate
	// production action records: its commits live under a derived
	// builder identity no production run will ever present.
	const builderIdentity = options.buildObjectResources ?
		sha256Hex( Buffer.from( `${options.builderHash}:injected-object-resources`, "utf8" ) ) :
		options.builderHash;
	const outputPublicRoot = options.publicRoot ?? publicRoot;
	const recordsRoot = outdoorRecordsRoot( options.recordsRoot );
	const { objectIndexPath } = sharedStorePaths( outputPublicRoot );
	const objectInfo = parseJmxMapObjectInfo(
		decodeJmxText( buildGameTree().read( OBJECT_INFO_GAME_PATH ) ),
		OBJECT_INFO_GAME_PATH
	);
	const usage = await collectOutdoorObjectUsage( options.sectors, {
		jobs: options.jobs,
		recordsRoot,
		builderHash: options.builderHash
	} );
	const missingObjectIds = uncataloguedObjectIds( objectInfo, usage );
	if ( missingObjectIds.length > 0 ) {
		throw new Error(
			`Outdoor MAPO2 sectors reference missing object.ifo ids: ${missingObjectIds.join( ", " )}`
		);
	}

	const objectDefinitions = outdoorObjectDefinitions( objectInfo, usage );
	// Precise transitive dependencies: the object catalogue bytes, the
	// usage aggregate, and - from the previous build's tracked reads -
	// the content of every BSR/BMS/material/texture file the resource
	// builder actually read. A same-path geometry change moves a
	// content hash and rebuilds; existence alone never vouches.
	const usageDigest = objectUsageDigest( objectDefinitions );
	const previousRecord = readSharedRecord( recordsRoot, "object-index" );
	const previousReads = recordedReads( previousRecord );
	const objectInfoRead = `${GAME_READ}${OBJECT_INFO_GAME_PATH}`;
	const dependencyDigest = await contentDigestOfFileSet(
		[ objectInfoRead, ...previousReads ]
	);
	const inputDigest = sha256Hex( Buffer.from( `${dependencyDigest}\0${usageDigest}`, "utf8" ) );
	const foreign = [ objectInfoRead, ...foreignReads( previousReads, outputPublicRoot ) ];
	const foreignDigest = await contentDigestOfFileSet( foreign );
	if (
		!options.force && previousRecord && previousRecord.builderHash === builderIdentity &&
		previousRecord.inputDigest === inputDigest &&
		(await sharedRecordOutputsStand( previousRecord, outputPublicRoot )) &&
		(await exists( objectIndexPath ))
	) {
		const index = JSON.parse( await readFile( objectIndexPath, "utf8" ) );
		validateObjectResourceIndex( index );
		if ( outdoorObjectIndexMatchesDefinitions( index, objectDefinitions ) ) {
			await holdKeptObjectStore( {
				recordsRoot,
				record: previousRecord,
				index,
				options,
				objectDefinitions,
				usage
			} );
			await claimKeptOutput( objectIndexPath );
			return {
				index,
				collisionResources: collisionResourcesFromIndex( index ),
				sectorUsage: usage.sectorUsage
			};
		}
	}
	// Tracked reads: the exact files this build consumes become the
	// next build's dependency set. The resource builder is injectable
	// so isolated tests drive the store without retail object data
	// (the same seam copyReferencedSkyImages takes for its lens build).
	const buildObjectResources = options.buildObjectResources ?? buildTitleSectorObjectResources;
	const { result: resources, reads } = await trackReads(
		() => buildObjectResources( outdoorObjectResourceRequest( options, objectDefinitions, usage ) ),
		{ complete: true }
	);

	const meshes = resources.meshes;
	const collisionMeshes = [];
	const meshFiles = [];
	for ( let index = 0; index < meshes.length; index += 1 ) {
		const mesh = meshes[index];
		const { sha256, publicPath, published } = objectMeshPublication( mesh );
		const outputPath = publishedFile( publicPath, outputPublicRoot );
		// Content-addressed: the file's name is the hash of the newline
		// form, and the disk holds the gzip of publishedJson's
		// newline-less form, with no raw copy beside it (#5038). An
		// existing file is verified byte-for-byte against that published
		// form - never accepted by existence - and corrupt bytes are
		// repaired by rewriting. Identical bytes are left alone, so
		// their mtimes and pack hashes stay fresh.
		await retireRawJson( outputPath );
		if (
			options.force || !(await exists( outputPath )) ||
			!(await readFile( outputPath )).equals( published )
		) {
			await writeIntoPublicTree( outputPath, published );
		} else claimPublicFile( outputPath, published );
		if ( !(await readFile( outputPath )).equals( published ) ) {
			throw new Error( `Mesh output does not hold its published bytes: ${outputPath}` );
		}

		meshFiles.push( objectMeshFileRow( mesh, publicPath, sha256 ) );
		collisionMeshes.push( objectCollisionMesh( mesh ) );
		// Deliberate memory release once the mesh is serialized; the JSDoc cast keeps the
		// array's element type intact for the reads above (the loop never revisits an index).
		meshes[index] = /** @type {any} */ (undefined);
	}

	const index = objectResourceIndex( resources, meshFiles );
	// Atomic rename, as the shared render store: a kill mid-publish
	// leaves the previous index whole; no record commits for bytes that
	// were never laid down whole.
	const indexBytes = Buffer.from( JSON.stringify( index ), "utf8" );
	await publishBytesAtomically( objectIndexPath, indexBytes );
	if ( sha256Hex( await readFile( objectIndexPath ) ) !== sha256Hex( indexBytes ) ) {
		throw new Error( `Outdoor object index at ${objectIndexPath} does not hold the published bytes` );
	}
	// The record commits only now: outputs fingerprinted as published
	// (the index plus every content-addressed mesh file), dependencies
	// recorded as the exact reads this build performed.
	// Every transitive output the index names - its mesh files and the
	// material/texture outputs the resource build published - is
	// fingerprinted into the record, so the reuse gate verifies all of
	// them, not just the index file itself.
	const outputFingerprints = await fingerprintPublicOutputs(
		[
			OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH,
			...meshFiles.map( ( mesh ) => mesh.publicPath ),
			...collectPublicPaths( index )
		],
		outputPublicRoot
	);
	const readFingerprints = [ ...reads ].sort( compareText ).map( ( read ) => ({
		read: portableReadKey( read )
	}) );
	if (
		await contentDigestOfFileSet( foreign ) !== foreignDigest
	) {
		throw new Error( "Known object dependencies changed during build" );
	}
	// Commit the identity actually consumed (this build's tracked
	// reads), not the previous build's read set the check ran against:
	// the next build compares its check digest against this one.
	const consumedDigest = await contentDigestOfFileSet( [ objectInfoRead, ...reads ] );
	const built = {
		kind: "object-index",
		builderHash: builderIdentity,
		inputDigest: sha256Hex( Buffer.from( `${consumedDigest}\0${usageDigest}`, "utf8" ) ),
		outputSha256: sha256Hex( indexBytes ),
		references: [ ...outputFingerprints, ...readFingerprints ]
	};
	commitSharedRecord( recordsRoot, built );
	await proveMade( storeProof( recordsRoot, built, options ) );

	return {
		index,
		collisionResources: builtCollisionResources( resources, collisionMeshes ),
		sectorUsage: usage.sectorUsage
	};
}

// ============================================================================
//
// The object store's byte code: what its index and mesh files are a
// function of. Each is a seed of the outdoor builder's identity
// (outdoorRegionLedger.mjs OUTDOOR_BYTE_CODE), so none holds a record, a
// claim or a lock; the store's transaction around them may change
// without rebuilding anything.
//
// ============================================================================

/*
================
outdoorObjectDefinitions

The catalogue rows of the objects the outdoor sectors place, in usage
order, with how often each is placed.
================
*/
export function outdoorObjectDefinitions( objectInfo, usage ) {
	return usage.objectIds.map( ( objectId ) => {
		const entry = objectInfo.entriesById[String( objectId )];
		return {
			objectId,
			flags: entry.flags,
			sourcePath: entry.sourcePath,
			placementCount: usage.placementCountsByObjectId.get( objectId )
		};
	} );
}

/*
================
outdoorObjectResourceRequest

What the resource builder is asked for: every object the outdoor sectors
place, with no placements of its own.
================
*/
export function outdoorObjectResourceRequest( options, objectDefinitions, usage ) {
	return {
		area: OUTDOOR_WORLD_AREA,
		objectDefinitions,
		placements: [],
		placementCountsByObjectId: usage.placementCountsByObjectId
	};
}

/*
================
objectMeshPublication

One mesh's content-addressed file: its name is the hash of the wrapper's
newline form, and its published bytes are the gzip of publishedJson's
newline-less form, with no raw copy beside it (#5038).
================
*/
export function objectMeshPublication( mesh ) {
	const wrapper = {
		format: OBJECT_MESH_FORMAT,
		version: OBJECT_MESH_VERSION,
		mesh
	};
	const bytes = Buffer.from( `${JSON.stringify( wrapper )}\n`, "utf8" );
	const sha256 = sha256Hex( bytes );
	return {
		sha256,
		publicPath: `${OUTDOOR_WORLD_OBJECT_MESH_ROOT_PUBLIC_PATH}/${sha256}.json`,
		published: publishedGzipJson( publishedJson( bytes ) )
	};
}

/*
================
objectMeshFileRow

A mesh's row in the object index.
================
*/
export function objectMeshFileRow( mesh, publicPath, sha256 ) {
	return {
		sourcePath: mesh.sourcePath,
		publicPath,
		sha256,
		byteLength: mesh.byteLength,
		vertexCount: mesh.vertexCount,
		triangleCount: mesh.triangleCount,
		bounds: mesh.bounds
	};
}

/*
================
objectCollisionMesh

What the region bundles keep of a mesh: its source and bounds.
================
*/
export function objectCollisionMesh( mesh ) {
	return {
		sourcePath: mesh.sourcePath,
		bounds: mesh.bounds
	};
}

/*
================
builtCollisionResources

The collision resources of a store just built: what
collisionResourcesFromIndex gives back from its index later.
================
*/
export function builtCollisionResources( resources, collisionMeshes ) {
	return {
		...resources,
		meshes: collisionMeshes
	};
}

/*
================
objectResourceIndex

The object index document. Placement counts are world usage, not a
property of the shared object resources (no client reads them): an
index that carried them republished, and an identity that hashed them
rebuilt, every mesh and material whenever one sector added or moved a
placement.
================
*/
export function objectResourceIndex( resources, meshFiles ) {
	const { meshes: _discardedMeshes, ...resourceIndexFields } = resources;
	return {
		...resourceIndexFields,
		bsr: resourceIndexFields.bsr.map( withoutPlacementCount ),
		format: OBJECT_INDEX_FORMAT,
		version: OBJECT_INDEX_VERSION,
		meshFiles
	};
}

// ============================================================================
//
// The stores' byte code held to its claim. A kept store is reused because
// its record names this builder hash; the hash covers what
// OUTDOOR_BYTE_CODE reaches (outdoorRegionLedger.mjs), a list people
// maintain. A byte-deciding function left out of it would keep every
// record and ship stale files without a word, so a kept store is made
// again in part and compared, once for each program and record
// (outdoorRegenerationProof.mjs).
//
// ============================================================================

/*
================
storeProof

What a shared store's record says of its output, as its regeneration
proof is keyed (outdoorRegenerationProof.mjs). options.programHash is a
test's own program.
================
*/
function storeProof( recordsRoot, record, options ) {
	return {
		recordsRoot,
		kind: record.kind,
		parts: [ record.kind, record.builderHash, record.inputDigest, record.outputSha256 ],
		programHash: options.programHash
	};
}

/*
================
holdKeptObjectStore

The kept object store held to its code, unless its proof stands. An
injected resource builder is a test's: its bytes are not the production
byte code's to vouch for. kept is { recordsRoot, record, index, options,
objectDefinitions, usage }.
================
*/
async function holdKeptObjectStore( kept ) {
	const { recordsRoot, record, index, options, objectDefinitions, usage } = kept;
	if ( options.buildObjectResources ) return;
	await holdKeptToItsCode( {
		...storeProof( recordsRoot, record, options ),
		regenerate: () => assertKeptObjectStoreRegenerates( index, options, objectDefinitions, usage )
	} );
}

/*
================
assertKeptRenderStoreRegenerates

The render document made again from the sources must hash to the kept
record. It is one small document, so it is compared whole.
================
*/
async function assertKeptRenderStoreRegenerates( record ) {
	const { sky, waterTextures } = await publishSharedRenderImages();
	const bytes = Buffer.from( JSON.stringify( sharedRenderResources( sky, waterTextures ) ), "utf8" );
	if ( sha256Hex( bytes ) === record.outputSha256 ) return;
	throw new Error(
		`${OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH}: the kept render store is not what this code generates. ` +
			byteCodeDriftAdvice()
	);
}

/*
================
assertKeptObjectStoreRegenerates

BYTE_CODE_SAMPLE_OBJECTS objects, at even steps through the usage order,
are converted again; every mesh they yield must be the mesh file the
kept index names for that source.
================
*/
async function assertKeptObjectStoreRegenerates( index, options, objectDefinitions, usage ) {
	const count = Math.min( BYTE_CODE_SAMPLE_OBJECTS, objectDefinitions.length );
	const sample = Array.from(
		{ length: count },
		( _, step ) => objectDefinitions[Math.floor( step * objectDefinitions.length / count )]
	);
	const resources = await buildTitleSectorObjectResources( outdoorObjectResourceRequest( options, sample, usage ) );
	const kept = new Map( index.meshFiles.map( ( row ) => [ normalizeAssetPath( row.sourcePath ), row.sha256 ] ) );
	for ( const mesh of resources.meshes ) {
		if ( objectMeshPublication( mesh ).sha256 === kept.get( normalizeAssetPath( mesh.sourcePath ) ) ) continue;
		throw new Error(
			`${mesh.sourcePath}: the kept object store's mesh is not what this code generates. ` +
				byteCodeDriftAdvice()
		);
	}
}

/*
================
byteCodeDriftAdvice
================
*/
function byteCodeDriftAdvice() {
	return "Something that decides the store's bytes changed outside the builder's byte code: name it in " +
		"OUTDOOR_BYTE_CODE (outdoorRegionLedger.mjs), which rebuilds the outdoor world under the new identity.";
}

/*
================
outdoorObjectIndexMatchesDefinitions

A retained resource index must describe every currently used object, with
the same catalog identity. Added regions can introduce objects without
changing any builder code or the existing index's shape. A placement
count is not compared: more or fewer copies of an object change no
shared resource.
================
*/
export function outdoorObjectIndexMatchesDefinitions( index, definitions ) {
	const resources = new Map( index.bsr.map( ( resource ) => [ resource.objectId, resource ] ) );
	// The same count both ways: an index that still holds the objects of sectors
	// since removed is as stale as one missing a new object.
	return resources.size === index.bsr.length && resources.size === definitions.length &&
		definitions.every( ( definition ) => {
			const resource = resources.get( definition.objectId );
			return resource !== undefined && resource.objectFlags === definition.flags &&
				normalizeAssetPath( resource.sourcePath ) === normalizeAssetPath( definition.sourcePath );
		} );
}

/*
================
collectOutdoorObjectUsage

Per-sector usage comes from the producer manifests already in the
store - the sector-usage rows and the usage aggregate - not from
rescanning the extraction. A sector's .o2 is read only when no
witness covers it (a prepared usage handed over by this action's
builder, a caller-held content hash, a usage row, or the stored
aggregate's recorded hash for that sector), and parsed only when
its content hash or the builder (its parser) moved; rows load one
sector at a time by indexed query, never as a whole-table scan.

The aggregate is maintained by transactional delta
(commitSectorUsageDelta) under one rule: only contributions that
belong to the previous aggregate are ever subtracted. A sector
belongs exactly when the aggregate's sectorHashes name it, and its
old pairs count only while its usage row verifies against that
recorded hash (signature "<builder>:<recorded hash>"). A sector
that was removed and returns was not in the previous aggregate,
so nothing is subtracted for it - its pairs are simply added. Any
inconsistency - an aggregate claiming a sector whose row is gone
or does not verify - reconstructs the aggregate from the verified
usage established in this pass rather than adjusting a lie.
================
*/
export async function collectOutdoorObjectUsage( sectors, options ) {
	// The cache always applies: the records root resolves to the
	// default store when the caller names none (the old truthiness
	// gate silently disabled the cache for exactly the default root).
	const recordsRoot = outdoorRecordsRoot( options.recordsRoot );
	const builderHash = options.builderHash ?? "";
	const storedAggregate = readObjectUsageAggregate( recordsRoot );
	const aggregateUsable = Boolean(
		storedAggregate && storedAggregate.builderHash === builderHash &&
			Array.isArray( storedAggregate.counts ) && storedAggregate.sectorHashes
	);
	let aggregateInconsistent = false;
	const established = new Map();
	const signatureFor = ( contentHash ) => `${builderHash}:${contentHash}`;

	await mapWithConcurrency( sectors, options.jobs, async ( sector ) => {
		const id = String( sector.id );
		const prepared = options.preparedSectorUsage?.get( id );
		if ( prepared && Array.isArray( prepared.ids ) ) {
			established.set( id, { contentHash: prepared.contentHash, ids: prepared.ids } );
			return;
		}
		const o2GamePath = `Map/${sector.sectorY}/${sector.sectorX}.o2`;
		let contentHash = prepared?.contentHash ?? options.knownO2Hashes?.get( id ) ?? null;
		let bytes = null;
		if ( !contentHash ) {
			bytes = buildGameTree().read( o2GamePath );
			contentHash = sha256Hex( bytes );
		}
		// A sector the aggregate already covers at exactly this hash
		// is unchanged: its pairs come from its row (one indexed
		// query), and the row must verify against the recorded hash -
		// an aggregate claiming a sector whose row does not verify
		// is inconsistent and is reconstructed below.
		if ( aggregateUsable && storedAggregate.sectorHashes[id] === contentHash ) {
			const row = readSectorUsage( recordsRoot, id );
			if ( row && row.signature === signatureFor( contentHash ) ) {
				established.set( id, { contentHash, ids: row.ids, rowSignature: row.signature } );
				return;
			}
			aggregateInconsistent = true;
		}
		const row = readSectorUsage( recordsRoot, id );
		if ( row && row.signature === signatureFor( contentHash ) ) {
			established.set( id, { contentHash, ids: row.ids, rowSignature: row.signature } );
			return;
		}
		if ( !bytes ) {
			bytes = buildGameTree().read( o2GamePath );
			contentHash = sha256Hex( bytes );
			if ( row && row.signature === signatureFor( contentHash ) ) {
				established.set( id, { contentHash, ids: row.ids, rowSignature: row.signature } );
				return;
			}
		}
		const placements = parseJmxMapObjectPlacementO2( bytes, o2GamePath );
		const counts = new Map();
		for ( const placement of placements.placements ) {
			counts.set( placement.objectId, (counts.get( placement.objectId ) ?? 0) + 1 );
		}
		established.set( id, {
			contentHash,
			ids: [ ...counts ].sort( ( left, right ) => left[0] - right[0] ),
			rowSignature: row ? row.signature : null,
			oldIds: row ? row.ids : null
		} );
	} );

	const applyPairs = ( counts, pairs, sign ) => {
		for ( const [objectId, count] of pairs ) {
			const next = (counts.get( objectId ) ?? 0) + sign * count;
			if ( next > 0 ) counts.set( objectId, next );
			else counts.delete( objectId );
		}
	};
	// The verified old pairs of a sector that belonged to the stored
	// aggregate, or null when they cannot be verified against its
	// recorded hash.
	const verifiedOldPairs = ( id, entry ) => {
		const recorded = storedAggregate.sectorHashes[id];
		if ( recorded === undefined ) return undefined;
		if ( entry && entry.oldIds && entry.rowSignature === signatureFor( recorded ) ) {
			return entry.oldIds;
		}
		const row = readSectorUsage( recordsRoot, id );
		return row && row.signature === signatureFor( recorded ) ? row.ids : null;
	};

	let placementCountsByObjectId = null;
	if ( aggregateUsable && !aggregateInconsistent ) {
		const counts = new Map( storedAggregate.counts );
		for ( const [id, usage] of established ) {
			if ( storedAggregate.sectorHashes[id] === usage.contentHash ) continue;
			const oldPairs = verifiedOldPairs( id, usage );
			if ( oldPairs === null ) {
				aggregateInconsistent = true;
				break;
			}
			if ( oldPairs ) applyPairs( counts, oldPairs, -1 );
			applyPairs( counts, usage.ids, 1 );
		}
		if ( !aggregateInconsistent ) {
			for ( const id of Object.keys( storedAggregate.sectorHashes ) ) {
				if ( established.has( id ) ) continue;
				const oldPairs = verifiedOldPairs( id, null );
				if ( oldPairs === null ) {
					aggregateInconsistent = true;
					break;
				}
				if ( oldPairs ) applyPairs( counts, oldPairs, -1 );
			}
		}
		if ( !aggregateInconsistent ) placementCountsByObjectId = counts;
	}
	if ( !placementCountsByObjectId ) {
		// Reconstruction: the aggregate is absent, speaks for another
		// builder, or proved inconsistent - the counts are summed
		// from the verified usage this pass established, and what
		// commits below replaces the aggregate wholesale.
		placementCountsByObjectId = new Map();
		for ( const usage of established.values() ) {
			applyPairs( placementCountsByObjectId, usage.ids, 1 );
		}
	}

	const sectorUsage = new Map(
		[ ...established ].map( ( [id, usage] ) => [ id, { contentHash: usage.contentHash, ids: usage.ids } ] )
	);
	if ( !options.readOnly ) {
		const changedRows = [];
		for ( const [id, usage] of established ) {
			const signature = signatureFor( usage.contentHash );
			const rowSignature = usage.rowSignature ??
				readSectorUsage( recordsRoot, id )?.signature ?? null;
			if ( rowSignature !== signature ) {
				changedRows.push( [ id, { signature, ids: usage.ids } ] );
			}
		}
		const nextAggregate = {
			builderHash,
			counts: [ ...placementCountsByObjectId ].sort( ( left, right ) => left[0] - right[0] ),
			sectorHashes: canonicalSectorHashes(
				[ ...established ].map( ( [id, usage] ) => [ id, usage.contentHash ] )
			)
		};
		// A no-op build commits nothing: no rows changed and the
		// aggregate already says exactly this.
		const aggregateStands = aggregateUsable && !aggregateInconsistent &&
			JSON.stringify( storedAggregate.counts ) === JSON.stringify( nextAggregate.counts ) &&
			sameSectorHashes( storedAggregate.sectorHashes, nextAggregate.sectorHashes );
		if ( changedRows.length > 0 || !aggregateStands ) {
			commitSectorUsageDelta( recordsRoot, changedRows, nextAggregate );
		}
	}

	return {
		objectIds: [ ...placementCountsByObjectId.keys() ].sort( ( left, right ) => left - right ),
		placementCountsByObjectId,
		sectorUsage
	};
}

/*
================
canonicalSectorHashes

The aggregate's sector -> hash record with its keys in id order.
Sectors are established concurrently, so insertion order is the
order jobs finished in; the record is written in one order so the
stored text of an unchanged aggregate never differs.
================
*/
function canonicalSectorHashes( pairs ) {
	return Object.fromEntries( [ ...pairs ].sort( ( left, right ) => compareSectorIds( left[0], right[0] ) ) );
}

/*
================
compareSectorIds
================
*/
function compareSectorIds( left, right ) {
	return left < right ? -1 : left > right ? 1 : 0;
}

/*
================
sameSectorHashes

Two sector -> hash records are the same when they name the same
sectors at the same hashes, whatever order their keys were written
in (an aggregate patched by the region ledger appends its keys).
================
*/
function sameSectorHashes( left, right ) {
	const leftIds = Object.keys( left );
	if ( leftIds.length !== Object.keys( right ).length ) return false;
	for ( const id of leftIds ) {
		if ( !Object.hasOwn( right, id ) || right[id] !== left[id] ) return false;
	}
	return true;
}

/*
================
objectUsageDigest

The identity of the used object set: every definition's id, flags and
source, in id order. Placement counts are left out, as the region
ledger leaves them out of a region's shared dependencies: a count is
world usage, and the shared object resources do not depend on it.
================
*/
function objectUsageDigest( definitions ) {
	return sha256Hex( Buffer.from(
		JSON.stringify( definitions.map( ( definition ) => [
			definition.objectId,
			definition.flags,
			definition.sourcePath
		] ) ),
		"utf8"
	) );
}

/*
================
withoutPlacementCount

A BSR index row without its placement count, at every depth (a
compound's branches carry one each).
================
*/
function withoutPlacementCount( resource ) {
	const { placementCount: _count, ...rest } = resource;
	if ( Array.isArray( rest.branches ) ) {
		rest.branches = rest.branches.map( withoutPlacementCount );
	}
	return rest;
}

/*
================
collisionResourcesFromIndex

The collision resources a kept index stands for: what a fresh build
hands the region bundles, rebuilt from the published index. A seed of
the builder's identity, as the region bundles embed it.
================
*/
export function collisionResourcesFromIndex( index ) {
	return {
		...index,
		format: COLLISION_RESOURCES_FORMAT,
		meshes: index.meshFiles.map( objectCollisionMesh )
	};
}

/*
================
validateSharedRenderResources
================
*/
function validateSharedRenderResources( resources ) {
	if (
		resources?.format !== SHARED_RENDER_FORMAT ||
		!resources.sky ||
		!resources.water
	) {
		throw new Error( `${OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH} has an invalid format` );
	}
}

/*
================
validateObjectResourceIndex
================
*/
function validateObjectResourceIndex( index ) {
	if (
		index?.format !== OBJECT_INDEX_FORMAT ||
		!Array.isArray( index.bsr ) ||
		!Array.isArray( index.materialSets ) ||
		!Array.isArray( index.meshFiles ) ||
		index.meshFiles.some(
			( mesh ) =>
				typeof mesh.sourcePath !== "string" ||
				typeof mesh.publicPath !== "string" ||
				!/^[0-9a-f]{64}$/.test( mesh.sha256 ?? "" ) ||
				!Object.hasOwn( mesh, "bounds" )
		)
	) {
		throw new Error( `${OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH} has an invalid format` );
	}
}
