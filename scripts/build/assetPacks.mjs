/*
===========================================================================

assetPacks.mjs - build the asset packs and publish their index

Groups the public assets into packs of about the target size, reuses any
pack whose members are unchanged, and publishes the pack index
(assets/packs/manifest.json) atomically. The same builder writes the
incremental slot packs, each with its own local index.

After the main index is published, every file under the packs root that it
no longer uses is soft-archived through the shared pack garbage rule
(assetPackGarbage.mjs), so superseded slots and transport files do not pile
up between full builds.

The steps have their owners:

- assetPackFiles.mjs: which public files a group lists;
- assetPackMembers.mjs: what each file packs as, and its identity;
- assetPackLayout.mjs: which members share a pack, stable across builds;
- assetPackWriter.mjs: one pack, reused or written;
- assetPackIndexOutput.mjs: the layout baseline, the loss guard and the
  index's write.

===========================================================================
*/
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { CLIENT_PUBLIC_ROOT } from "../lib/generatedRoot.mjs";
import { ASSET_SCHEMA } from "./assetSchema.mjs";
import { prepareAssetDelivery } from "./assetDelivery.mjs";
import { validatePackedFontAtlases } from "./assetPackPublication.mjs";
import { validateAssetPackIndex } from "./assetPackIndexValidation.mjs";
import { collectPackGarbage } from "./assetPackGarbage.mjs";
import { baselinePacksOf, planPackLayout } from "./assetPackLayout.mjs";
import { collapseRepeats, indexAliasFields } from "./assetPackAliases.mjs";
import { listPublicAssetFiles, uniquePublicPaths } from "./assetPackFiles.mjs";
import {
	groupMembers,
	normalizeGroupName,
	PACKED_JSON_MIN_BYTES,
	packedJsonMember,
	packedJsonSource
} from "./assetPackMembers.mjs";
import { buildOrReusePack, indexReusablePacks } from "./assetPackWriter.mjs";
import {
	archiveStaleOutputs,
	assertNoBaselineLoss,
	isMainIndex,
	layoutBaseline,
	stampHd,
	unretiredBaselineLosses,
	writeIndex
} from "./assetPackIndexOutput.mjs";
import { assertInsideRoot, containedPublicFile, toPublicPath as toPublicAssetPath } from "./shared/assetPaths.mjs";
import { createLimiter, settleAll } from "./shared/asyncUtils.mjs";
import { buildJobs } from "./shared/buildParallelism.mjs";
import { openFileHashCache } from "./shared/fileHashCache.mjs";
import { openJsonMemberGzip } from "./shared/jsonMemberGzip.mjs";
import { openMemberCompression } from "./shared/memberCompression.mjs";
import { ASSET_PACK_MAGIC, ASSET_PACK_PLAIN_INDEX_VERSION, ASSET_PACK_VERSION } from "./shared/packFormat.mjs";
import { compareText } from "./shared/textOrder.mjs";

// The importers' names for the steps' own exports.
export {
	ASSET_PACK_MAGIC,
	ASSET_PACK_VERSION,
	listPublicAssetFiles,
	PACKED_JSON_MIN_BYTES,
	packedJsonMember,
	packedJsonSource,
	unretiredBaselineLosses,
	validateAssetPackIndex
};

export const DEFAULT_ASSET_PACK_TARGET_BYTES = 50 * 1024 * 1024;
const PACKS_ROOT = path.join( CLIENT_PUBLIC_ROOT, "assets", "packs" );
const INDEX_FORMAT = "sro-asset-pack-index";
const DEFAULT_GROUP_LOAD = "manual";
// Rebuilds every pack instead of reusing the unchanged ones.
const NO_CACHE_ENV = "SRO_ASSET_PACKS_NO_CACHE";
// The output root's tail an index's served subtree is found under: an
// output below the packs directory (a slot or a test fixture) still names
// the same subtree.
const PACKS_FOLDER_TAIL = /\/packs(\/.*)?$/;

/**
 * @typedef {{ path: string, bytes: number, sha256: string, assetCount: number }} AssetPackEntry
 * @typedef {{ length: number, encoding: string }} AssetPackStoredForm
 * @typedef {{ path: string, packPath: string, offset: number, length: number, mime: string, sha256: string, group: string, stored?: AssetPackStoredForm }} AssetPackAssetRow
 * @typedef {{ name: string, load: string, targetBytes: number, assetCount: number, totalBytes: number, packs: AssetPackEntry[] }} AssetPackGroupIndex
 * @typedef {{ path: string, of: string, group: string }} AssetPackAliasRow
 * @typedef {{ format: string, version: number, assetSchema: number, generatedAt: string, targetPackBytes: number, hd?: boolean, groups: AssetPackGroupIndex[], assets: AssetPackAssetRow[], aliases?: AssetPackAliasRow[] }} AssetPackIndex
 */

/*
================
buildAssetPacks
================
*/
export async function buildAssetPacks( options = {} ) {
	const build = await openBuild( options );
	const index = emptyIndex( build.defaultTargetBytes );
	const aliases = await buildGroups( build, options.groups ?? [], index );
	await finishIndex( build, index, aliases, options.hdPublished );
	await publish( build, index );
	return summary( build, index, aliases );
}

/*
================
openBuild

The build's roots, its caches and the indexes it builds against.

Incremental reuse: a pack is fully determined by its ordered member
contents plus the format, so packs from the previous manifest whose
members are unchanged are reused as-is. hashCachePath and the cache roots
are injectable: tests build throwaway trees in temp dirs, and without
them they write fixture hashes into the production .state cache (and,
with SRO_BUILD_HASH_CACHE=0, used to truncate it - see
fileHashCache.save()'s guard).
================
*/
async function openBuild( options ) {
	const root = path.resolve( options.publicRoot ?? CLIENT_PUBLIC_ROOT );
	const outputRoot = path.resolve( options.outputRoot ?? PACKS_ROOT );
	assertInsideRoot( root, outputRoot, "asset pack output root" );
	await mkdir( outputRoot, { recursive: true } );
	const indexPath = path.join( outputRoot, "manifest.json" );
	const reuse = process.env[NO_CACHE_ENV] !== "1" ?
		await indexReusablePacks( indexPath ) :
		{ reusablePacks: new Map(), previousIndex: undefined };
	const baseline = await layoutBaseline( options, root, outputRoot, indexPath );
	return {
		root,
		outputRoot,
		indexPath,
		// The subtree this index serves, and so the root every path in it is
		// admitted under: /assets for the default index, /hd for the HD
		// set's own index (buildHdTexturePacks).
		packRoot: toPublicAssetPath( outputRoot, root ).replace( PACKS_FOLDER_TAIL, "" ),
		defaultTargetBytes: options.targetBytes ?? DEFAULT_ASSET_PACK_TARGET_BYTES,
		reusablePacks: reuse.reusablePacks,
		previousIndex: reuse.previousIndex,
		baselineIndex: baseline.index,
		baselineNamed: baseline.named,
		hashCache: await openFileHashCache( options.hashCachePath ),
		memberCompression: openMemberCompression( { cacheRoot: options.memberCacheRoot } ),
		jsonMemberGzip: openJsonMemberGzip( { cacheRoot: options.jsonMemberCacheRoot } ),
		counters: { built: 0, reused: 0, kept: 0, fresh: 0 },
		// Every group builds at once under one pack budget: a group of three
		// packs must not leave the other cores idle while it compresses.
		packSlots: createLimiter( buildJobs() )
	};
}

/*
================
emptyIndex
================
*/
/** @returns {AssetPackIndex} */
function emptyIndex( targetPackBytes ) {
	return {
		format: INDEX_FORMAT,
		// Set with the aliases (indexAliasFields).
		version: ASSET_PACK_PLAIN_INDEX_VERSION,
		// The format of the data this index serves (assetSchema.mjs).
		assetSchema: ASSET_SCHEMA,
		generatedAt: new Date().toISOString(),
		targetPackBytes,
		groups: [],
		assets: []
	};
}

/*
================
buildGroups

Every group at once; their results keep the caller's group order, so the
index is the same whatever finishes first. settleAll: a failed group
waits for its siblings' writes before the caller releases the build lock.
================
*/
async function buildGroups( build, groups, index ) {
	const results = await settleAll( groups.map( group => buildAssetPackGroup( build, group ) ) );
	const aliases = [];
	for ( const result of results ) {
		index.groups.push( result.groupIndex );
		index.assets.push( ...result.assets );
		aliases.push( ...result.aliases );
	}
	return aliases;
}

/*
================
buildAssetPackGroup

One group's members, laid out against the baseline and packed.
================
*/
async function buildAssetPackGroup( build, group ) {
	const name = normalizeGroupName( group.name );
	const targetBytes = group.targetBytes ?? build.defaultTargetBytes;
	const files = await groupMembers( {
		publicRoot: build.root,
		packRoot: build.packRoot,
		publicPaths: uniquePublicPaths( group.files ?? [], build.packRoot ),
		hashCache: build.hashCache,
		jsonMemberGzip: build.jsonMemberGzip
	} );
	// One member per content; the other paths of it are aliases (#5038).
	const { members, aliases } = collapseRepeats( files, name );
	if ( group.order ) orderMembers( members, group.order );
	const plans = planPackLayout( {
		files: members,
		baseline: orderedBaseline( build, name, group.order ),
		targetBytes
	} );
	for ( const plan of plans ) build.counters[plan.kept ? "kept" : "fresh"] += 1;
	// Each pack in flight holds its buffer and its members (about 2 x 50
	// MiB); packSlots bounds them across every group.
	const results = await settleAll( plans.map( plan => build.packSlots( () => packJob( build, name, plan ) ) ) );
	/** @type {AssetPackGroupIndex} */
	const groupIndex = {
		name,
		load: group.load ?? DEFAULT_GROUP_LOAD,
		targetBytes,
		assetCount: members.length,
		totalBytes: members.reduce( ( sum, file ) => sum + file.bytes, 0 ),
		...(group.order ? { order: group.order.name } : {}),
		packs: results.map( result => result.packEntry )
	};
	return { groupIndex, assets: results.flatMap( result => result.assetRows ), aliases };
}

/*
================
orderMembers

A group with a member order (world/outdoorPackOrder.mjs) lays its members
out by rank, then path; a member the order does not rank follows the
ranked ones, in path order.
================
*/
function orderMembers( members, order ) {
	const rankOf = new Map( members.map( member => [ member, order.rank( member.publicPath ) ?? Infinity ] ) );
	members.sort( ( left, right ) =>
		rankOf.get( left ) - rankOf.get( right ) || compareText( left.publicPath, right.publicPath )
	);
}

/*
================
orderedBaseline

The group's baseline packs, when the baseline laid the group out under
the same member order. A baseline pack whose members are unchanged keeps
its members and their order (assetPackLayout.mjs), so a new order would
never reach a group whose members did not change: its baseline is
dropped and the group repacked once under the new order.
================
*/
function orderedBaseline( build, name, order ) {
	const row = build.baselineIndex?.groups?.find( candidate => candidate.name === name );
	if ( (row?.order ?? null) !== (order?.name ?? null) ) return null;
	return baselinePacksOf( build.baselineIndex, name, toPublicAssetPath( build.outputRoot, build.root ) );
}

/*
================
packJob

One planned pack, in the folder its plan names (a kept pack's) or the
build's own.
================
*/
function packJob( build, name, plan ) {
	return buildOrReusePack( {
		name,
		plan,
		outputRoot: plan.dir ? containedPublicFile( build.root, plan.dir, build.packRoot ) : build.outputRoot,
		publicRoot: build.root,
		packRoot: build.packRoot,
		reusablePacks: build.reusablePacks,
		hashCache: build.hashCache,
		memberCompression: build.memberCompression,
		jsonMemberGzip: build.jsonMemberGzip,
		counters: build.counters
	} );
}

/*
================
finishIndex

The index's order, aliases and HD stamp, validated; the baseline's
paths kept; and the delivery descriptors it depends on prepared and
checked. Sparse builders publish partial indexes; the final merged
publication requires every descriptor dependency before it replaces the
live index.
================
*/
async function finishIndex( build, index, aliases, hdPublished ) {
	index.groups.sort( ( left, right ) => compareText( left.name, right.name ) );
	index.assets.sort( ( left, right ) => compareText( left.path, right.path ) );
	Object.assign( index, indexAliasFields( aliases ) );
	await stampHd( index, build.root, build.packRoot, hdPublished );
	validateAssetPackIndex( index, build.packRoot );
	const main = isMainIndex( build.root, build.outputRoot );
	if ( build.baselineNamed && main ) await assertNoBaselineLoss( build.baselineIndex, index );
	await prepareAssetDelivery( index, build.root );
	await validatePackedFontAtlases( index, build.root, { partial: !main } );
}

/*
================
publish

The index written, and every output it no longer uses archived. The main
index is the delivery authority: it retires every file under the packs
root it no longer uses, including superseded slots and retired transport
files outside this build's own output root. Only a full build prunes the
member compression cache: a sparse refresh touches its own members alone.
================
*/
async function publish( build, index ) {
	await writeIndex( build.indexPath, index, build.previousIndex );
	await archiveStaleOutputs( build.root, build.outputRoot, index, build.indexPath, build.packRoot );
	if ( isMainIndex( build.root, build.outputRoot ) ) {
		await collectPackGarbage( { publicRoot: build.root, apply: true, index } );
		await build.memberCompression.prune();
		await build.jsonMemberGzip.prune();
	}
	await build.hashCache.save();
}

/*
================
summary
================
*/
function summary( build, index, aliases ) {
	const counters = build.counters;
	return {
		publicPath: toPublicAssetPath( build.indexPath, build.root ),
		outputPath: build.indexPath,
		groupCount: index.groups.length,
		packCount: index.groups.reduce( ( sum, group ) => sum + group.packs.length, 0 ),
		assetCount: index.assets.length,
		aliasCount: aliases.length,
		totalBytes: index.assets.reduce( ( sum, asset ) => sum + asset.length, 0 ),
		storedBytes: index.assets.reduce(
			( sum, asset ) => sum + (asset.stored ? asset.stored.length : asset.length),
			0
		),
		builtPackCount: counters.built,
		reusedPackCount: counters.reused,
		keptPackCount: counters.kept,
		freshPackCount: counters.fresh,
		groups: index.groups,
		assets: index.assets,
		aliases: index.aliases ?? []
	};
}
