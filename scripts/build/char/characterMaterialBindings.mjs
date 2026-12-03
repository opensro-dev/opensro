/*
===========================================================================

characterMaterialBindings.mjs - native material sources for published actors

Every character GLB the roster references records the native BSR it was
converted from: a model its `source`, an attachment one `sources` entry per
part (buildItemSetGlb and the private-skeleton builders). This module turns
that provenance into the native material flags and environment modifiers the
oracle test compares the published GLB against. It never re-derives which
items exist, so the published catalog and its oracle cannot drift apart.

===========================================================================
*/
import { parseJmxResourceBsr } from "../world/objects/formats.mjs";
import { loadDataAsset, loadMaterialTextures } from "../shared/jmxAssetIO.mjs";
import { selectItemMaterialPaths } from "./itemAttachments.mjs";

/*
================
publishedCharacterAssets

Every GLB the roster references, with its recorded provenance. Walks the
whole dress section, so a catalog added later is covered without a change
here, including a variant nested inside a published entry (the port-only
Moonlit Ash `moonlit` model under its body entry). A referenced GLB without
provenance is an error. A GLB is named by its bytes, so two native files
that convert alike publish one GLB (heavy_11_ha.bsr under common/ and
china/ woman_item): each distinct source set is kept, and the bindings
require them to agree. Map<glb, sources[]>.
================
*/
export function publishedCharacterAssets( roster ) {
	const assets = new Map();
	function record( glb, sources ) {
		const known = assets.get( glb ) ?? [];
		const text = JSON.stringify( sources );
		if ( known.some( previous => JSON.stringify( previous ) === text ) ) return;
		assets.set( glb, [ ...known, sources ] );
	}
	for ( const model of roster.models ) {
		if ( typeof model.source !== "string" ) throw Error( "Unbound published model " + model.glb );
		const sources = { "*": { bsr: model.source } };
		record( model.glb, sources );
		if ( model.previewGlb ) record( model.previewGlb, sources );
	}
	const pending = [ roster.dress ];
	while ( pending.length ) {
		const node = pending.pop();
		if ( !node || typeof node !== "object" ) continue;
		if ( typeof node.glb === "string" ) {
			if ( !node.sources || typeof node.sources !== "object" ) {
				throw Error( "Unbound published item " + node.glb );
			}
			const sources = {};
			for ( const [part, source] of Object.entries( node.sources ) ) sources["part:" + part] = source;
			record( node.glb, sources );
		}
		for ( const [key, value] of Object.entries( node ) ) {
			// A part's provenance is not itself a published entry.
			if ( key !== "sources" ) pending.push( value );
		}
	}
	return assets;
}

/*
================
characterMaterialBindings

Resolves each published asset's recorded sources to native materials:
Map<glb, Map<meshKey, { bsrPath, materials, environmentModifiers }>>. A GLB
published from more than one source set binds the first; every other set
must resolve each mesh to the same material flags and modifiers, or the
one GLB could not honour both and the build is wrong.
================
*/
export async function characterMaterialBindings( roster ) {
	const result = new Map(), cache = new Map();
	async function load( source ) {
		const key = source.bsr + "#" + (source.materialSetId ?? "");
		if ( cache.has( key ) ) return cache.get( key );
		const bsr = parseJmxResourceBsr( await loadDataAsset( source.bsr ), source.bsr );
		const materials = await loadMaterialTextures(
			selectItemMaterialPaths( bsr, source.materialSetId, source.bsr )
		);
		const value = {
			bsrPath: source.bsr,
			materials,
			environmentModifiers: bsr.modifiers?.environmentModifiers ?? []
		};
		cache.set( key, value );
		return value;
	}
	async function bind( sources ) {
		const binding = new Map();
		for ( const [meshKey, source] of Object.entries( sources ) ) binding.set( meshKey, await load( source ) );
		return binding;
	}
	for ( const [glb, sourceSets] of publishedCharacterAssets( roster ) ) {
		const binding = await bind( sourceSets[0] );
		for ( const other of sourceSets.slice( 1 ) ) {
			if ( !sameMaterials( binding, await bind( other ) ) ) {
				throw Error( "Conflicting native sources for " + glb );
			}
		}
		result.set( glb, binding );
	}
	return result;
}

/*
================
sameMaterials

Whether two bindings of one GLB give every mesh the same material flags
and environment modifiers (the native file paths may differ).
================
*/
export function sameMaterials( left, right ) {
	if ( left.size !== right.size ) return false;
	for ( const [meshKey, source] of left ) {
		const other = right.get( meshKey );
		if ( !other ) return false;
		if ( materialText( source ) !== materialText( other ) ) return false;
	}
	return true;
}

/*
================
materialText

A binding entry's comparable form: material names and flags, sorted, and
its modifiers.
================
*/
function materialText( source ) {
	const materials = [ ...source.materials ]
		.map( ( [name, material] ) => [ name.toLowerCase(), material.flags ] )
		.sort( ( a, b ) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0) );
	return JSON.stringify( [ materials, source.environmentModifiers ] );
}

/*
================
resolveCharacterMaterialBinding

The native material of one published primitive: its mesh's part source, or
the whole-model source, matched by material name.
================
*/
export function resolveCharacterMaterialBinding( bindings, meshName, materialName ) {
	const source = bindings.get( meshName ) ?? bindings.get( "*" );
	if ( !source ) throw Error( "Missing native part " + meshName );
	const entry = [ ...source.materials ].find( ( [name] ) => name.toLowerCase() === materialName.toLowerCase() );
	if ( !entry ) throw Error( "Missing native material " + source.bsrPath + ":" + materialName );
	return { flags: entry[1].flags, environmentModifiers: source.environmentModifiers, bsrPath: source.bsrPath };
}
