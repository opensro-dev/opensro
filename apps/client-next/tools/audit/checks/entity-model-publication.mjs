/*
===========================================================================

entity-model-publication.mjs - every published NPC and drop model through the worker's own decoder

Run by the BSR audit (pnpm audit:bsr --verify; --packed reads the packs).
For every model of the npc and itemdrop manifests:

- an NPC keeps its identity and its resource's clips in the animation
  catalog, unless it is original port content: the catalog joins native
  BSR animation-set records, which a port-only model has none of (#5186);
- every GLB it names (the model and its material variants) decodes with
  the worker's model decoder, every animation channel finite;
- every clip an animation binding names is in the delivered GLB;
- a VAT's manifest names its source GLB and binary by path, hash and
  length.

A packed read must equal the loose rebuild while one exists. Each failure
is an issue row; any issue fails the check. Writes
temp/artifacts/bsr-parity/model-publication-<loose|packed>.json.

===========================================================================
*/
import { CROW_EGG_BSR } from "../../../../../scripts/build/char/crowEgg.mjs";
import { npcManifestModels } from "../../../../../scripts/build/shared/npcManifest.mjs";
import { readPackedAssetBytesSync, readPublishedAssetBytesSync } from "../../../../../scripts/lib/publishedAsset.mjs";
import { loadClientModule, reportFolder, sha256, writeReport } from "../harness.mjs";

const DECODER = "src/engine/runtime/assets/worker/model/model.ts";
const CATALOG = "/assets/npc/animation-catalog.json";
const DOMAINS = [ "npc", "itemdrop" ];
const PACKED = process.argv.includes( "--packed" );
// Port-only NPC resources: original models the bake appends with no native
// BSR animation set, so the retail animation catalog never lists them.
const PORT_ONLY_RESOURCES = new Set( [ CROW_EGG_BSR ] );

/*
================
read

A published asset's bytes. The published bytes are the loose rebuild
while one exists, else the same pack member, so a packed read differs
only from a newer rebuild.
================
*/
function read( url ) {
	const bytes = (PACKED ? readPackedAssetBytesSync : readPublishedAssetBytesSync)( url );
	if ( PACKED && !bytes.equals( readPublishedAssetBytesSync( url ) ) ) {
		throw Error( "Packed delivery differs from rebuilt asset: " + url );
	}
	return bytes;
}

/*
================
checkCatalog

An NPC row keeps its identity and its resource's clips in the catalog.
A port-only resource is not a native record and is not in it.
================
*/
function checkCatalog( catalog, key, row ) {
	if ( PORT_ONLY_RESOURCES.has( row.bsr ) ) return;
	if ( Number.isInteger( row.refObjId ) && catalog.models[key]?.refObjId !== row.refObjId ) {
		throw Error( "Animation catalog lost model identity" );
	}
	const resource = catalog.resources[row.bsr];
	const clipsKept = resource && resource.glb === row.glb &&
		row.clips.every( name => resource.animations.some( a => a.role === name ) );
	if ( !clipsKept ) throw Error( "Animation catalog lost resource clips" );
}

/*
================
decodeModel

One GLB through the worker's decoder, every channel value finite; its
identity and clip names.
================
*/
function decodeModel( decoder, url ) {
	const bytes = read( url ), model = decoder.character( decoder.decode( bytes ) );
	for ( const clip of model.clips ) {
		const data = clip.channels.flatMap( channel => [ channel.times, channel.values ] );
		if ( data.some( values => values.some( n => !Number.isFinite( n ) ) ) ) {
			throw Error( "Non-finite animation channel " + clip.name );
		}
	}
	return { sha256: sha256( bytes ), bytes: bytes.length, clips: model.clips.map( c => c.name ) };
}

/*
================
checkBindings

Every bound clip is in the delivered GLB. Each binding counts as it is
checked, the one that fails included.
================
*/
function checkBindings( state, model, bindings ) {
	for ( const binding of (bindings ?? []).filter( row => row.clip ) ) {
		state.bindings++;
		if ( !model.clips.includes( binding.clip ) ) {
			throw Error( "Bound clip absent from delivered GLB: " + binding.clip );
		}
	}
}

/*
================
checkVat

A VAT manifest names its source GLB and its binary exactly.
================
*/
function checkVat( vat, model ) {
	const manifest = JSON.parse( read( vat.manifest ) ), bin = read( vat.bin );
	const source = manifest.source;
	if ( source?.glb !== vat.glb || source?.sha256 !== model.sha256 || source?.byteLength !== model.bytes ) {
		throw Error( "VAT source identity is stale" );
	}
	const binary = manifest.bin;
	if ( binary?.path !== vat.bin || binary?.sha256 !== sha256( bin ) || binary?.byteLength !== bin.length ) {
		throw Error( "VAT binary identity mismatch" );
	}
}

/*
================
checkRow

One manifest row; state holds the models and VATs already checked and
the binding count.
================
*/
function checkRow( state, domain, key, row ) {
	if ( domain === "npc" ) checkCatalog( state.catalog, key, row );
	for ( const url of [ row.glb, ...Object.values( row.materialVariants ?? {} ) ] ) {
		if ( !state.models.has( url ) ) state.models.set( url, decodeModel( state.decoder, url ) );
		checkBindings( state, state.models.get( url ), row.animationBindings );
	}
	if ( !row.vat || state.vats.has( row.vat.manifest ) ) return;
	checkVat( { ...row.vat, glb: row.glb }, state.models.get( row.glb ) );
	state.vats.add( row.vat.manifest );
}

/*
================
main
================
*/
async function main() {
	const { createModelDecoder } = await loadClientModule( DECODER );
	const state = {
		decoder: createModelDecoder(),
		catalog: JSON.parse( read( CATALOG ) ),
		models: new Map(),
		vats: new Set(),
		bindings: 0
	};
	const rows = DOMAINS.flatMap( domain =>
		Object.entries( npcManifestModels( JSON.parse( read( `/assets/${domain}/manifest.json` ) ) ) )
			.map( ( [key, row] ) => ({ domain, key, row }) )
	);
	const issues = [];
	for ( const { domain, key, row } of rows ) {
		try {
			checkRow( state, domain, key, row );
		} catch ( error ) {
			issues.push( { domain, key, error: String( error ) } );
		}
	}
	const report = {
		delivery: PACKED ? "packed" : "loose-preferred",
		models: state.models.size,
		vats: state.vats.size,
		bindings: state.bindings,
		issues
	};
	writeReport( reportFolder( "bsr-parity" ), report, `model-publication-${PACKED ? "packed" : "loose"}.json` );
	console.log( JSON.stringify( report, null, 2 ) );
	if ( issues.length ) process.exitCode = 1;
}

await main();
