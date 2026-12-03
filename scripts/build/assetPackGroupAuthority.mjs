/*
===========================================================================

assetPackGroupAuthority.mjs - converge one asset-pack group on its loose files

A focused publisher refreshes one pack group. This module makes that refresh
convergent: before the group is published, every member that still has a
loose file is re-hashed, so an older packed member can never hide a newer
loose source.

===========================================================================
*/

import { stat } from "node:fs/promises";
import path from "node:path";

import { packedJsonSource } from "./assetPacks.mjs";
import { containedPublicFile, normalizePublicAssetPath } from "./shared/assetPaths.mjs";
import { mapWithConcurrency } from "./shared/asyncUtils.mjs";
import { patchAssetPackGroupFromLooseFiles } from "./sparseAssetPackGroupRefresh.mjs";
import { compareText } from "./shared/textOrder.mjs";

const DISCOVERY_CONCURRENCY = 16;

/*
================
reconcileAssetPackGroupFromLooseAuthority

Reconciles every loose authority that still exists for one asset-pack group.

A sparse refresh may preserve packed members that no longer have loose
files. That is safe, but a caller-provided delta is not proof that the rest
of the group's loose projection is current. Before publishing, this:

 1. finds every group member that still has a loose source (for a packed
    .json.gz member, its raw .json - the member is derived at pack time,
    so the raw file is the only authority); and
 2. rebuilds only the pack slots whose bytes actually changed.

The group is therefore convergent: publishing it cannot hide an unrelated
newer loose source behind an older packed member.
================
*/
export async function reconcileAssetPackGroupFromLooseAuthority( options ) {
	const publicRoot = path.resolve( options.publicRoot );
	const groupName = String( options.groupName );
	const previousAssets = options.previousIndex.assets?.filter( ( asset ) => asset.group === groupName ) ?? [];
	if ( !options.previousIndex.groups?.some( ( group ) => group.name === groupName ) ) {
		throw new Error( `Cannot reconcile absent asset-pack group ${groupName}.` );
	}

	const { looseFiles, jsonAuthorityCount } = await existingLooseMembers( publicRoot, previousAssets );
	const refreshed = await patchAssetPackGroupFromLooseFiles( {
		...options,
		publicRoot,
		groupName,
		looseFiles
	} );

	return {
		...refreshed,
		authorityFileCount: looseFiles.length,
		jsonAuthorityCount
	};
}

/*
================
existingLooseMembers

The loose source of every group member that still has one: a derived
.json.gz member's raw .json when it exists, else the member's own loose
file (a gzip-primary .json.gz, or a member kept packed-only). Also counts
the raw .json authorities among them.
================
*/
async function existingLooseMembers( publicRoot, assets ) {
	const candidates = uniquePaths( assets.map( ( asset ) => asset.path ) );
	const rows = await mapWithConcurrency( candidates, DISCOVERY_CONCURRENCY, async ( memberPath ) => {
		const sourcePath = packedJsonSource( memberPath );
		if ( sourcePath !== memberPath && await isFile( containedPublicFile( publicRoot, sourcePath ) ) ) {
			return { looseFile: sourcePath, jsonAuthority: true };
		}
		if ( await isFile( containedPublicFile( publicRoot, memberPath ) ) ) {
			return { looseFile: memberPath, jsonAuthority: false };
		}
		return undefined;
	} );
	const found = rows.filter( Boolean );
	return {
		looseFiles: found.map( ( row ) => row.looseFile ),
		jsonAuthorityCount: found.filter( ( row ) => row.jsonAuthority ).length
	};
}

/*
================
isFile

True for an existing regular file; false only for ENOENT, so permission
and I/O errors still surface.
================
*/
async function isFile( filePath ) {
	try {
		return (await stat( filePath )).isFile();
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return false;
		throw error;
	}
}

/*
================
uniquePaths

Normalized public paths, deduplicated case-insensitively (the last spelling
wins) and sorted, so the result is stable across runs.
================
*/
function uniquePaths( values ) {
	const paths = new Map();
	for ( const value of values ) {
		const normalized = normalizePublicAssetPath( value );
		paths.set( normalized.toLowerCase(), normalized );
	}
	return [ ...paths.values() ].sort( ( left, right ) => compareText( left, right ) );
}
