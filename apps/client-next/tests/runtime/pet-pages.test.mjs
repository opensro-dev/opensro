/*
===========================================================================

pet-pages.test.mjs - what the pet window's gear, skill and settings pages offer

Each page runs with a painter that only notes what it is asked to draw. The
gear page lifts worn pieces only while the bag is free. On the skill page an
action skill is cast and dragged, a passive one is not, a skill at its last
level loses its level button, and a book stays hidden until the pet's level
unlocks it. The settings page saves only a changed draft.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { defined } from "../helpers/defined.mjs";
const { drawPetGearPage } = await import( "../../src/engine/runtime/ui/hud/pet-gear-page.ts" );
const { drawPetSetupPage } = await import( "../../src/engine/runtime/ui/hud/pet-setup-page.ts" );
const { drawPetSkillPage } = await import( "../../src/engine/runtime/ui/hud/pet-skill-page.ts" );
const { PET_DESIGN } = await import( "../../src/engine/foundation/ui/pet-design-data.ts" );

const AT = { ox: 100, oy: 50 };
const LEVEL_BUTTON = /** @type {any} */ ({ id: 1, rect: [ 20, 0, 12, 12 ], texture: "" });
const WOLF = PET_DESIGN.treeSkills.filter( skill => skill.pet === "Wolf" );
const ACTION = defined( WOLF.find( skill => skill.row === 0 && skill.option === 1 ) );
const PASSIVE = defined( WOLF.find( skill => skill.row === 2 && skill.option === 1 ) );
const HIDDEN_ART = "skl_mastery_disable";

/*
================
page

Runs a page's draw with a painter that notes every call by name.
================
*/
function page( draw, view ) {
	/** @type {Record<string, any[]>} */ const calls = {};
	const painter = new Proxy( {}, {
		get: ( _, name ) => ( frame, ...rest ) => (calls[String( name )] ??= []).push( rest.at( -1 ) )
	} );
	const frame = /** @type {any} */ ({
		quads: [],
		controls: [],
		paths: [],
		full: [ 0, 0, 1024, 768 ],
		white: [ 1, 1, 1, 1 ],
		copy: key => key,
		text: { quads: value => [ { text: value } ] },
		resources: { has: () => true }
	});
	draw( frame, painter, { ...AT, busy: false, ...view } );
	const control = id => frame.controls.find( c => c.id === id );
	return { calls, control, texts: frame.quads.flatMap( q => q.text ?? [] ) };
}

/*
================
training
================
*/
function training( skills, gear = [ null, null, null ] ) {
	const skill = {
		nextPetLevel: 0,
		queued: false,
		learnable: true,
		live: true,
		slotted: false,
		value: 1,
		nextValue: 2
	};
	return {
		gid: 7,
		points: 3,
		rows: [],
		gear,
		receivedAtMs: 0,
		skills: skills.map( ( { design, level } ) => ({
			...skill,
			id: design.id,
			level,
			effectiveLevel: level,
			action: design.row < 2
		}) )
	};
}

/*
================
skillPage
================
*/
function skillPage( skills, view = {} ) {
	return page( drawPetSkillPage, {
		training: training( skills ),
		level: 1,
		levelButton: LEVEL_BUTTON,
		now: 0,
		...view
	} );
}

test("an action skill is cast and dragged; a passive one is neither", () => {
	const { control, texts } = skillPage( [ { design: ACTION, level: 1 }, { design: PASSIVE, level: 1 } ] );
	const action = control( "pet-skill:" + ACTION.id ), passive = control( "pet-skill:" + PASSIVE.id );
	assert.deepEqual( [ action.disabled, action.draggable ], [ false, true ] );
	assert.deepEqual( [ passive.disabled, passive.draggable ], [ true, false ] );
	assert.ok( texts.includes( "Skill points 3" ) );
	assert.ok( texts.includes( "Out of combat only" ) );
	const busy = skillPage( [ { design: ACTION, level: 1 } ], { busy: true } );
	assert.ok( busy.texts.includes( "Inventory busy" ) );
	assert.ok( !busy.texts.includes( "Out of combat only" ) );
	assert.equal( busy.control( "pet-skill:" + ACTION.id ).disabled, true );
	assert.equal( defined( busy.calls.button )[0].disabled, true );
});

test("a skill at its last level loses its level button", () => {
	const learning = skillPage( [ { design: ACTION, level: 1 } ] );
	assert.deepEqual( learning.calls.authoredButton?.map( b => b.id ), [ "pet-skill-up:" + ACTION.id ] );
	assert.equal( learning.calls.authoredImage, undefined );
	const learned = skillPage( [ { design: ACTION, level: ACTION.maxLevel } ] );
	assert.equal( learned.calls.authoredButton, undefined );
	assert.equal( learned.calls.authoredImage?.length, 1 );
});

test("a book stays hidden until the pet's level unlocks it", () => {
	const hidden = level =>
		skillPage( [ { design: ACTION, level: 0 } ], { level } ).calls.image?.some( i =>
			i.path.includes( HIDDEN_ART )
		);
	assert.equal( hidden( ACTION.unlockLevel - 1 ), true );
	assert.equal( hidden( ACTION.unlockLevel ), false );
});

test("a worn piece lifts while the bag is free, and an empty slot says what it takes", () => {
	const collar = /** @type {any} */ ({ name: "Collar of Dawn", icon: "collar" });
	const itemSlots = { iconPath: icon => icon ?? null, touchInspect: () => true };
	const gear = busy =>
		page( drawPetGearPage, {
			busy,
			training: training( [], [ collar, null, null ] ),
			level: 40,
			sockets: { 1: "harness", 10: "collar", 11: "charm" },
			itemSlots
		} );
	const free = gear( false ), worn = free.control( "pet-gear:0" ), empty = free.control( "pet-gear:1" );
	assert.deepEqual( [ worn.label, worn.draggable, worn.rightActivate, worn.inspect ], [
		"Collar of Dawn",
		true,
		true,
		true
	] );
	assert.deepEqual( [ empty.label, empty.draggable, empty.inspect ], [ "Harness", false, false ] );
	assert.match( empty.helpText, /drag pet gear here/ );
	assert.equal( free.calls.itemEffects?.length, 1 );
	assert.ok( free.texts.includes( "Pet level 40    Equipment 1/3" ) );
	assert.equal( gear( true ).control( "pet-gear:0" ).draggable, false );
});

test("the settings page saves only a changed draft", () => {
	const node = ( id, type ) => ({
		id,
		type,
		name: "N" + id,
		text: "T" + id,
		rect: [ 0, 0, 16, 16 ],
		texture: "a_off.ddj"
	});
	const layout = {
		save: node( 40, "CIFButton" ),
		reset: node( 41, "CIFButton" ),
		check: node( 26, "CIFCheckBox" ),
		pickup: node( 20, "CIFStatic" ),
		sort: node( 22, "CIFStatic" )
	};
	const setup = ( draft, saved ) => page( drawPetSetupPage, { page: layout, draft, saved } );
	const same = setup( 2 | 128, 2 | 128 ), changed = setup( 64, 2 | 128 );
	const disabled = shown => shown.calls.authoredLabeledButton.map( b => [ b.id, b.disabled ] );
	assert.deepEqual( disabled( same ), [ [ "cos-save", true ], [ "cos-reset", false ] ] );
	assert.deepEqual( disabled( changed ), [ [ "cos-save", false ], [ "cos-reset", false ] ] );
	const lit = shown =>
		[ "cos-setting:2", "cos-radio:128:0", "cos-radio:128:1", "cos-radio:64:0", "cos-radio:64:1" ].map( id =>
			shown.control( id ).selected
		);
	assert.deepEqual( lit( same ), [ true, true, false, true, false ] );
	assert.deepEqual( lit( changed ), [ false, false, true, false, true ] );
});
