/*
===========================================================================

questMarkerArt.test.mjs - the derived quest marker colours

Port-only, custom. The weekly (purple) and seasonal (orange) markers are
v1.696 programs recoloured at build: every diffuse colour site turns by a
fixed hue while its saturation, value and alpha stay, and nothing that is
not a colour moves. A derived model reuses its base model's GLB with its
particle modifiers pointed at the derived program.

===========================================================================
*/

import assert from "node:assert/strict";
import test from "node:test";
import {
	DERIVED_QUEST_MARKERS,
	derivedQuestMarkerModels,
	derivedQuestMarkerPrograms,
	isDerivedQuestMarkerEffect,
	QUEST_MARKER_MODELS,
	recolorEffectProgram,
	shiftHue
} from "../../build/effects/questMarkerArt.mjs";
import { questMarkerCategories } from "../../build/data/buildQuestDataAsset.mjs";

// The v1.696 blue and yellow, as the programs author them ([r, g, b, a]).
const BLUE = [ 13, 179, 250, 100 ];
const YELLOW = [ 250, 212, 29, 0 ];
const GREY = [ 57, 57, 57, 250 ];

/*
================
hue
================
*/
function hue( [r, g, b] ) {
	const max = Math.max( r, g, b ), delta = max - Math.min( r, g, b );
	if ( delta === 0 ) return 0;
	const h = max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
	return (h * 60 + 360) % 360;
}

/*
================
a program with every colour site
================
*/
function program( colour ) {
	return {
		root: {
			controllers: [ {
				name: "DiffuseGraph",
				alpha: { points: [] },
				diffuse: { points: [ { time: 0, value: colour } ] }
			} ],
			children: [ {
				controllers: [ { name: "ScaleGraph", value0: 1, value1: 1 }, {
					name: "StaticEmit",
					value: [ 1, 1, 1, 0 ]
				} ],
				globalData: {
					parameters: [ { kind: "BlendDiffuseGraph", value: { points: [ { time: 0, value: colour } ] } } ]
				},
				renderProgram: [
					{ name: "SetGraphDiffuse", parameter: { kind: "FrameDiffuse", value: [ colour, colour ] } },
					{ name: "SetGraphScale", parameter: { kind: "FrameScale", value: [ [ 5, 5, 5 ] ] } }
				]
			} ]
		}
	};
}

test("the hue shift turns blue to purple and keeps alpha", () => {
	const purple = shiftHue( BLUE, 80 );
	assert.equal( Math.round( hue( purple ) ), Math.round( hue( BLUE ) + 80 ) );
	assert.equal( Math.max( ...purple.slice( 0, 3 ) ), Math.max( ...BLUE.slice( 0, 3 ) ) );
	assert.equal( purple[3], BLUE[3] );
	assert.deepEqual( shiftHue( GREY, 80 ), GREY );
});

test("every diffuse site is recoloured and nothing else moves", () => {
	const source = program( YELLOW );
	const before = JSON.stringify( source );
	const out = recolorEffectProgram( source, -22 );
	assert.equal( JSON.stringify( source ), before, "the source program is not mutated" );
	const turned = shiftHue( YELLOW, -22 );
	const child = out.root.children[0];
	assert.deepEqual( out.root.controllers[0].diffuse.points[0].value, turned );
	assert.deepEqual( child.globalData.parameters[0].value.points[0].value, turned );
	assert.deepEqual( child.renderProgram[0].parameter.value, [ turned, turned ] );
	assert.deepEqual( child.renderProgram[1].parameter.value, [ [ 5, 5, 5 ] ] );
	assert.deepEqual( child.controllers[1].value, [ 1, 1, 1, 0 ] );
});

test("the derived markers recolour the v1.696 blue and yellow under port names", () => {
	for ( const derived of DERIVED_QUEST_MARKERS ) {
		assert.ok( QUEST_MARKER_MODELS.includes( derived.base ), derived.model );
		assert.ok( derived.model.startsWith( "res/etc/port_" ), derived.model );
		assert.ok( isDerivedQuestMarkerEffect( derived.effect ), derived.effect );
		assert.ok( !isDerivedQuestMarkerEffect( derived.source ), derived.source );
	}
});

test("a derived model reuses its base GLB and points its particles at the derived program", () => {
	const base = DERIVED_QUEST_MARKERS[0];
	const models = {
		[base.base]: {
			bsr: base.base,
			glb: "/assets/skillfx/etc/quest_mark_b.glb",
			clips: [],
			particleModifiers: [ {
				kind: "static",
				entries: [ { effectPath: base.source.replace( "/", "\\" ), bone: "b" } ]
			} ]
		}
	};
	const rows = derivedQuestMarkerModels( models );
	const row = rows[base.model];
	assert.equal( row.bsr, base.model );
	assert.equal( row.glb, models[base.base].glb );
	assert.deepEqual( row.particleModifiers[0].entries, [ { effectPath: base.effect, bone: "b" } ] );
	assert.equal( models[base.base].particleModifiers[0].entries[0].bone, "b", "the base row is untouched" );
	assert.equal( Object.keys( rows ).length, 1, "a derived marker whose base is missing is not published" );
});

test("a base model whose particles never name the source program refuses", () => {
	const base = DERIVED_QUEST_MARKERS[0];
	const models = {
		[base.base]: {
			bsr: base.base,
			glb: "/x.glb",
			particleModifiers: [ { entries: [ { effectPath: "npc/other.efp" } ] } ]
		}
	};
	assert.throws( () => derivedQuestMarkerModels( models ), /names no npc\/question_mark_b\.efp/ );
});

test("the derived programs recolour only the referenced ones and refuse a missing source", () => {
	const [purple] = DERIVED_QUEST_MARKERS;
	const effects = { [purple.source]: program( BLUE ) };
	const programs = derivedQuestMarkerPrograms( [ purple.effect, "npc/question_mark_b.efp" ], effects );
	assert.deepEqual( Object.keys( programs ), [ purple.effect ] );
	assert.equal( programs[purple.effect].source, purple.source );
	assert.deepEqual(
		programs[purple.effect].effect.root.controllers[0].diffuse.points[0].value,
		shiftHue( BLUE, 80 )
	);
	assert.throws( () => derivedQuestMarkerPrograms( [ purple.effect ], {} ), /no built source program/ );
});

test("the daily table's rows publish their period as the marker category", () => {
	const rows = [
		{ id: 30001, period: "weekly" },
		{ id: 30002 },
		{ id: 30003, period: "seasonal" }
	];
	assert.deepEqual( questMarkerCategories( rows ), {
		format: "sro-quest-marker-categories",
		version: 1,
		categories: { 30001: "weekly", 30002: "daily", 30003: "seasonal" }
	} );
	assert.throws( () => questMarkerCategories( [ { id: 1, period: "monthly" } ] ), /unknown period "monthly"/ );
});
