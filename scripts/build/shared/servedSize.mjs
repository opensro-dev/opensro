/*
===========================================================================

servedSize.mjs - the bytes a player downloads, from the pack manifest

Packs are what the host serves for game data: a full download is every
pack, and the startup groups are what loads before the login screen. The
member compression lives inside the packs (SROPACK2), so a pack's manifest
bytes are its wire bytes. The ceiling is 80% of the original PK2 payload.

===========================================================================
*/

// ORIGINAL_PK2_BYTES is the retail v1.150 client's PK2 payload.
export const ORIGINAL_PK2_BYTES = 2_356_998_144;

// SERVED_CEILING_BYTES bounds a full download at 80% of the original.
export const SERVED_CEILING_BYTES = Math.floor( ORIGINAL_PK2_BYTES * 0.8 );

// STARTUP_LOAD is the load class fetched before the login screen.
const STARTUP_LOAD = "startup";

/*
================
servedSize

Totals per group and overall. A pack without a non-negative integer byte
count is a broken manifest, not a free download.
================
*/
export function servedSize( manifest ) {
	if ( !Array.isArray( manifest?.groups ) ) throw Error( "Pack manifest has no groups" );
	const groups = manifest.groups.map( group => {
		if ( typeof group.name !== "string" || typeof group.load !== "string" ) {
			throw Error( `Pack group ${group.name} has no name or load class` );
		}
		let bytes = 0;
		for ( const pack of group.packs ?? [] ) {
			if ( !Number.isSafeInteger( pack.bytes ) || pack.bytes < 0 ) {
				throw Error( `Pack ${pack.path} has no byte count` );
			}
			bytes += pack.bytes;
		}
		return { name: group.name, load: group.load, bytes, packs: group.packs?.length ?? 0 };
	} );
	const total = groups.reduce( ( sum, group ) => sum + group.bytes, 0 );
	const startup = groups.filter( group => group.load === STARTUP_LOAD ).reduce(
		( sum, group ) => sum + group.bytes,
		0
	);
	return { total, startup, groups };
}

// The variant sets published beside the originals (foundation/assets/
// texture-variants.ts): a device samples at most one of them per source
// path and is served it in place of the original. The figure this module
// gives is a lower bound: the client reads packs, not files, so a pack
// that holds files the device needs sends a replaced original along
// (docs/architecture/ASSET_DELIVERY.md). The group names are the pack
// groups' own.
const VARIANT_GROUPS = Object.freeze( { bc7: "texture-variants-bc7", astc: "texture-variants-astc" } );
const VARIANT_ROOT = "/assets/texture-variants/";

/*
================
deviceDownloads

An estimate of what one device downloads, by what it samples: a BC
device keeps the retail textures (the total minus every variant set), a
BC device with the BC7 row takes that set in place of the originals it
re-encodes, and a device without BC with the compressed-textures row
takes ASTC the same way. Null for a set the manifest does not publish.
Read from the manifest's packs and assets, never from the tree.

Three rules the arithmetic follows: identical files share a pack offset,
so a stored range is counted once; a range a file outside the replaced
set also uses stays at its full count; and a pack every member of which
is replaced is never requested at all, so its header leaves with its
members. A pack that keeps a member still carries a replaced one along,
so this is an estimate, not a measurement (#6782).

================
*/
export function deviceDownloads( manifest ) {
	const size = servedSize( manifest );
	const assets = Array.isArray( manifest.assets ) ? manifest.assets : null;
	const variants = new Set( Object.values( VARIANT_GROUPS ) );
	const base = size.groups
		.filter( group => !variants.has( group.name ) )
		.reduce( ( sum, group ) => sum + group.bytes, 0 );
	if ( !assets ) return { bc: base, bc7: null, astc: null };
	const packBytes = new Map();
	for ( const group of manifest.groups ?? [] ) {
		if ( variants.has( group.name ) ) continue;
		for ( const pack of group.packs ?? [] ) packBytes.set( pack.path, pack.bytes );
	}
	/*
	================
	rangeKey

	A file's stored bytes: the pack and the offset into it, or null when
	the entry names neither.
	================
	*/
	function rangeKey( asset ) {
		return typeof asset?.packPath === "string" && Number.isSafeInteger( asset.offset ) ?
			`${asset.packPath}:${asset.offset}` :
			null;
	}
	/*
	================
	storedBytes
	================
	*/
	function storedBytes( asset ) {
		const bytes = asset?.stored?.length ?? asset?.length;
		return Number.isSafeInteger( bytes ) ? bytes : 0;
	}
	/*
	================
	replacedTotal
	================
	*/
	function replacedTotal( groupName, format ) {
		const group = size.groups.find( row => row.name === groupName );
		if ( !group || group.bytes === 0 ) return null;
		const prefix = `${VARIANT_ROOT}${format}`;
		const replaced = new Set();
		for ( const asset of assets ) {
			if ( asset.group === groupName && asset.path.startsWith( prefix ) ) {
				replaced.add( `/assets${asset.path.slice( prefix.length )}` );
			}
		}
		const shared = new Set();
		const members = new Map();
		for ( const asset of assets ) {
			const key = rangeKey( asset );
			if ( key === null ) continue;
			if ( !members.has( asset.packPath ) ) members.set( asset.packPath, new Set() );
			members.get( asset.packPath ).add( key );
			if ( !replaced.has( asset.path ) ) shared.add( key );
		}
		const dropped = new Map();
		for ( const asset of assets ) {
			const key = rangeKey( asset );
			if ( key === null || !replaced.has( asset.path ) || shared.has( key ) ) continue;
			if ( !dropped.has( asset.packPath ) ) dropped.set( asset.packPath, new Map() );
			if ( !dropped.get( asset.packPath ).has( key ) ) {
				dropped.get( asset.packPath ).set( key, storedBytes( asset ) );
			}
		}
		let total = group.bytes;
		for ( const [packPath, bytes] of packBytes ) {
			const inPack = members.get( packPath ) ?? new Set();
			const leaving = dropped.get( packPath ) ?? new Map();
			// Every member that is left in the pack is dropped: no device
			// with this set ever asks for the pack, header included.
			if ( inPack.size > 0 && leaving.size === inPack.size ) continue;
			let kept = bytes;
			for ( const value of leaving.values() ) kept -= value;
			total += kept;
		}
		return total;
	}
	return {
		bc: base,
		bc7: replacedTotal( VARIANT_GROUPS.bc7, "bc7" ),
		astc: replacedTotal( VARIANT_GROUPS.astc, "astc" )
	};
}
