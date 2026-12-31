/*
===========================================================================

dungeonWorldsAction.mjs - the dungeon world bundles as one cached action

The dungeon-worlds family (families/looseFamilies.mjs) builds the dungeon
resource manifest from dungeoninfo.txt and the DOF files, then one world
bundle per dungeon region from it. Both read thousands of extracted BSR,
BMS and BMT files and converted images, and both are pure: the same
sources make the same bytes. They run here as one action
(graph/action.mjs) whose reads are discovered as it runs (the readers
note them: world/io.mjs notedExists and notedReadFile, dungeonInfo.mjs,
blockTextures.mjs), so a warm build lays the stored files down instead of
reading the sources again.

What the action does not do is publish the textures the bundles name: a
block texture is an NTX1 encode with its own content cache
(blockTextures.mjs) and any other image its own surface, and both write files
whose list is only known once the bundles are built. The action returns
the texture records, and publishDungeonWorlds publishes them, and the
water images, on a hit and a miss alike.

===========================================================================
*/
import { writeClientImage } from "../../shared/clientImages.mjs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compressGzipSync, GZIP_SUFFIX } from "../../shared/compressionUtils.mjs";
import { WORLD_GZIP_LEVEL } from "../constants.mjs";
import { publishedFile, retireRawJson } from "../io.mjs";
import { runGraph } from "../../graph/graph.mjs";
import { publishBytesAtomically } from "../../shared/atomicPublish.mjs";
import { objectTextureSource } from "../objects/buildTitleSectorObjectResources.mjs";
import { modelReadRoots, publicRoot } from "../paths.mjs";
import { publishBlockTextureFile } from "./blockTextures.mjs";
import { sha256Hex } from "../../shared/hash.mjs";
import { flagWarLayout } from "../../shared/flagWarLayout.mjs";
import { buildDungeonResourceManifest, DUNGEON_RESOURCE_PUBLIC_PATH } from "./buildDungeonResources.mjs";
import { buildDungeonWorlds } from "./buildDungeonWorlds.mjs";
import { copyReferencedWaterImages, resolveWaterTextures } from "./copyWaterImages.mjs";
import { readDungeonInfoRows } from "./dungeonInfo.mjs";

const MODULE_FILE = fileURLToPath( import.meta.url );

// The disk trees the build reads besides the game tree: the block DDJ
// texture sources in the extracted Data tree, which the encoder opens on
// disk until native images (#5301), and the converted images. dungeoninfo,
// DOF, BSR, BMS and BMT are game reads.
const DUNGEON_READ_ROOTS = modelReadRoots();

/*
================
dungeonRegionPublicPath

The world bundle of one dungeon sector (buildDungeonWorlds' file name).
================
*/
export function dungeonRegionPublicPath( sectorId ) {
	return `/assets/world/dungeon/regions/0x${sectorId.toString( 16 ).padStart( 4, "0" )}.json`;
}

/*
================
dungeonSectors

The sectors dungeoninfo.txt admits, read ahead of the action: it declares
its outputs before it runs, so the region list is a parameter of its key,
and the run refuses a manifest that admits any other set.
================
*/
export async function dungeonSectors() {
	const rows = await readDungeonInfoRows();
	return [ ...new Set( rows.map( row => row.regionId | 0x8000 ) ) ].sort( ( a, b ) => a - b );
}

/*
================
relativePublic

A public path as the action's output name under publicRoot.
================
*/
function relativePublic( publicPath ) {
	return publicPath.replace( /^\/+/, "" );
}

/*
================
dungeonWorldsAction

The manifest and the region bundles as one action. Its key is this
module's code closure and the sector list; the files the build reads are
discovered as it runs and checked on reuse. The result is the texture
records the bundles name, for publishDungeonWorlds.
================
*/
export function dungeonWorldsAction( sectors, root = publicRoot ) {
	const layout = sectors.includes( 0x8009 ) ? flagWarLayout() : null;
	const manifestPath = path.join( root, relativePublic( DUNGEON_RESOURCE_PUBLIC_PATH ) );
	return {
		name: "family:dungeon-worlds",
		outputRoot: root,
		outputs: [
			relativePublic( DUNGEON_RESOURCE_PUBLIC_PATH ),
			...sectors.map( sector => relativePublic( dungeonRegionPublicPath( sector ) ) + GZIP_SUFFIX )
		],
		code: [ MODULE_FILE ],
		params: { sectors, flagWar: layout ? [ ...layout.values() ].map( bytes => sha256Hex( bytes ) ) : null },
		// The outputs are only ever replaced whole: the JSON minify pass
		// publishes the manifest through a temp file and a rename
		// (publishBytesAtomically) and skips the region .json.gz files, so
		// the store and the tree may share one copy. Copied, they held
		// 109 MB twice in one staging (fastdup over build/, #5204).
		link: true,
		discoverRoots: DUNGEON_READ_ROOTS,
		run: async () => {
			await buildDungeonResourceManifest( { targetPath: manifestPath, flagWarLayout: layout } );
			const manifest = JSON.parse( await readFile( manifestPath, "utf8" ) );
			const built = await buildDungeonWorlds( manifest, { publishFiles: false } );
			const admitted = [ ...built.bundles.keys() ].sort( ( a, b ) => a - b );
			if ( admitted.join( "," ) !== sectors.join( "," ) ) {
				throw new Error( `dungeon worlds: manifest admits sectors [${admitted}], declared [${sectors}]` );
			}
			const records = new Map();
			for ( const [sector, bundle] of built.bundles ) {
				// Published as its .json.gz alone (constants.mjs
				// isGzipPrimaryJson), at the level the sidecar pass used, so
				// the pack members keep their bytes.
				const file = publishedFile( dungeonRegionPublicPath( sector ), root );
				const json = Buffer.from( JSON.stringify( bundle ) );
				await publishBytesAtomically( file, compressGzipSync( json, { level: WORLD_GZIP_LEVEL } ) );
				for ( const record of bundle.objects.resources.textures ) records.set( record.imagePublicPath, record );
			}
			return {
				textures: built.textures,
				textureRecords: [ ...records.values() ].sort( ( a, b ) =>
					a.imagePublicPath < b.imagePublicPath ? -1 : a.imagePublicPath > b.imagePublicPath ? 1 : 0
				)
			};
		}
	};
}

/*
================
publishTextureRecords

The publish half of copyObjectMaterialTextures, from the records a run
kept: a block source encodes to its NTX1 container, any other texture
writes its archive image's own surface (.texture). Both skip a target that already holds the bytes.
================
*/
async function publishTextureRecords( records, root ) {
	const encodes = [];
	for ( const record of records ) {
		const blockFormat = record.blockFormat ?? null;
		const source = objectTextureSource( {
			textureSourcePath: record.sourcePath,
			blockFormat
		} );
		const target = path.join( root, relativePublic( record.imagePublicPath ) );
		if ( blockFormat ) encodes.push( publishBlockTextureFile( source, target ) );
		else if ( !(await writeClientImage( source, target )) ) {
			throw Error( `No archive holds the texture image ${record.sourcePath}` );
		}
	}
	await Promise.all( encodes );
}

/*
================
publishDungeonWorlds

Runs the action through the store, then publishes what it names: the
water images and the object textures. Returns the published files.
================
*/
export async function publishDungeonWorlds( store, root = publicRoot ) {
	const sectors = await dungeonSectors();
	const action = dungeonWorldsAction( sectors, root );
	const outcome = (await runGraph( [ action ], { store } ))[action.name];
	await copyReferencedWaterImages( resolveWaterTextures() );
	await publishTextureRecords( outcome.result.textureRecords, root );
	// A raw bundle left by a build before the bundles went gzip-only.
	for ( const sector of sectors ) await retireRawJson( publishedFile( dungeonRegionPublicPath( sector ), root ) );
	return {
		hit: outcome.hit,
		manifestFile: path.join( root, relativePublic( DUNGEON_RESOURCE_PUBLIC_PATH ) ),
		files: sectors.map( sector => path.join( root, relativePublic( dungeonRegionPublicPath( sector ) ) ) ),
		textures: outcome.result.textures
	};
}
