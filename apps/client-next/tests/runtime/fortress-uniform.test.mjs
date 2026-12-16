/*
===========================================================================

fortress-uniform.test.mjs - live players entering and leaving a siege

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";
const { assembleEquipmentAppearance } = await import( "../../src/engine/foundation/animation/equipment-appearance.ts" );
const { dress } = readPublishedAssetJsonSync( "/assets/char/roster.json" );

for ( const prefix of [ "CH_M", "CH_W", "EU_M", "EU_W" ] ) {
	test( prefix + " wears the siege and arena uniforms and restores its default garments", () => {
		const [race, sex] = prefix.split( "_" );
		const resource = { codename: `CHAR_${race}_${sex === "M" ? "MAN" : "WOMAN"}_PROBE` };
		/** @type {readonly string[]} */
		let committedWear = [];
		for ( const fortressIndex of [ -1, 0, 3, 4, -1 ] ) {
			const result = assembleEquipmentAppearance( {
				resource,
				dress,
				equipment: [],
				avatars: [],
				hwanHair: false,
				mounted: false,
				weaponHidden: false,
				shieldHidden: false,
				attachmentsHidden: false,
				fortressIndex,
				player: true,
				ownerless: false,
				committedWear,
				freezeWear: false
			} );
			committedWear = result.defaultWear;
			const expected = fortressIndex === -1 ?
				[ "clothes_BA", "clothes_LA" ].map( name => dress.defaultWear[prefix + "_" + name].glb ) :
				[ dress.fortressWear[prefix + "_" + fortressIndex].glb ];
			assert.deepEqual( result.parts.map( p => p.model ), expected );
		}
	} );
}
