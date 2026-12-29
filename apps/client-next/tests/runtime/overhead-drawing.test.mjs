/*
===========================================================================

overhead-drawing.test.mjs - what stands over a character, and where

Every letter is 6 wide and every line 12 high here (noted-paint.mjs), so the
places below are worked out by hand.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { layout, node, painted } from "../helpers/noted-paint.mjs";

const UI = "../../src/engine/runtime/ui/hud/";
const { drawOverheads } = await import( UI + "overheads.ts" );
const { drawSpeechBoards } = await import( UI + "speech-boards.ts" );
const { defaultGameOptions } = await import( "../../src/engine/foundation/gameplay/game-options.ts" );

const PLAYER = { gid: 2, kind: "player", name: "Neighbour", regionId: 1, x: 5, y: 0, z: 0 };
const STATUS_PAGES = {
	ifquickstatewnd: layout(
		...[ "BACKGROUND", "HP", "MP" ].map( ( n, i ) => node( i, { name: "GDR_QUICK_STATE_WND_" + n } ) )
	),
	ifquickstatehalfwnd: layout(
		...[ "BACKGROUND", "HP" ].map( ( n, i ) => node( 10 + i, { name: "GDR_QUICK_STATE_HARF_WND_" + n } ) )
	)
};
const LOW = { stallY: -60, guildY: -20, statusY: -40, guildColor: [ 0, 1, 0, 1 ] };

/*
================
over

What is drawn over entity while lines stand above its name.
================
*/
function over( entity, lines = {}, more = {} ) {
	const local = { ...PLAYER, gid: 1, kind: "local-player", name: "Me" };
	const view = {
		entities: [ entity ],
		local,
		game: { localGid: 1, pose: null, vitals: [], ...more.game },
		options: defaultGameOptions(),
		overheads: new Map( [ [ entity.gid, { ...LOW, ...lines } ] ] ),
		hoveredGid: null,
		characterName: "Me",
		statusPages: STATUS_PAGES,
		now: 1000,
		showIds: true,
		blind: false,
		blindCompanions: false,
		dropNames: true,
		staffFx: false,
		petGearPlate: () => null,
		...more.view
	};
	const { result, calls, frame } = painted( ( frame, draw ) => drawOverheads( frame, draw, view ) );
	return { running: result, calls, quads: frame.quads, paths: frame.paths };
}

const words = quads => quads.filter( q => "value" in q ).map( q => [ q.value, q.rect[0], q.rect[1] ] );
const pictures = quads => quads.filter( q => q.texture ).map( q => [ q.texture.split( "/" ).at( -1 ), q.rect ] );

test("a guild line carries its fortress crest after it and its own crests before it", () => {
	const entity = { ...PLAYER, guildName: "Wolves", guildId: 12, guildCrests: [ 3, 4, 5 ] };
	const view = { crestPrefix: 7, marksBase: "http://x/api/" };
	const { quads } = over( entity, { guildText: "Wolves", fortressCrest: "a/fort.png" }, { view } );
	assert.deepEqual( words( quads ), [ [ "Wolves", -18, -26 ], [ "Neighbour", -27, -6 ] ] );
	const [fortress, guild, union] = pictures( quads );
	assert.deepEqual( fortress, [ "fort.png", [ 23, -26, 16, 16 ] ] );
	assert.deepEqual( [ guild[0], union[0] ], [ "G7_12_3.crb", "A7_4_5.crb" ] );
	assert.ok( guild[1][0] < -18 && union[1][0] < -18, "both stand left of the line" );
	assert.ok( quads.every( q => q.characterAnchor === 2 ) );
});

test("no crest is asked for before the shard has named its crest files", () => {
	const entity = { ...PLAYER, guildName: "Wolves", guildId: 12, guildCrests: [ 3, 4, 5 ] };
	const { paths } = over( entity, { guildText: "Wolves" } );
	assert.deepEqual( paths.filter( path => path.endsWith( ".crb" ) ), [] );
});

test("the marks stand outside the titles and the name, on one plate", () => {
	const entity = { ...PLAYER, visualFlags: 1, activeJob: 1 };
	const { quads } = over( entity, { tierText: "Gold", hwanText: "Hero" } );
	const line = words( quads ), [beginner, job] = pictures( quads );
	assert.deepEqual( line.map( w => w[0] ), [ "Gold", "Hero", "*Neighbour" ] );
	const [gold, hero, name] = line.map( w => w[1] );
	assert.ok( gold + 24 < hero && hero + 24 < name, "in order, none on another" );
	const end = name + 60, plate = quads.find( q => q.texture === "" );
	assert.deepEqual( plate.rect, [ gold - 1, -7, end - gold + 2, 14 ] );
	assert.deepEqual( beginner[1], [ gold - 21.5, -7.5, 16, 16 ] );
	assert.deepEqual( job[1], [ end + 5.5, -7.5, 16, 16 ] );
});

test("a duel's emblem stands before the name and pushes it aside", () => {
	const { quads } = over( PLAYER, { duelMark: { path: "a/tiger.png", size: 20 } } );
	const [emblem] = pictures( quads ), [name] = words( quads );
	assert.equal( emblem[0], "tiger.png" );
	assert.ok( emblem[1][0] + 20 < name[1] );
});

test("the small status window has a mana bar only when mana is known", () => {
	const bars = status => over( PLAYER, { status } ).calls.authoredImage.map( c => [ c.node.name, c.fraction, c.oy ] );
	assert.deepEqual( bars( { hp: 0.5, mp: 0.25 } ), [
		[ "GDR_QUICK_STATE_WND_BACKGROUND", undefined, -40 ],
		[ "GDR_QUICK_STATE_WND_HP", 0.5, -40 ],
		[ "GDR_QUICK_STATE_WND_MP", 0.25, -40 ]
	] );
	assert.deepEqual( bars( { hp: 0 } ), [
		[ "GDR_QUICK_STATE_HARF_WND_BACKGROUND", undefined, -40 ],
		[ "GDR_QUICK_STATE_HARF_WND_HP", 0, -40 ]
	] );
});

test("with names switched off only the dress bar is left, and it keeps the frames coming", () => {
	const entity = { ...PLAYER, actionProgress: { seconds: 10, startedAtMs: 0 } };
	const { running, quads } = over( entity, {}, { view: { showIds: false } } );
	assert.equal( running, true );
	assert.deepEqual( quads.map( q => [ q.rect[0], q.rect[1], Math.round( q.rect[2] * 10 ) / 10, q.occlusion ] ), [ [
		-24,
		10,
		43.2,
		"none"
	] ] );
	assert.equal( over( entity, {}, { view: { now: 10000 } } ).running, false, "the time is up" );
});

test("holding V hides players, and other players' companions only on the option", () => {
	const pet = { ...PLAYER, kind: "cos", ownerGid: 5, ownerName: "Owner" };
	const shown = ( entity, view ) => over( entity, { guildText: "Wolves" }, { view } ).quads.length > 0;
	assert.equal( shown( PLAYER, { blind: true } ), false );
	assert.equal( shown( pet, { blind: true } ), true );
	assert.equal( shown( pet, { blind: true, blindCompanions: true } ), false );
	assert.equal( shown( pet, { blindCompanions: true } ), true, "V is not held" );
});

test("a dropped item's name shows through walls", () => {
	const drop = { ...PLAYER, kind: "item", name: "Potion", groundItem: { typeFlags: 0x6c, goldAmount: 0, tint: 0 } };
	const { quads } = over( drop );
	assert.deepEqual( words( quads ), [ [ "Potion", -18, -6 ] ] );
	assert.ok( quads.length === 2 && quads.every( q => q.occlusion === "none" && q.characterAnchor === 2 ) );
});

test("a speech board grows upwards from its place and breaks between words", () => {
	const text = "this line is far too long to stand on one row", spoken = new Map( [ [ 2, { text, channel: 1 } ] ] );
	const { frame } = painted( frame => drawSpeechBoards( frame, spoken, new Map( [ [ 2, { speechY: -30 } ] ] ) ) );
	const lines = words( frame.quads );
	assert.equal( lines.length, 2 );
	assert.equal( lines.map( l => l[0].trim() ).join( " " ), text );
	assert.deepEqual( lines.map( l => l[2] ), [ -64, -52 ], "the last row ends 10 above the place" );
});
