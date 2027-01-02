/*
===========================================================================

servedSize.mjs - the bytes a player downloads, from the pack manifest

Packs are what the host serves for game data: the published size is every
pack. The member compression lives inside the packs (SROPACK2), so a pack's
manifest bytes are its wire bytes. The ceiling is a fixed size for every
pack together, the alternative texture formats included.

No one device needs every pack: a texture may be published in several
formats, and a device is served one of them. deviceReach adds up the files
each kind of device selects, by the client's own choice (texture-variants.ts).
It is no limit on the transfer: a small pack is read whole, a read can be
repeated, and the client reads files on demand
(observe_served_transfer.mjs measures that).

===========================================================================
*/
import {
	chooseTextureVariant,
	TEXTURE_VARIANT_ROOT,
	textureVariantPath
} from "../../../apps/client-next/src/engine/foundation/assets/texture-variants.ts";

// ORIGINAL_PK2_BYTES is the retail v1.150 client's PK2 payload.
export const ORIGINAL_PK2_BYTES = 2_356_998_144;

// SERVED_CEILING_BYTES bounds the published packs at 4 GiB. Until 2027-01-02 it
// was 80% of the original PK2s, set before each texture shipped in several
// formats and before content the original never had (#6782).
export const SERVED_CEILING_BYTES = 4 * 1024 ** 3;

// STARTUP_LOAD is the load label of the groups the title and login draw from.
// The client does not preload a group because of it (ASSET_DELIVERY.md).
const STARTUP_LOAD = "startup";

// The kinds of device the client tells apart, with the Experimental rows'
// defaults: "Compressed textures" on, "BC7 textures" off.
export const DEVICE_KINDS = [
	{ name: "BC (computers)", features: [ "texture-compression-bc" ], compressed: true, bc7: false },
	{ name: "BC, BC7 row on", features: [ "texture-compression-bc" ], compressed: true, bc7: true },
	{ name: "ASTC (phones)", features: [ "texture-compression-astc" ], compressed: true, bc7: false },
	{ name: "neither", features: [], compressed: true, bc7: false }
];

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

/*
================
storedBytes

A member's bytes in its pack, which are its bytes on the wire.
================
*/
function storedBytes( asset ) {
	const bytes = asset.stored?.length ?? asset.length;
	if ( !Number.isSafeInteger( bytes ) || bytes < 0 ) throw Error( `Asset ${asset.path} has no byte count` );
	return bytes;
}

/*
================
deviceReach

The stored bytes of the files each kind of device selects. A device with a
variant set reads the variant of every texture that has one and the original
of the rest (servedEntry in packs/reader/reads.ts). Counted by file, so a pack
that mixes formats is split correctly; pack headers are not counted.
================
*/
export function deviceReach( manifest, kinds = DEVICE_KINDS ) {
	if ( !Array.isArray( manifest?.assets ) ) throw Error( "Pack manifest has no assets" );
	const originals = manifest.assets.filter( asset => !asset.path.startsWith( TEXTURE_VARIANT_ROOT ) );
	const variants = new Map(
		manifest.assets.filter( asset => asset.path.startsWith( TEXTURE_VARIANT_ROOT ) ).map( asset => [
			asset.path,
			asset
		] )
	);
	return kinds.map( kind => {
		const variant = chooseTextureVariant( new Set( kind.features ), kind.compressed, kind.bc7 );
		let bytes = 0;
		for ( const asset of originals ) {
			const served = variant && variants.get( textureVariantPath( asset.path, variant ) );
			bytes += storedBytes( served || asset );
		}
		return { name: kind.name, variant, bytes };
	} );
}
