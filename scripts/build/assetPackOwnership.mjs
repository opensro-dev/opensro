/*
===========================================================================

assetPackOwnership.mjs - image and dedicated model pack ownership

The full pack build (assetPackGroups.mjs) and the generated-asset tests
derive the dedicated model groups from this module alone. Membership comes
from the published authority documents (roster.json, the NPC manifest),
never from directory sweeps: a stale GLB no document references stays in
the generic game-models sweep.

Image paths share one classifier between full and focused builds. Explicit
preload/minimap owners are resolved before this default classification.

Every path has exactly one owning group. The client rejects a whole pack
index that names a path twice; that happened on 2026-09-23 when the full
build swept every .glb into game-models while a focused publisher appended
its own group over the same paths.

===========================================================================
*/
import { readFile } from "node:fs/promises";
import path from "node:path";
import { npcManifestModels } from "./shared/npcManifest.mjs";
import { STALL_NETWORK_FILES } from "./data/buildStallNetworkAssets.mjs";

// Raw runtime tables are not JSON and must not depend on an extension sweep.
// HUD command/name admission and stall categories read these through packs.
export const REQUIRED_RUNTIME_TEXT_ASSETS = Object.freeze( [
	"/assets/config/command.txt",
	"/assets/textdata/abusefilter.txt",
	...STALL_NETWORK_FILES.map( name => "/assets/textdata/" + name )
] );

/*
================
requireRuntimeTextAssets

Full publications must contain these tables even when an older built tree
is reused. Partial group publishers are deliberately outside this contract.
================
*/
export function requireRuntimeTextAssets( paths ) {
	const available = new Set( paths.map( name => name.toLowerCase() ) );
	const missing = REQUIRED_RUNTIME_TEXT_ASSETS.filter( name => !available.has( name ) );
	if ( missing.length ) {
		throw new Error(
			`Missing required runtime asset(s): ${missing.join( ", " )}. Rebuild asset data before release.`
		);
	}
}

// The port-only v1.696 interface option's roots (#5118, #5148): its art,
// .2dt layouts, resinfo layouts and English text. The option is off by
// default, so they pack in one lazy group, never pinned at startup.
export const V1696_INTERFACE_GROUP = "v1696-interface";
const V1696_INTERFACE_PREFIXES = [
	"/assets/images/v1696/",
	"/assets/data/res-ui-v1696/",
	"/assets/cif/layouts-v1696/",
	"/assets/data/v1696-text/"
];

/*
================
isV1696InterfaceAsset
================
*/
export function isV1696InterfaceAsset( publicPath ) {
	const lower = publicPath.toLowerCase();
	return V1696_INTERFACE_PREFIXES.some( prefix => lower.startsWith( prefix ) );
}

// The minimap tile folders (native CIFMinimap paths under Media's interface art).
const MISSION_MINIMAP_PREFIXES = [
	"/assets/images/media_extracted/minimap/",
	"/assets/images/media_extracted/minimap_d/"
];

// Native texture containers preserve authored mip levels alongside ordinary images.
export const IMAGE_ASSET_EXTENSIONS = [ ".png", ".jpg", ".jpeg", ".dds", ".webp", ".cur", ".texture" ];

/*
================
isImageAsset
================
*/
export function isImageAsset( publicPath ) {
	return IMAGE_ASSET_EXTENSIONS.some( ( extension ) => publicPath.toLowerCase().endsWith( extension ) );
}

/*
================
imagePackGroup

Default owner for an image without an explicit preload or existing owner.
Load mode controls persistent-cache pinning; all groups are read on demand.
================
*/
export function imagePackGroup( publicPath ) {
	const lower = publicPath.toLowerCase();
	// Port-only re-encodings for devices without BC (textures/buildTextureVariants
	// .mjs): their own lazy group, so a BC device never fetches them.
	if ( lower.startsWith( "/assets/texture-variants/astc/" ) ) return "texture-variants-astc";
	// Port-only BC7 re-encodings of the BC2 textures (#2060,
	// textures/buildBc7TextureVariants.mjs): their own lazy group, so a
	// device with the row off never fetches them.
	if ( lower.startsWith( "/assets/texture-variants/bc7/" ) ) return "texture-variants-bc7";
	if ( isV1696InterfaceAsset( lower ) ) return V1696_INTERFACE_GROUP;
	if ( lower.startsWith( "/assets/world/outdoor/" ) ) return "outdoor-world";
	if ( lower.startsWith( "/assets/world/" ) ) return "world-textures";
	if ( lower.startsWith( "/assets/images/map_extracted/tile2d/" ) ) return "map-tiles";
	if ( lower.startsWith( "/assets/images/media_extracted/icon/" ) ) return "ui-icons";
	if ( lower.startsWith( "/assets/images/particles_extracted/textures/" ) ) return "particle-textures";
	// Every minimap tile, whichever step published it: the retail tiles
	// (copyMissionMinimapTileImages) and the later client's Ch'in Tomb floors
	// (import_vsro_tomb_minimap.py, minimap_d/jinsi). The tomb tiles had no
	// rule here and fell to the startup game-images group.
	if ( MISSION_MINIMAP_PREFIXES.some( ( prefix ) => lower.startsWith( prefix ) ) ) return "mission-minimap";
	return "game-images";
}

/*
================
unique
================
*/
function unique( paths ) {
	return [ ...new Set( paths.filter( ( value ) => typeof value === "string" && value ) ) ];
}

/*
================
equipmentModelFiles

Per-item equipment and avatar bodies, default wear and avatar auxiliaries:
everything the item catalog publishes under /assets/char/equipment/.
================
*/
export function equipmentModelFiles( dress ) {
	const entries = [
		...Object.values( dress?.equipment ?? {} ).flatMap( ( row ) =>
			Object.values( row?.bodies ?? {} ).filter( Boolean )
		),
		...Object.values( dress?.defaultWear ?? {} ),
		...Object.values( dress?.avatarAuxiliary ?? {} )
	];
	return unique( entries.map( ( entry ) => entry?.glb ) ).filter( ( glb ) => glb.includes( "/equipment/" ) );
}

/*
================
hwanModelFiles
================
*/
export function hwanModelFiles( dress ) {
	return unique( Object.values( dress?.hwan ?? {} ).map( ( entry ) => entry?.glb ) );
}

/*
================
cosModelFiles

COS (pet and transport) models and their VAT artifacts from the NPC manifest.
================
*/
export function cosModelFiles( npcManifest ) {
	const rows = Object.values( npcManifestModels( npcManifest ) ).filter( ( row ) => row?.kind === "cos" );
	return unique( rows.flatMap( ( row ) => [ row.glb, ...(row.vat ? [ row.vat.manifest, row.vat.bin ] : []) ] ) );
}

// Group name -> member derivation. Order is precedence if two documents
// ever overlap.
export const DEDICATED_MODEL_GROUPS = [
	{ name: "equipment-models", source: "roster", files: ( docs ) => equipmentModelFiles( docs.roster?.dress ) },
	{ name: "hwan-models", source: "roster", files: ( docs ) => hwanModelFiles( docs.roster?.dress ) },
	{ name: "mission-cos-models", source: "npc", files: ( docs ) => cosModelFiles( docs.npc ) }
];

/*
================
readJsonIfPresent
================
*/
async function readJsonIfPresent( filename ) {
	try {
		return JSON.parse( await readFile( filename, "utf8" ) );
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) return undefined;
		throw error;
	}
}

/*
================
collectDedicatedModelGroups

The dedicated groups for a full pack build. `available` is the case-folded
set of files that exist in the listing; a member the documents name but the
tree lacks is left out here and caught by the membership tests.
================
*/
export async function collectDedicatedModelGroups( publicRoot, available ) {
	const docs = {
		roster: await readJsonIfPresent( path.join( publicRoot, "assets", "char", "roster.json" ) ),
		npc: await readJsonIfPresent( path.join( publicRoot, "assets", "npc", "manifest.json" ) )
	};
	const claimed = new Set();
	const groups = [];
	for ( const declaration of DEDICATED_MODEL_GROUPS ) {
		const files = declaration
			.files( docs )
			.filter( ( file ) => available.has( file.toLowerCase() ) && !claimed.has( file.toLowerCase() ) );
		for ( const file of files ) claimed.add( file.toLowerCase() );
		if ( files.length ) groups.push( { name: declaration.name, load: "lazy", files } );
	}
	return { groups, claimed };
}
