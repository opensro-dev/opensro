/*
===========================================================================

effect-owner.test.mjs - the crowd step's owner classes and marks

Port-only, not native (#3921): an effect is classed by its owner (the
local player, a party member, another player, or anything else, which
is never cut) and, for the simplified step, by its mark (hit and buff
marks stay; trails and particles give way).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const {
	classifyEffectOwner,
	effectVisualMark,
	otherPlayerEffectDraws,
	OTHER_PLAYER_EFFECT_LABELS,
	OTHER_PLAYER_EFFECTS_STEPS
} = await import( "../../src/engine/foundation/animation/effect-owner.ts" );
const { createExperimentalHud } = await import( "../../src/engine/runtime/ui/hud/experimental-hud.ts" );

const PARTY = new Set( [ "Alice", "Bob" ] );
// Every mark a visual can carry (EffectMark in effect-owner.ts).
const MARKS = /** @type {import("../../src/engine/foundation/animation/effect-owner.ts").EffectMark[]} */ (
	[ "hit", "buff", "trail", "particle" ]
);
// The owner classes another player's cast can fall in (EffectOwnerClass).
const OTHER_OWNERS = /** @type {import("../../src/engine/foundation/animation/effect-owner.ts").EffectOwnerClass[]} */ (
	[ "party", "other" ]
);
const player = name => ({ kind: "player", name });

test("the local gid is self, roster names are party, other players are other", () => {
	assert.equal( classifyEffectOwner( 100, 100, player( "Alice" ), PARTY ), "self" );
	assert.equal( classifyEffectOwner( 100, 100, undefined, PARTY ), "self" );
	assert.equal( classifyEffectOwner( 101, 100, player( "Bob" ), PARTY ), "party" );
	assert.equal( classifyEffectOwner( 102, 100, player( "Carol" ), PARTY ), "other" );
	assert.equal( classifyEffectOwner( 102, 100, player( "Carol" ), new Set() ), "other" );
});

test("anything that is not a known player is never cut", () => {
	assert.equal( classifyEffectOwner( 200, 100, { kind: "monster", name: "M1" }, PARTY ), "monster" );
	assert.equal( classifyEffectOwner( 201, 100, { kind: "npc", name: "N1" }, PARTY ), "monster" );
	assert.equal( classifyEffectOwner( 202, 100, undefined, PARTY ), "monster" );
});

test("a visual's mark: attached is buff, flying is trail, struck stages are hit", () => {
	assert.equal( effectVisualMark( { attachment: { kind: "entity" } } ), "buff" );
	assert.equal( effectVisualMark( { attachment: { kind: "entity" }, flight: {} } ), "buff" );
	assert.equal( effectVisualMark( { attachment: { kind: "world" }, flight: {} } ), "trail" );
	assert.equal( effectVisualMark( { attachment: { kind: "world" } }, { action: "AT_TARGET" } ), "hit" );
	assert.equal( effectVisualMark( { attachment: { kind: "world" } }, { action: "AT_TARGET_F" } ), "hit" );
	assert.equal( effectVisualMark( { attachment: { kind: "world" } }, { action: "AT_DMG_POS" } ), "hit" );
	assert.equal(
		effectVisualMark( { attachment: { kind: "world" } }, { action: "AT_SOURCE", damageEvent: true } ),
		"hit"
	);
	assert.equal( effectVisualMark( { attachment: { kind: "world" } }, { action: "AT_SOURCE" } ), "particle" );
	assert.equal( effectVisualMark( { attachment: { kind: "world" } } ), "particle" );
});

test("every step draws the player's own and monsters' effects", () => {
	for ( const tier of OTHER_PLAYER_EFFECTS_STEPS ) {
		for ( const mark of MARKS ) {
			assert.equal( otherPlayerEffectDraws( tier, "self", mark ), true, `${tier}/self/${mark}` );
			assert.equal( otherPlayerEffectDraws( tier, "monster", mark ), true, `${tier}/monster/${mark}` );
		}
	}
});

test("none drops party and stranger effects; simplified keeps only their marks", () => {
	for ( const owner of OTHER_OWNERS ) {
		for ( const mark of MARKS ) {
			assert.equal( otherPlayerEffectDraws( "none", owner, mark ), false, `none/${owner}/${mark}` );
			assert.equal( otherPlayerEffectDraws( "all", owner, mark ), true, `all/${owner}/${mark}` );
		}
		assert.equal( otherPlayerEffectDraws( "simplified", owner, "hit" ), true );
		assert.equal( otherPlayerEffectDraws( "simplified", owner, "buff" ), true );
		assert.equal( otherPlayerEffectDraws( "simplified", owner, "trail" ), false );
		assert.equal( otherPlayerEffectDraws( "simplified", owner, "particle" ), false );
	}
});

test("the window's steps and labels cover each other", () => {
	assert.deepEqual( OTHER_PLAYER_EFFECTS_STEPS, [ "all", "simplified", "none" ] );
	for ( const step of OTHER_PLAYER_EFFECTS_STEPS ) assert.ok( OTHER_PLAYER_EFFECT_LABELS[step] );
	assert.deepEqual( Object.values( OTHER_PLAYER_EFFECT_LABELS ), [ "All", "Marks", "None" ] );
});

test("the window selects a step into the draft only, and a bad step changes nothing", () => {
	const hud = createExperimentalHud();
	hud.open();
	hud.selectOtherPlayerEffects( "simplified" );
	assert.equal( hud.state().draft.otherPlayerEffects, "simplified" );
	assert.equal( hud.state().saved.otherPlayerEffects, "all", "the saved step waits for Confirm" );
	hud.selectOtherPlayerEffects( "bogus" );
	assert.equal( hud.state().draft.otherPlayerEffects, "simplified" );
	assert.equal( hud.confirm().otherPlayerEffects, "simplified" );
});
