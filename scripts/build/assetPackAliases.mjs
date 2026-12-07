/*
===========================================================================

assetPackAliases.mjs - one pack member per content inside a group

A pack index used to store every published path as its own member, so a
group that publishes the same bytes under several paths (one blank
lightmap under 166 tile names, the pre-login scenes' tiles beside the
outdoor world's) stored them several times: 142 MB of the 2,136 MB in
the 12-02 packs (#5038). The client already keeps verified bytes by
sha256, so players mostly did not download them twice; the build, the
host, the CDN and every full upload did.

Now a group stores each content once. Among a group's files with one
sha256 the lowest path is the member; every other path is an alias row
{ path, of, group } in the index's aliases list, served by the member
row named by of.

Aliases never cross groups. A focused publisher rebuilds one group from
its own rows (packGroupRefresh.mjs); an alias into another group would
let that refresh change bytes the other group still names. Inside one
group a refresh owns every alias it can invalidate: expandAliases turns
the aliases of a rebuilt pack back into members before the rebuild, so
an alias can never point at bytes that changed under it.

An index carries aliases only at ASSET_PACK_INDEX_VERSION (packFormat.mjs),
and indexAliasFields picks the version for every writer; every reader
resolves a path through resolveIndexRows, never through index.assets
alone.

===========================================================================
*/

import { ASSET_PACK_INDEX_VERSION, ASSET_PACK_PLAIN_INDEX_VERSION } from "./shared/packFormat.mjs";
import { compareText } from "./shared/textOrder.mjs";

/*
================
collapseRepeats

Splits one group's hashed files into the members a pack stores and the
alias rows for the rest. files carry publicPath and sha256; the result
keeps the members in their given order. The lowest path of each sha256
is its member, so the choice does not depend on listing order.
================
*/
export function collapseRepeats( files, groupName ) {
	const memberBySha = new Map();
	for ( const file of files ) {
		const held = memberBySha.get( file.sha256 );
		if ( !held || compareText( file.publicPath, held.publicPath ) < 0 ) memberBySha.set( file.sha256, file );
	}
	const members = [];
	const aliases = [];
	for ( const file of files ) {
		const member = memberBySha.get( file.sha256 );
		if ( member === file ) members.push( file );
		else aliases.push( { path: file.publicPath, of: member.publicPath, group: groupName } );
	}
	aliases.sort( ( left, right ) => compareText( left.path, right.path ) );
	return { members, aliases };
}

/*
================
indexAliasFields

The version and aliases fields of an index that serves these aliases:
the alias format with its sorted list when there is one, else the plain
format with no list. Every index writer spreads this, so no writer picks
a version of its own.
================
*/
export function indexAliasFields( aliases ) {
	if ( aliases.length === 0 ) return { version: ASSET_PACK_PLAIN_INDEX_VERSION };
	return {
		version: ASSET_PACK_INDEX_VERSION,
		aliases: [ ...aliases ].sort( ( left, right ) => compareText( left.path, right.path ) )
	};
}

/*
================
resolveIndexRows

Every path an index serves, folded to lower case, mapped to the member
row that serves it: the asset rows themselves, and each alias resolved to
its member. A reader that answers "is this path published, and with what
bytes" goes through this map. An alias row whose member is absent is not
listed (validateAssetPackIndex refuses such an index).
================
*/
export function resolveIndexRows( index ) {
	const rows = new Map();
	for ( const asset of index.assets ?? [] ) rows.set( asset.path.toLowerCase(), asset );
	for ( const alias of index.aliases ?? [] ) {
		const member = rows.get( alias.of.toLowerCase() );
		if ( member ) rows.set( alias.path.toLowerCase(), member );
	}
	return rows;
}

/*
================
indexedPaths

Every path an index serves, in its published spelling: the members' and
the aliases'.
================
*/
export function indexedPaths( index ) {
	return [
		...(index.assets ?? []).map( asset => asset.path ),
		...(index.aliases ?? []).map( alias => alias.path )
	];
}

/*
================
expandAliases

The rows a pack rebuild must carry for the packs named by packPaths: their
members, plus each alias of those members as a member row of its own (the
member's descriptor under the alias's path), so a rebuild that changes a
member's bytes cannot leave an alias naming the new bytes. The rebuild
collapses repeats again (buildAssetPacks), so expansion costs no space.
Returns { rows, keptAliases }: keptAliases are the group's aliases whose
member is in no rebuilt pack.
================
*/
export function expandAliases( assets, aliases, packPaths ) {
	const memberByPath = new Map( assets.map( asset => [ asset.path.toLowerCase(), asset ] ) );
	const rows = assets.filter( asset => packPaths.has( asset.packPath ) );
	const keptAliases = [];
	for ( const alias of aliases ) {
		const member = memberByPath.get( alias.of.toLowerCase() );
		if ( member && packPaths.has( member.packPath ) ) rows.push( { ...member, path: alias.path } );
		else keptAliases.push( alias );
	}
	return { rows, keptAliases };
}
