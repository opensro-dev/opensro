/*
===========================================================================

monster-nameplate.test.mjs - auxiliary party status is independent of grade

Keep the nameplate mark attached to the native auxiliary byte across all
monster grades, and never infer it from a name, target selection or skin.
Port-only, custom: a reference row's name emblem (the Enraged uniques)
takes the same slot, and its shorter name shows only while it draws.

===========================================================================
*/

import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { defined } from "../helpers/defined.mjs";

const { monsterDrawnEmblem, monsterEmblemPath, monsterNameplateMark, monsterPartyNameplate, monsterShownName } =
	await import(
		"../../src/engine/foundation/ui/monster-nameplate.ts"
	);
const { referenceNameEmblem } = await import( "../../src/engine/foundation/gameplay/entity-name-emblem.ts" );
const monster = { gid: 2, refObjId: 10, kind: "monster", regionId: 1, x: 0, y: 0, z: 0, heading: 0, name: "Graesp" };

test("party marks cover every base grade and move with measured name width", () => {
	for ( let rarity = 0; rarity < 16; rarity++ ) {
		const mark = monsterPartyNameplate( { ...monster, rarity, rarityAuxIcon: 1 }, [ 50, 14 ] );
		assert.ok( mark );
		assert.deepEqual( mark.rect, [ -46.5, -8.5, 16, 16 ] );
		assert.ok( mark.path.endsWith( "/europe_partymob.texture" ) );
	}
	assert.equal( monsterPartyNameplate( { ...monster, rarityAuxIcon: 1 }, [ 80, 14 ] )?.rect[0], -61.5 );
});

test("ordinary monsters and other entity kinds cannot inherit a party icon", () => {
	for ( const rarityAuxIcon of [ undefined, 0, 2, 15 ] ) {
		assert.equal( monsterPartyNameplate( { ...monster, rarityAuxIcon }, [ 50, 14 ] ), null );
	}
	for ( const kind of [ "player", "local-player", "npc", "cos", "ground-item" ] ) {
		assert.equal( monsterPartyNameplate( { ...monster, kind, rarityAuxIcon: 1 }, [ 50, 14 ] ), null );
	}
	assert.equal( monsterPartyNameplate( { ...monster, rarityAuxIcon: 1 }, [ 50, 0 ] ), null );
});

// The STR Enraged row's emblem, as the server publishes it.
const STR_ROW = {
	texture: "Media/icon/item/etc/mall_vip_scroll_str.ddj",
	name: "Enraged Tiger Girl",
	label: "STR",
	labelColor: [ 1, 0.42, 0.34 ]
};

test("a catalog emblem is an archive icon, a name, a short label and a unit RGB", () => {
	assert.equal( referenceNameEmblem( undefined ), undefined );
	const emblem = defined( referenceNameEmblem( STR_ROW ) );
	assert.ok( emblem.path.endsWith( "/Media_extracted/icon/item/etc/mall_vip_scroll_str.texture" ) );
	assert.deepEqual( { ...emblem, path: "" }, {
		path: "",
		name: STR_ROW.name,
		label: "STR",
		labelColor: STR_ROW.labelColor
	} );
	for (
		const bad of [
			null,
			{ ...STR_ROW, texture: "Media/../secret.ddj" },
			{ ...STR_ROW, texture: "Media/icon/A.ddj" },
			{ ...STR_ROW, texture: "media/icon/a.ddj" },
			{ ...STR_ROW, texture: "Media/icon/a.png" },
			{ ...STR_ROW, texture: "Media/" + "a".repeat( 130 ) + ".ddj" },
			{ ...STR_ROW, name: " " },
			{ ...STR_ROW, name: "x".repeat( 65 ) },
			{ ...STR_ROW, label: "" },
			{ ...STR_ROW, label: "TOO LONG!" },
			{ ...STR_ROW, labelColor: [ 1, 0 ] },
			{ ...STR_ROW, labelColor: [ 1, 0, 2 ] }
		]
	) assert.throws( () => referenceNameEmblem( bad ), /Invalid entity reference name emblem/, JSON.stringify( bad ) );
});

test("an emblem takes the party mark's slot and is requested before it loads", () => {
	const nameEmblem = defined( referenceNameEmblem( STR_ROW ) );
	const enraged = { ...monster, name: "[STR] Enraged Tiger Girl", rarity: 3, nameEmblem };
	const mark = monsterNameplateMark( enraged, [ 50, 14 ] );
	assert.deepEqual( mark, { path: nameEmblem.path, rect: [ -46.5, -8.5, 16, 16 ] } );
	assert.equal( monsterNameplateMark( enraged, [ 50, 0 ] ), null );
	// Without an emblem the mark is the native party mark, or none.
	assert.deepEqual(
		monsterNameplateMark( { ...monster, rarityAuxIcon: 1 }, [ 50, 14 ] ),
		monsterPartyNameplate( { ...monster, rarityAuxIcon: 1 }, [ 50, 14 ] )
	);
	assert.equal( monsterNameplateMark( monster, [ 50, 14 ] ), null );
});

test("the shorter name shows only while the emblem's image is loaded", () => {
	const nameEmblem = defined( referenceNameEmblem( STR_ROW ) );
	const enraged = { ...monster, name: "[STR] Enraged Tiger Girl", nameEmblem };
	assert.equal( monsterEmblemPath( enraged ), nameEmblem.path );
	assert.equal( monsterDrawnEmblem( enraged, true ), nameEmblem );
	assert.equal( monsterShownName( enraged, true ), "Enraged Tiger Girl" );
	assert.equal( monsterDrawnEmblem( enraged, false ), undefined );
	assert.equal( monsterShownName( enraged, false ), "[STR] Enraged Tiger Girl" );
	// Native monsters and other kinds keep their own name and request nothing.
	assert.equal( monsterEmblemPath( monster ), "" );
	assert.equal( monsterShownName( monster, true ), "Graesp" );
	assert.equal( monsterEmblemPath( { ...enraged, kind: "npc" } ), "" );
	assert.equal( monsterShownName( { ...enraged, kind: "npc" }, true ), "[STR] Enraged Tiger Girl" );
});
