/*
===========================================================================

target-status.test.mjs - tests for target-status.ts, authored-layout.ts

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { readPublishedAssetJson } from "../../../../scripts/lib/publishedAsset.mjs";
const { targetStatus, targetDifficulty, monsterMaximumHp, fortressTargetKind, EMBLEM_NODE, EMBLEM_LABEL_NODE } =
		await import(
			"../../src/engine/foundation/ui/target-status.ts"
		),
	{ decodeAuthoredLayout } = await import( "../../src/engine/foundation/ui/authored-layout.ts" );
const layouts = Object.fromEntries(
	await Promise.all(
		[
			"iftargetwindow",
			"iftw_specialmob",
			"iftw_commonenemy",
			"iftw_player",
			"iftw_jobplayer_trijob2",
			"iftw_fortressstructure"
		].map(
			async name => [
				name,
				decodeAuthoredLayout(
					await readPublishedAssetJson( "/assets/cif/layouts/" + name + ".json" )
				)
			]
		)
	)
);
const laterLayouts = Object.fromEntries(
	await Promise.all(
		[ "iftargetwindow", "iftw_specialmob", "iftw_commonenemy" ].map(
			async name => [
				name,
				decodeAuthoredLayout(
					await readPublishedAssetJson( "/assets/cif/layouts-v1696/" + name + ".json" )
				)
			]
		)
	)
);
const entity = { gid: 1, kind: "monster", name: "Mangyang", level: 10, maxHp: 100, rarity: 0 };
const render = e => targetStatus( layouts, e, 10, 50, k => k, s => s.length * 6, "remembered.texture" );
test("target width follows the selected authored frame", () => {
	const root = layouts.iftargetwindow;
	const wide = {
		...layouts,
		iftargetwindow: {
			...root,
			GDR_TW_SPECIALMOBWND: { ...root.GDR_TW_SPECIALMOBWND, rect: [ 0, 0, 236, 78 ] }
		}
	};
	const output = defined( targetStatus( wide, entity, 10, 50, k => k, s => s.length * 6, "" ) );
	assert.equal( output.width, 236 );
	assert.equal( output.images[0].node.rect[2], 236 );
	assert.equal( defined( render( entity ) ).width, 196 );
});
test("retail difficulty thresholds and monster HP grade/party multipliers", () => {
	assert.deepEqual( [ -8, -7, -6, -4, -3, 0, 1, 5, 6 ].map( d => targetDifficulty( 10 + d, 10 ) ), [
		0,
		0,
		1,
		1,
		2,
		2,
		3,
		3,
		4
	] );
	for ( const [rarity, multiple] of [ [ 0, 1 ], [ 1, 2 ], [ 3, 1 ], [ 4, 20 ], [ 5, 100 ], [ 6, 4 ], [ 7, 30 ] ] ) {
		for ( const party of [ 0, 1 ] ) {
			assert.equal(
				monsterMaximumHp( { ...entity, rarity, rarityAuxIcon: party } ),
				100 * multiple * (party ? 10 : 1)
			);
		}
	}
	assert.equal( monsterMaximumHp( { ...entity, rarity: 2 } ), undefined );
});
test("grade 8 (imported uniques) gets the unique title and a gauge; unlisted grades still get none", () => {
	const apis = { ...entity, name: "Apis", level: 103, maxHp: 21068995, rarity: 8 };
	assert.equal( monsterMaximumHp( apis ), 21068995 );
	for ( const [hp, expected] of [ [ apis.maxHp, 1 ], [ apis.maxHp / 2, .5 ], [ 0, 0 ] ] ) {
		const output = defined( targetStatus( layouts, apis, 110, hp, k => k, s => s.length * 6, "" ) );
		const gauge = defined( output.images.find( image => image.node.name.includes( "HPGAUGE" ) ) );
		assert.equal( gauge.fraction, expected );
		assert.ok( output.gradeIcon.endsWith( "tw_icon_unique.texture" ) );
	}
	assert.equal( monsterMaximumHp( { ...entity, rarity: 2 } ), undefined );
});
test("grade 7 (the summon scroll's and Pandora's waves) gets its title, the elite icon and a full gauge", () => {
	const strong = { ...entity, name: "Yeti", level: 59, maxHp: 7059, rarity: 7 };
	assert.equal( monsterMaximumHp( strong ), 7059 * 30 );
	const output = defined( targetStatus( layouts, strong, 60, 7059 * 30, k => k, s => s.length * 6, "" ) );
	const gauge = defined( output.images.find( image => image.node.name.includes( "HPGAUGE" ) ) );
	assert.equal( gauge.fraction, 1 );
	assert.ok( output.gradeIcon.endsWith( "tw_icon_elite.texture" ) );
	assert.ok( output.texts.some( text => JSON.stringify( text ).includes( "UIIT_STT_MOB_STRONG" ) ) );
});
test("all supported target families use exclusive authored layouts and native width changes", () => {
	const monster = render( entity );
	assert.equal( defined( monster ).height, 78 );
	assert.equal( defined( monster ).width, 196 );
	assert.equal( defined( defined( monster ).images.find( i => i.node.name.includes( "HPGAUGE" ) ) ).fraction, .5 );
	assert.equal( defined( render( { ...entity, kind: "npc" } ) ).width, 236 );
	assert.equal(
		defined( defined( render( { ...entity, kind: "npc" } ) ).images.find( i => i.node.name.includes( "HPGAUGE" ) ) )
			.node.rect[2],
		208
	);
	for ( const band of [ 3, 4, 5 ] ) {
		const cos = render( { ...entity, kind: "cos", tidWord: 0x1c6 | (band << 11) } );
		assert.equal( defined( cos ).height, 36 );
		assert.ok( !defined( cos ).images.some( i => i.node.name.includes( "HPGAUGE" ) ) );
	}
	assert.equal( defined( render( { ...entity, kind: "cos", tidWord: 0x9c6 } ) ).height, 51 );
	assert.equal( defined( render( { ...entity, kind: "player", jobType: 4 } ) ).height, 36 );
	for ( const jobType of [ 1, 2, 3 ] ) {
		assert.equal(
			defined( render( { ...entity, kind: "player", jobType, countryByte9c: 1, jobGrade: 2 } ) ).height,
			58
		);
	}
	assert.equal( render( { ...entity, kind: "ground-item" } ), null );
	assert.equal( layouts.iftw_commonenemy.GDR_TWCE_GAUGE_HPGAUGE.rect[2], 168, "authored data is never mutated" );
});
test("unhandled grade retains the native dynamic icon while clearing its title", () => {
	const result = render( { ...entity, rarity: 2 } );
	assert.equal( defined( result ).gradeIcon, "remembered.texture" );
	assert.equal( defined( defined( result ).texts.find( row => row.node.name === "GDR_TWSM_TEXT_LEV" ) ).value, "" );
});
test("fortress structures and guards take the native fortress or wide NPC window", () => {
	// TypeID words: barricade 1/2/5/6, fort stone 1/2/5/1, war object 1/2/4/3, guard 1/2/4/4.
	const barricade = { ...entity, kind: "structure", tidWord: 0x2c4 | (6 << 11) };
	const stone = { ...entity, kind: "structure", tidWord: 0x2c4 | (1 << 11) };
	const gem = output => defined( output.images.find( i => i.node.name.endsWith( "_GEM" ) ) ).node.texture;
	const gauge = output => defined( output.images.find( i => i.node.name.includes( "HPGAUGE" ) ) );
	assert.deepEqual(
		[ barricade, { ...entity, kind: "structure", tidWord: 0x244 | (3 << 11) }, stone ].map( fortressTargetKind ),
		[ 2, 3, 0 ]
	);
	assert.deepEqual(
		[ 4, 1, 3, 2 ].map( band => fortressTargetKind( { kind: "npc", tidWord: 0x244 | (band << 11) } ) ),
		[ 1, 1, 3, 0 ]
	);
	// 516BC0: the fortress-structure child at 236x51, HP 195, name 177.
	const fortress = defined( render( barricade ) );
	assert.equal( fortress.images[0].node.name, "GDR_TW_FORTRESSSTRUCTER" );
	assert.deepEqual( [ fortress.width, fortress.height ], [ 236, 51 ] );
	assert.equal( gauge( fortress ).node.rect[2], 195 );
	assert.equal( gauge( fortress ).fraction, .5 );
	assert.equal( defined( fortress.texts.find( t => t.node.name === "GDR_TWFS_TEXT_ID" ) ).node.rect[2], 177 );
	assert.ok( gem( fortress ).endsWith( "tw_gem_normal.texture" ) );
	assert.ok(
		gem( defined( render( { ...entity, kind: "npc", tidWord: 0x244 | (4 << 11) } ) ) ).endsWith(
			"tw_gem_player.texture"
		)
	);
	// Any other structure is a CICNonuser, not a CICNPC: 5823B0's standard
	// frame (196x51, HP 168, name 137) with the normal gem.
	const standard = defined( render( stone ) );
	assert.deepEqual( [ standard.width, standard.height ], [ 196, 51 ] );
	assert.equal( gauge( standard ).node.rect[2], 168 );
	assert.equal( defined( standard.texts.find( t => t.node.name === "GDR_TWCE_TEXT_ID" ) ).node.rect[2], 137 );
	assert.ok( gem( standard ).endsWith( "tw_gem_normal.texture" ) );
	assert.equal( layouts.iftw_fortressstructure.GDR_TWFS_GAUGE_HPGAUGE.rect[2], 50, "authored data is never mutated" );
});

test("later short companion targets use the player frame and authored name width", () => {
	const roots = layouts.iftargetwindow;
	const playerFrame = { ...roots.GDR_TW_PLAYERWND, rect: [ 0, 0, 236, 35 ], uv: [ .1, .2, .3, .4 ] };
	const later = {
		...layouts,
		iftargetwindow: {
			...roots,
			GDR_TW_PLAYERWND: playerFrame,
			GDR_TW_COMMONENEMY: { ...roots.GDR_TW_COMMONENEMY, rect: [ 0, 0, 236, 51 ] }
		},
		iftw_commonenemy: {
			...layouts.iftw_commonenemy,
			GDR_TWCE_TEXT_ID: { ...layouts.iftw_commonenemy.GDR_TWCE_TEXT_ID, rect: [ 34, 10, 170, 12 ] }
		}
	};
	const cos = { ...entity, kind: "cos", tidWord: 0x1c6 | (3 << 11) };
	const output = defined( targetStatus( later, cos, 10, 50, k => k, s => s.length * 6, "", true ) );
	assert.equal( output.width, 236 );
	assert.equal( output.height, 35 );
	assert.deepEqual( output.images[0].node.uv, playerFrame.uv );
	assert.equal( output.texts[0].node.rect[2], 170 );
	assert.ok( !output.images.some( item => item.fraction !== undefined ) );
	const native = defined( render( cos ) );
	assert.equal( native.width, 196 );
	assert.equal( native.height, 36 );
	assert.equal( native.texts[0].node.rect[2], 122 );
});

// #6124: on the v1.696 skin a full-HP monster's bar stopped at 168 of the
// frame's 208 track. The v1.696 client sizes every wide target's gauge
// 208x4 (0xbfafc0, 0xbf8a30); the native 196 frames keep 168.
test("a wide target frame carries the 208 gauge on the v1.696 skin; the narrow frame keeps 168", () => {
	const later = e => defined( targetStatus( laterLayouts, e, 10, 100, k => k, s => s.length * 6, "", true ) );
	const gauge = output => defined( output.images.find( i => i.node.name.includes( "HPGAUGE" ) ) );
	const monster = later( entity );
	assert.equal( monster.width, 236 );
	assert.deepEqual( gauge( monster ).node.rect, [ 14, 37, 208, 4 ] );
	assert.equal( gauge( monster ).fraction, 1 );
	const pet = later( { ...entity, kind: "cos", tidWord: 0x9c6 } );
	assert.equal( pet.width, 236 );
	assert.equal( gauge( pet ).node.rect[2], 208 );
	assert.equal( pet.texts[0].node.rect[2], 177 );
	assert.equal( gauge( defined( render( entity ) ) ).node.rect[2], 168 );
	assert.equal( gauge( defined( render( { ...entity, kind: "cos", tidWord: 0x9c6 } ) ) ).node.rect[2], 168 );
	assert.equal( laterLayouts.iftw_specialmob.GDR_TWSM_GAUGE_HPGAUGE.rect[2], 168, "authored data is never mutated" );
});

test("an Enraged emblem follows the grade title and its name drops the build (port-only)", () => {
	const nameEmblem = {
		path: "/assets/images/Media_extracted/icon/item/etc/mall_vip_scroll_int.texture",
		name: "Enraged Tiger Girl",
		label: "INT",
		labelColor: [ 0.45, 0.7, 1 ]
	};
	const enraged = { ...entity, name: "[INT] Enraged Tiger Girl", level: 90, rarity: 3, nameEmblem };
	for ( const later of [ false, true ] ) {
		const copy = k => k === "UIIT_STT_MOB_UNIQUE" ? "Unique" : k;
		const output = defined(
			targetStatus( later ? laterLayouts : layouts, enraged, 90, 50, copy, s => s.length * 6, "", later, true )
		);
		const name = defined( output.texts.find( row => row.node.name === "GDR_TWSM_TEXT_ID" ) );
		assert.equal( name.value, "Enraged Tiger Girl" );
		const title = defined( output.texts.find( row => row.node.name === "GDR_TWSM_TEXT_LEV" ) );
		const emblem = defined( output.images.find( image => image.node.name === EMBLEM_NODE ) );
		const label = defined( output.texts.find( row => row.node.name === EMBLEM_LABEL_NODE ) );
		const grade = defined( output.images.find( image => image.node.name === "GDR_TWSM_ICON" ) );
		assert.equal( emblem.node.texture, nameEmblem.path );
		assert.equal( label.value, "INT" );
		assert.deepEqual( label.node.color, [ 0.45, 0.7, 1, 1 ] );
		// Emblem: 16 px on the grade icon's row, 6 px after the title's measured end.
		const titleEnd = title.node.rect[0] + title.value.length * 6;
		assert.deepEqual( emblem.node.rect, [ titleEnd + 6, grade.node.rect[1], 16, 16 ] );
		// Label: 3 px after the emblem, on the title's row, inside the window.
		assert.equal( label.node.rect[0], emblem.node.rect[0] + 19 );
		assert.equal( label.node.rect[1], title.node.rect[1] );
		assert.ok( label.node.rect[0] + "INT".length * 6 <= output.width - 4, "the label stays inside the window" );
		// Nothing overlaps the grade icon, the level or the gauge.
		assert.ok( emblem.node.rect[0] > grade.node.rect[0] + grade.node.rect[2] );
		// The native frames: v1.150 196 px, v1.696 236 px wide.
		assert.equal( output.width, later ? 236 : 196 );
	}
});

test("without its loaded image an Enraged target keeps its full name and no emblem", () => {
	const nameEmblem = {
		path: "/assets/images/x.texture",
		name: "Enraged Tiger Girl",
		label: "STR",
		labelColor: [ 1, 0, 0 ]
	};
	const enraged = { ...entity, name: "[STR] Enraged Tiger Girl", rarity: 3, nameEmblem };
	for (
		const output of [
			render( enraged ),
			defined( targetStatus(
				layouts,
				enraged,
				10,
				50,
				k => k,
				s => s.length * 6,
				"",
				false,
				false
			) )
		]
	) {
		assert.equal(
			defined( output.texts.find( row => row.node.name === "GDR_TWSM_TEXT_ID" ) ).value,
			"[STR] Enraged Tiger Girl"
		);
		assert.equal( output.images.some( image => image.node.name === EMBLEM_NODE ), false );
		assert.equal( output.texts.some( row => row.node.name === EMBLEM_LABEL_NODE ), false );
	}
	// A native unique's output is unchanged by the images it is given.
	const native = { ...entity, name: "Tiger Girl", rarity: 3 };
	assert.deepEqual(
		targetStatus( layouts, native, 10, 50, k => k, s => s.length * 6, "", false, true ),
		render( native )
	);
});
