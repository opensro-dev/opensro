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
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { compareText } from "../shared/textOrder.mjs";
import { normalizeAssetPath, publicPathToFile } from "../shared/assetPaths.mjs";
import { mapWithConcurrency, settleAll } from "../shared/asyncUtils.mjs";
import { trackReads } from "../graph/reads.mjs";
import { sha256Hex } from "../shared/hash.mjs";
import { claimKeptOutput, claimPublicFile } from "../shared/publicationLedger.mjs";
import { writeIntoPublicTree } from "../shared/publicWrite.mjs";
import {
	commitSectorUsageDelta,
	commitSharedRecord,
	outdoorBuilderHash,
	outdoorRecordsRoot,
	readAllSectorUsage,
	readObjectUsageAggregate,
	readSharedRecord,
	withOutdoorPublicationLock
} from "./outdoorRegionLedger.mjs";
import {
	OUTDOOR_WORLD_AREA,
	OUTDOOR_WORLD_OBJECT_INDEX_PUBLIC_PATH,
	OUTDOOR_WORLD_SHARED_RENDER_PUBLIC_PATH,
	WATER_NORMAL_FRAME_DURATION_MS
} from "./constants.mjs";
import { copyReferencedSkyImages, resolveSkyTextures } from "./assets/copySkyImages.mjs";
import { copyReferencedWaterImages, resolveWaterTextures } from "./assets/copyWaterImages.mjs";
import { exists, publishedJson } from "./io.mjs";
import { publishBytesAtomically } from "../shared/atomicPublish.mjs";
import { parseJmxMapObjectPlacementO2, readJmxMapObjectInfo } from "./jmx/index.mjs";
import { buildTitleSectorObjectResources } from "./objects/buildTitleSectorObjectResources.mjs";
import { extractedRoot, generatedRoot, publicRoot } from "./paths.mjs";

export const OUTDOOR_WORLD_OBJECT_MESH_ROOT_PUBLIC_PATH = "/assets/world/outdoor/object-meshes";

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
listFilesRecursive
================
*/
async function listFilesRecursive( directory ) {
	const files = [];
	const entries = await readdir( directory, { withFileTypes: true } ).catch( () => [] );
	for ( const entry of entries ) {
		const entryPath = path.join( directory, entry.name );
		if ( entry.isDirectory() ) {
			files.push( ...(await listFilesRecursive( entryPath )) );
		} else if ( entry.isFile() ) {
			files.push( entryPath );
		}
	}
	return files;
}

/*
================
contentDigestOfFileSet

SHA-256 over the sorted (path, content-hash) pairs of a file set: any
content change at the same path, addition or removal moves the digest.
"list:<dir>" entries (from a tracked-reads scope) fold the directory's
entry names in, so a file appearing in a listed directory counts too.
================
*/
export async function contentDigestOfFileSet( filePaths, keyBase = null ) {
	const hash = createHash( "sha256" );
	const entries = [ ...new Set( filePaths ) ].sort( compareText );
	for ( const entry of entries ) {
		if ( entry.startsWith( "list:" ) ) {
			const names = await readdir( entry.slice( 5 ) ).catch( () => [] );
			hash.update(
				`list\0${portableReadKey( entry.slice( 5 ), keyBase )}\0${names.sort( compareText ).join( "\0" )}\n`
			);
			continue;
		}
		let digest = "missing";
		try {
			digest = sha256Hex( await readFile( entry ) );
		} catch ( error ) {
			// Absence is a digestible fact; a permission or I/O failure
			// is not "missing" and must not be folded into an identity.
			if ( error.code !== "ENOENT" ) throw error;
		}
		hash.update( `${portableReadKey( entry, keyBase )}\0${digest}\n` );
	}
	return hash.digest( "hex" );
}

/*
================
portableReadKey / resolveReadKey

A tracked read's identity relative to the tree that produced it:
"extracted:<rel>" (the caller's extracted root) or "generated:<rel>"
(forward slashes), so a checkout relocation produces the same
dependency identity. A path under neither root keeps its absolute form.
================
*/
function portableReadKey( file, keyBase = null ) {
	// A directory listing keeps its prefix through the encoding: the
	// directory it names is what relocates, the "list:" is not a path.
	if ( file.startsWith( "list:" ) ) {
		return `list:${portableReadKey( file.slice( 5 ), keyBase )}`;
	}
	const bases = [
		...(keyBase ? [ [ "extracted", keyBase ] ] : []),
		[ "generated", generatedRoot ]
	];
	for ( const [name, root] of bases ) {
		const relative = path.relative( root, file );
		if ( relative && !relative.startsWith( ".." ) && !path.isAbsolute( relative ) ) {
			return `${name}:${relative.split( path.sep ).join( "/" )}`;
		}
	}
	return file;
}

function resolveReadKey( key, keyBase = null ) {
	if ( key.startsWith( "list:" ) ) {
		return `list:${resolveReadKey( key.slice( 5 ), keyBase )}`;
	}
	const match = /^(extracted|generated):(.+)$/.exec( key );
	if ( !match ) return key;
	if ( match[1] === "generated" ) {
		return path.join( generatedRoot, ...match[2].split( "/" ) );
	}
	return path.join( keyBase ?? extractedRoot, ...match[2].split( "/" ) );
}

/*
================
recordedReads

A shared record's dependency entries ({read}) resolved back to the
files they name under this call's roots.
================
*/
function recordedReads( record, keyBase = null ) {
	return (record?.references ?? [])
		.filter( ( reference ) =>
			typeof reference === "object" && reference !== null && typeof reference.read === "string"
		)
		.map( ( reference ) => resolveReadKey( reference.read, keyBase ) );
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
		const filePath = publicPathToFile( publicPath, root );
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
		const filePath = publicPathToFile( reference.path, root );
		let info;
		try {
			info = await stat( filePath );
		} catch {
			return false;
		}
		if ( info.size !== reference.size ) {
			return false;
		}
		if ( sha256Hex( await readFile( filePath ) ) !== reference.sha256 ) {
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
	return withOutdoorPublicationLock( options, () => buildOutdoorSharedRenderResourcesUnlocked( options ) );
}

async function buildOutdoorSharedRenderResourcesUnlocked( options ) {
	options = { ...options, extractedRoot: options.extractedRoot ?? extractedRoot };
	options.builderHash ??= await outdoorBuilderHash( options.extractedRoot );
	const outputPublicRoot = options.publicRoot ?? publicRoot;
	const recordsRoot = outdoorRecordsRoot( options.recordsRoot );
	const { sharedRenderPath } = sharedStorePaths( outputPublicRoot );
	const dependencyFiles = await renderDependencyFiles( options.extractedRoot ?? extractedRoot );
	const record = readSharedRecord( recordsRoot, "render-assets" );
	const previousReads = recordedReads( record, options.extractedRoot );
	const inputDigest = await contentDigestOfFileSet( [ ...dependencyFiles, ...previousReads ], options.extractedRoot );
	if (
		!options.force && record && record.builderHash === options.builderHash &&
		record.inputDigest === inputDigest &&
		(await sharedRecordOutputsStand( record, outputPublicRoot )) &&
		(await exists( sharedRenderPath ))
	) {
		const existing = JSON.parse( await readFile( sharedRenderPath, "utf8" ) );
		validateSharedRenderResources( existing );
		await claimKeptOutput( sharedRenderPath );
		return existing;
	}

	const { result: rendered, reads } = await trackReads( async () => {
		const sky = resolveSkyTextures();
		const waterTextures = resolveWaterTextures();
		await settleAll( [ copyReferencedSkyImages( sky ), copyReferencedWaterImages( waterTextures ) ] );
		return { sky, waterTextures };
	}, { complete: true } );
	const { sky, waterTextures } = rendered;
	const shared = {
		format: "sro-world-shared-render-resources",
		version: 1,
		sky,
		water: {
			normalBlockCondition: {
				type: 0,
				nonzeroWaveType: true
			},
			normalFrameDurationMs: WATER_NORMAL_FRAME_DURATION_MS,
			normalFramePublicPaths: waterTextures.normalFramePublicPaths,
			reflectionBumpPublicPath: waterTextures.reflectionBumpPublicPath,
			specialTexturePublicPath: waterTextures.specialTexturePublicPath,
			waveTexturePublicPaths: waterTextures.waveTexturePublicPaths
		}
	};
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
		await contentDigestOfFileSet( [ ...dependencyFiles, ...previousReads ], options.extractedRoot ) !== inputDigest
	) {
		throw new Error( "Known render dependencies changed during build" );
	}
	// Commit the identity actually consumed (this build's tracked
	// reads), not the previous build's read set the check ran against.
	commitSharedRecord( recordsRoot, {
		kind: "render-assets",
		builderHash: options.builderHash ?? "",
		inputDigest: await contentDigestOfFileSet( [ ...dependencyFiles, ...reads ], options.extractedRoot ),
		outputSha256: sha256Hex( bytes ),
		references: [
			...references,
			...[ ...reads ].sort( compareText ).map( ( read ) => ({
				read: portableReadKey( read, options.extractedRoot )
			}) )
		]
	} );
	return shared;
}

/*
================
renderDependencyFiles

Every sky/water source file the render store can consume, under the
extracted tree's three texture directories.
================
*/
async function renderDependencyFiles( sourceRoot ) {
	const files = [];
	for ( const directory of [ "weather", "skybox", "water" ] ) {
		files.push( ...(await listFilesRecursive( path.join( sourceRoot, "Map_extracted", directory ) )) );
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
	return withOutdoorPublicationLock( options, async () => {
		const sourceRoot = options.extractedRoot ?? extractedRoot;
		const outputPublicRoot = options.publicRoot ?? publicRoot;
		const recordsRoot = outdoorRecordsRoot( options.recordsRoot );
		const builderHash = options.builderHash ?? (await outdoorBuilderHash( sourceRoot ));
		const render = readSharedRecord( recordsRoot, "render-assets" );
		const objects = readSharedRecord( recordsRoot, "object-index" );
		if ( !render || !objects || render.builderHash !== builderHash || objects.builderHash !== builderHash ) {
			throw new Error( "Outdoor shared stores have no current records under this builder" );
		}
		const renderReads = recordedReads( render, sourceRoot );
		const renderDigest = await contentDigestOfFileSet(
			[ ...(await renderDependencyFiles( sourceRoot )), ...renderReads ],
			sourceRoot
		);
		if ( render.inputDigest !== renderDigest || !(await sharedRecordOutputsStand( render, outputPublicRoot )) ) {
			throw new Error( "Outdoor shared render store is stale" );
		}
		const objectInfoPath = path.join( sourceRoot, "Map_extracted", "object.ifo" );
		const objectInfo = await readJmxMapObjectInfo( objectInfoPath );
		const usage = await collectOutdoorObjectUsage( options.sectors, {
			extractedRoot: sourceRoot,
			jobs: options.jobs,
			recordsRoot,
			builderHash,
			readOnly: true,
			// The builder's verified generation flows through when
			// the caller holds it (same action, same lock): those
			// sectors are not re-read or re-parsed for this gate.
			preparedSectorUsage: options.preparedSectorUsage ?? null
		} );
		const definitions = usage.objectIds.map( ( objectId ) => {
			const entry = objectInfo.entriesById[String( objectId )];
			if ( !entry ) {
				throw new Error( `Outdoor object ${objectId} is missing from object.ifo` );
			}
			return {
				objectId,
				flags: entry.flags,
				sourcePath: entry.sourcePath,
				placementCount: usage.placementCountsByObjectId.get( objectId )
			};
		} );
		const objectReads = recordedReads( objects, sourceRoot );
		const dependencyDigest = await contentDigestOfFileSet( [ objectInfoPath, ...objectReads ], sourceRoot );
		if (
			objects.inputDigest !==
				sha256Hex( Buffer.from( `${dependencyDigest}\0${objectUsageDigest( definitions )}`, "utf8" ) ) ||
			!(await sharedRecordOutputsStand( objects, outputPublicRoot ))
		) {
			throw new Error( "Outdoor shared object store is stale" );
		}
	} );
}

/*
================
buildOutdoorSharedObjectResources
================
*/
export async function buildOutdoorSharedObjectResources( options ) {
	return withOutdoorPublicationLock( options, () => buildOutdoorSharedObjectResourcesUnlocked( options ) );
}

async function buildOutdoorSharedObjectResourcesUnlocked( options ) {
	options = { ...options, extractedRoot: options.extractedRoot ?? extractedRoot };
	options.builderHash ??= await outdoorBuilderHash( options.extractedRoot );
	// A test-injected resource builder must never contaminate
	// production action records: its commits live under a derived
	// builder identity no production run will ever present.
	const builderIdentity = options.buildObjectResources ?
		sha256Hex( Buffer.from( `${options.builderHash}:injected-object-resources`, "utf8" ) ) :
		options.builderHash;
	const outputPublicRoot = options.publicRoot ?? publicRoot;
	const recordsRoot = outdoorRecordsRoot( options.recordsRoot );
	const { objectIndexPath } = sharedStorePaths( outputPublicRoot );
	const objectInfoPath = path.join( options.extractedRoot, "Map_extracted", "object.ifo" );
	const objectInfo = await readJmxMapObjectInfo( objectInfoPath );
	const usage = await collectOutdoorObjectUsage( options.sectors, {
		extractedRoot: options.extractedRoot,
		jobs: options.jobs,
		recordsRoot,
		builderHash: options.builderHash
	} );
	const missingObjectIds = usage.objectIds.filter(
		( objectId ) => !objectInfo.entriesById[String( objectId )]
	);
	if ( missingObjectIds.length > 0 ) {
		throw new Error(
			`Outdoor MAPO2 sectors reference missing object.ifo ids: ${missingObjectIds.join( ", " )}`
		);
	}

	const objectDefinitions = usage.objectIds.map( ( objectId ) => {
		const entry = objectInfo.entriesById[String( objectId )];
		return {
			objectId,
			flags: entry.flags,
			sourcePath: entry.sourcePath,
			placementCount: usage.placementCountsByObjectId.get( objectId )
		};
	} );
	// Precise transitive dependencies: the object catalogue bytes, the
	// usage aggregate, and - from the previous build's tracked reads -
	// the content of every BSR/BMS/material/texture file the resource
	// builder actually read. A same-path geometry change moves a
	// content hash and rebuilds; existence alone never vouches.
	const usageDigest = objectUsageDigest( objectDefinitions );
	const previousRecord = readSharedRecord( recordsRoot, "object-index" );
	const previousReads = recordedReads( previousRecord, options.extractedRoot );
	const dependencyDigest = await contentDigestOfFileSet(
		[ objectInfoPath, ...previousReads ],
		options.extractedRoot
	);
	const inputDigest = sha256Hex( Buffer.from( `${dependencyDigest}\0${usageDigest}`, "utf8" ) );
	if (
		!options.force && previousRecord && previousRecord.builderHash === builderIdentity &&
		previousRecord.inputDigest === inputDigest &&
		(await sharedRecordOutputsStand( previousRecord, outputPublicRoot )) &&
		(await exists( objectIndexPath ))
	) {
		const index = JSON.parse( await readFile( objectIndexPath, "utf8" ) );
		validateObjectResourceIndex( index );
		if ( outdoorObjectIndexMatchesDefinitions( index, objectDefinitions ) ) {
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
	const { result: resources, reads } = await trackReads( () =>
		buildObjectResources( {
			area: OUTDOOR_WORLD_AREA,
			extractedRoot: options.extractedRoot,
			gameRoot: options.gameRoot,
			objectDefinitions,
			placements: [],
			placementCountsByObjectId: usage.placementCountsByObjectId
		} ), { complete: true } );

	const meshes = resources.meshes;
	const collisionMeshes = [];
	const meshFiles = [];
	for ( let index = 0; index < meshes.length; index += 1 ) {
		const mesh = meshes[index];
		const wrapper = {
			format: "sro-world-object-mesh-resource",
			version: 1,
			mesh
		};
		const bytes = Buffer.from( `${JSON.stringify( wrapper )}\n`, "utf8" );
		const sha256 = sha256Hex( bytes );
		const publicPath = `${OUTDOOR_WORLD_OBJECT_MESH_ROOT_PUBLIC_PATH}/${sha256}.json`;
		const outputPath = publicPathToFile( publicPath, outputPublicRoot );
		// Content-addressed: the file's name is the hash of the newline
		// form, and the disk holds publishedJson's newline-less form of
		// the same bytes. An existing file is verified byte-for-byte
		// against that published form - never accepted by existence -
		// and corrupt bytes are repaired by rewriting. Identical bytes
		// are left alone, so their mtimes, sidecars and pack hashes
		// stay fresh.
		const published = publishedJson( bytes );
		if (
			options.force || !(await exists( outputPath )) ||
			!(await readFile( outputPath )).equals( published )
		) {
			await writeIntoPublicTree( outputPath, published );
		} else claimPublicFile( outputPath, published );
		if ( !(await readFile( outputPath )).equals( published ) ) {
			throw new Error( `Mesh output does not hold its published bytes: ${outputPath}` );
		}

		meshFiles.push( {
			sourcePath: mesh.sourcePath,
			publicPath,
			sha256,
			byteLength: mesh.byteLength,
			vertexCount: mesh.vertexCount,
			triangleCount: mesh.triangleCount,
			bounds: mesh.bounds
		} );
		collisionMeshes.push( {
			sourcePath: mesh.sourcePath,
			bounds: mesh.bounds
		} );
		// Deliberate memory release once the mesh is serialized; the JSDoc cast keeps the
		// array's element type intact for the reads above (the loop never revisits an index).
		meshes[index] = /** @type {any} */ (undefined);
	}

	const { meshes: _discardedMeshes, ...resourceIndexFields } = resources;
	const index = {
		...resourceIndexFields,
		format: "sro-world-object-resource-index",
		version: 1,
		meshFiles
	};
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
		read: portableReadKey( read, options.extractedRoot )
	}) );
	if (
		await contentDigestOfFileSet( [ objectInfoPath, ...previousReads ], options.extractedRoot ) !== dependencyDigest
	) {
		throw new Error( "Known object dependencies changed during build" );
	}
	// Commit the identity actually consumed (this build's tracked
	// reads), not the previous build's read set the check ran against:
	// the next build compares its check digest against this one.
	const consumedDigest = await contentDigestOfFileSet( [ objectInfoPath, ...reads ], options.extractedRoot );
	commitSharedRecord( recordsRoot, {
		kind: "object-index",
		builderHash: builderIdentity,
		inputDigest: sha256Hex( Buffer.from( `${consumedDigest}\0${usageDigest}`, "utf8" ) ),
		outputSha256: sha256Hex( indexBytes ),
		references: [ ...outputFingerprints, ...readFingerprints ]
	} );

	return {
		index,
		collisionResources: {
			...resources,
			meshes: collisionMeshes
		},
		sectorUsage: usage.sectorUsage
	};
}

/*
================
outdoorObjectIndexMatchesDefinitions

A retained resource index must describe every currently used object, with
the same catalog identity and placement count. Added regions can introduce
objects without changing any builder code or the existing index's shape.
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
				resource.placementCount === definition.placementCount &&
				normalizeAssetPath( resource.sourcePath ) === normalizeAssetPath( definition.sourcePath );
		} );
}

/*
================
collectOutdoorObjectUsage

Per-sector usage comes from the sector-usage rows: a sector's .o2
is parsed only when its content hash or the builder (its parser)
moved. The world aggregate is maintained by transactional delta
(commitSectorUsageDelta): the stored aggregate is adjusted by the
changed sectors alone - old pairs from the rows read before the
pass, new pairs from the parse - plus added and departed sectors,
and commits with the changed rows in one transaction. Sectors a
producer in this same action already established
(options.preparedSectorUsage, the builder handing its verified
generation to the publication gate) or whose content hash the
caller already holds (options.knownO2Hashes) are not read again:
their rows or handed pairs stand for exactly those bytes. Only a
sector with neither witness is read, and then one buffer serves
both the hash and the parse.
================
*/
async function collectOutdoorObjectUsage( sectors, options ) {
	// The cache always applies: the records root resolves to the
	// default store when the caller names none (the old truthiness
	// gate silently disabled the cache for exactly the default root).
	const recordsRoot = outdoorRecordsRoot( options.recordsRoot );
	const builderHash = options.builderHash ?? "";
	const rowsBefore = readAllSectorUsage( recordsRoot );
	const storedAggregate = readObjectUsageAggregate( recordsRoot );
	const sectorUsage = new Map();
	const established = new Map();

	await mapWithConcurrency( sectors, options.jobs, async ( sector ) => {
		const id = String( sector.id );
		const prepared = options.preparedSectorUsage?.get( id );
		if ( prepared && Array.isArray( prepared.ids ) ) {
			established.set( id, { contentHash: prepared.contentHash, ids: prepared.ids } );
			return;
		}
		const signatureFor = ( contentHash ) => `${builderHash}:${contentHash}`;
		const knownHash = options.knownO2Hashes?.get( id );
		const row = rowsBefore.get( id );
		if ( knownHash && row && row.signature === signatureFor( knownHash ) ) {
			established.set( id, { contentHash: knownHash, ids: row.ids } );
			return;
		}
		const o2Path = path.join(
			options.extractedRoot,
			"Map_extracted",
			String( sector.sectorY ),
			`${sector.sectorX}.o2`
		);
		const bytes = await readFile( o2Path );
		const contentHash = sha256Hex( bytes );
		if ( row && row.signature === signatureFor( contentHash ) ) {
			established.set( id, { contentHash, ids: row.ids } );
			return;
		}
		const placements = parseJmxMapObjectPlacementO2( bytes, o2Path );
		const counts = new Map();
		for ( const placement of placements.placements ) {
			counts.set( placement.objectId, (counts.get( placement.objectId ) ?? 0) + 1 );
		}
		established.set( id, {
			contentHash,
			ids: [ ...counts ].sort( ( left, right ) => left[0] - right[0] )
		} );
	} );

	// The aggregate, by delta from the stored one when it speaks for
	// this builder: subtract the old pairs of every sector whose
	// content moved (and of sectors the world no longer has), add
	// the new pairs. Without a stored aggregate for this builder the
	// counts are summed from the pairs at hand, once, and committed
	// as the aggregate later passes adjust.
	const placementCountsByObjectId = new Map();
	const applyPairs = ( pairs, sign ) => {
		for ( const [objectId, count] of pairs ) {
			const next = (placementCountsByObjectId.get( objectId ) ?? 0) + sign * count;
			if ( next > 0 ) placementCountsByObjectId.set( objectId, next );
			else placementCountsByObjectId.delete( objectId );
		}
	};
	const aggregateCurrent = storedAggregate && storedAggregate.builderHash === builderHash &&
		storedAggregate.counts && storedAggregate.sectorHashes;
	if ( aggregateCurrent ) {
		for ( const [objectId, count] of storedAggregate.counts ) {
			placementCountsByObjectId.set( objectId, count );
		}
		for ( const [id, usage] of established ) {
			if ( storedAggregate.sectorHashes[id] === usage.contentHash ) continue;
			if ( rowsBefore.has( id ) ) applyPairs( rowsBefore.get( id ).ids, -1 );
			applyPairs( usage.ids, 1 );
		}
		for ( const id of Object.keys( storedAggregate.sectorHashes ) ) {
			if ( !established.has( id ) && rowsBefore.has( id ) ) {
				applyPairs( rowsBefore.get( id ).ids, -1 );
			}
		}
	} else {
		for ( const usage of established.values() ) applyPairs( usage.ids, 1 );
	}
	for ( const [id, usage] of established ) sectorUsage.set( id, usage );

	if ( !options.readOnly ) {
		const changedRows = [];
		for ( const [id, usage] of established ) {
			const signature = `${builderHash}:${usage.contentHash}`;
			if ( rowsBefore.get( id )?.signature !== signature ) {
				changedRows.push( [ id, { signature, ids: usage.ids } ] );
			}
		}
		commitSectorUsageDelta( recordsRoot, changedRows, {
			builderHash,
			counts: [ ...placementCountsByObjectId ].sort( ( left, right ) => left[0] - right[0] ),
			sectorHashes: Object.fromEntries(
				[ ...established ].map( ( [id, usage] ) => [ id, usage.contentHash ] )
			)
		} );
	}

	return {
		objectIds: [ ...placementCountsByObjectId.keys() ].sort( ( left, right ) => left - right ),
		placementCountsByObjectId,
		sectorUsage
	};
}

/*
================
objectUsageDigest

The aggregate identity of the object usage: every definition's id,
flags, source and placement count, in id order.
================
*/
function objectUsageDigest( definitions ) {
	return sha256Hex( Buffer.from(
		JSON.stringify( definitions.map( ( definition ) => [
			definition.objectId,
			definition.flags,
			definition.sourcePath,
			definition.placementCount
		] ) ),
		"utf8"
	) );
}

/*
================
collisionResourcesFromIndex
================
*/
function collisionResourcesFromIndex( index ) {
	return {
		...index,
		format: "sro-title-sector-object-resources",
		meshes: index.meshFiles.map( ( mesh ) => ({
			sourcePath: mesh.sourcePath,
			bounds: mesh.bounds
		}) )
	};
}

/*
================
validateSharedRenderResources
================
*/
function validateSharedRenderResources( resources ) {
	if (
		resources?.format !== "sro-world-shared-render-resources" ||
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
		index?.format !== "sro-world-object-resource-index" ||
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
