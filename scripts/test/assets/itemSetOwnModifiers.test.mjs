/*
===========================================================================

itemSetOwnModifiers.test.mjs - every item set publishes its own BSR modifiers

#4753: a worn item's own BSR material, texture and multi-texture modifiers
drive their BMT subset natively, but buildItemSetGlb published them for the
Devil's Spirit costume alone (#4407). These tests pin the all-item rule and
its v1.150 census: no v1.150 worn-item BSR carries such a modifier, so the
default flip changed no published byte - and the census names the first
carrier the day one appears. The mechanism test wears the EU adventurer's
own BSR as an item piece: measured carrying two material modifiers, it is
the positive control that one modifier reaches an item mesh.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";

import { loadEquipmentRecords } from "../../build/char/equipmentVisualRecords.mjs";
import { buildItemSetGlb, createDonorPool } from "../../build/char/itemAttachments.mjs";
import { resolveRoster } from "../../build/char/resolveCharRoster.mjs";
import { loadDataAsset } from "../../build/shared/jmxAssetIO.mjs";
import { materialBsrModifiers } from "../../build/shared/bsrModifiers.mjs";
import { parseJmxResourceBsr } from "../../build/world/objects/formats.mjs";

// A worn item with an environment modifier and no own modifiers (measured
// against the v1.150 tree): ITEM_EU_SWORD_01_A_DEF's BSR.
const ENV_ITEM_BSR = "res/item/europe/weapon/sword_01.bsr";
// The positive control, worn as an item piece below: the EU adventurer's
// own BSR, measured carrying two material modifiers.
const MODIFIER_ITEM_BSR = "res/char/europe/europeman_adventurer.bsr";
// The donor body both conversions wear their pieces on.
const DONOR_RACE = "EU";
const DONOR_SEX = "M";
// GLB framing: a 12-byte header, then the JSON chunk's length and type.
const GLB_CHUNK_LENGTH_OFFSET = 12;
const GLB_JSON_OFFSET = 20;
// The dual-wield TypeID4s and the harp's, from buildEquipmentVisuals.
const WEAPON_TYPE_ID3 = 6;
const DUAL_TYPE_ID4 = [ 9, 13 ];
const HARP_TYPE_ID4 = 14;

/*
================
glbJson

The JSON chunk of a GLB byte string.
================
*/
function glbJson( bytes ) {
	const jsonLength = bytes.readUInt32LE( GLB_CHUNK_LENGTH_OFFSET );
	return JSON.parse( bytes.subarray( GLB_JSON_OFFSET, GLB_JSON_OFFSET + jsonLength ).toString( "utf8" ) );
}

/*
================
ownModifierMaterials

The materials of a built GLB carrying at least one of their BSR's own
material, texture or multi-texture modifiers.
================
*/
function ownModifierMaterials( bytes ) {
	return (glbJson( bytes ).materials ?? []).filter( ( material ) =>
		Object.values( material.extras?.sroBsrModifiers ?? {} )
			.some( ( list ) => Array.isArray( list ) && list.length > 0 )
	);
}

/*
================
buildSetBytes

One item-set conversion with the bytes captured instead of published.
extra overrides buildItemSetGlb options (the ownModifiers opt-out).
================
*/
async function buildSetBytes( found, itemBsrPath, extra = {} ) {
	let captured = null;
	const entry = await buildItemSetGlb( {
		tag: "test",
		key: "ITEM_SET_OWN_MODIFIERS",
		...found,
		pieces: [ { part: "EQ0", itemBsrPath } ],
		outSubdir: "equipment",
		write: ( _diskPath, bytes ) => {
			captured = bytes;
		},
		...extra
	} );
	assert.ok( entry && captured, `conversion produced a GLB: ${itemBsrPath}` );
	return captured;
}

// The default-wear bodies (buildDefaultWear's formula): region, material
// variant, body.
const DEFAULT_WEAR_BODIES = [
	[ "china", "00", "man" ],
	[ "china", "00", "woman" ],
	[ "europe", "01", "man" ],
	[ "europe", "01", "woman" ]
];
// The default-wear families and parts (buildDefaultWear).
const DEFAULT_WEAR_SETS = [
	[ "clothes", "ba" ],
	[ "clothes", "la" ],
	[ "light", "ba" ],
	[ "light", "la" ]
];

/*
================
defaultWearBsrPaths

The default and fortress wear BSRs, by buildDefaultWear's own formula.
================
*/
function defaultWearBsrPaths() {
	const paths = DEFAULT_WEAR_BODIES.flatMap( ( [region, variant, body] ) =>
		DEFAULT_WEAR_SETS.map( ( [family, part] ) =>
			`res/item/${region}/${body}_item/${family}_${variant}_${part}.bsr`
		)
	);
	paths.push( "res/item/etc/fort_man.bsr", "res/item/etc/fort_woman.bsr" );
	return paths;
}

/*
================
wornItemBsrPaths

Every distinct BSR the equipment conversion touches: each itemdata row's
resolved model, the dual and harp variants buildEquipmentVisuals derives,
and the default and fortress wear.
================
*/
function wornItemBsrPaths() {
	const paths = new Set();
	for ( const row of loadEquipmentRecords().values() ) {
		if ( !row.resolvedModel ) continue;
		paths.add( row.resolvedModel );
		if ( row.tid[2] !== WEAPON_TYPE_ID3 ) continue;
		if ( DUAL_TYPE_ID4.includes( row.tid[3] ) ) {
			paths.add( row.resolvedModel.replace( /\.bsr$/, "_r.bsr" ) );
			paths.add( row.resolvedModel.replace( /\.bsr$/, "_l.bsr" ) );
		}
		if ( row.tid[3] === HARP_TYPE_ID4 ) paths.add( row.resolvedModel.replace( /\.bsr$/, "_f.bsr" ) );
	}
	for ( const path of defaultWearBsrPaths() ) paths.add( path );
	return [ ...paths ];
}

/*
================
ownModifierCarriers

The worn-item BSRs carrying at least one own material, texture or
multi-texture modifier, and how many BSRs were read at all.
================
*/
async function ownModifierCarriers( paths ) {
	const carriers = [];
	let parsed = 0;
	for ( const path of paths ) {
		let buf;
		try {
			buf = await loadDataAsset( path );
		} catch {
			continue; // a dual's base name: only its _r/_l variants exist
		}
		const own = materialBsrModifiers( parseJmxResourceBsr( buf, path ).modifiers );
		parsed += 1;
		if ( Object.values( own ).some( ( list ) => list.length > 0 ) ) carriers.push( path );
	}
	return { carriers, parsed };
}

test("no v1.150 worn-item BSR carries its own material, texture or multi-texture modifier", async () => {
	const { carriers, parsed } = await ownModifierCarriers( wornItemBsrPaths() );
	// The enumeration really read the tree (983 BSRs when measured).
	assert.ok( parsed >= 900, `census read only ${parsed} BSRs` );
	assert.deepEqual( carriers, [] );
});

test("an item set publishes its piece's own modifiers by default", async () => {
	const found = await createDonorPool( resolveRoster().resolved )( DONOR_RACE, DONOR_SEX );
	const published = await buildSetBytes( found, MODIFIER_ITEM_BSR );
	assert.ok( ownModifierMaterials( published ).length > 0, "the default publishes the piece's modifiers" );
	const withheld = await buildSetBytes( found, MODIFIER_ITEM_BSR, { ownModifiers: false } );
	assert.equal( ownModifierMaterials( withheld ).length, 0 );
});

test("a v1.150 item set's GLB is unchanged by the rule", async () => {
	const found = await createDonorPool( resolveRoster().resolved )( DONOR_RACE, DONOR_SEX );
	const published = await buildSetBytes( found, ENV_ITEM_BSR );
	const withheld = await buildSetBytes( found, ENV_ITEM_BSR, { ownModifiers: false } );
	assert.ok( published.equals( withheld ), "the sword's GLB is byte-identical either way" );
});
