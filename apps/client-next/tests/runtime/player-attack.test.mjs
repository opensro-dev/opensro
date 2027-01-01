/*
===========================================================================

player-attack.test.mjs - tests for player-attack.ts: a click on another
player attacks only when it was selected or Alt is held, CICUser_CanAttack
admits, it is no party member and the attacker meets the level rule

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const {
	canAttackCos,
	canAttackPlayer,
	capturedMonsterCos,
	cosInteraction,
	hoverAttack,
	petCosAttack,
	petPlayerAttack,
	playerInteraction,
	siegeTargetAttack,
	skillTargetAdmission
} = await import( "../../src/engine/foundation/gameplay/player-attack.ts" );
const { worldCursor } = await import( "../../src/engine/foundation/ui/world-cursor.ts" );

/** @param {object} [fields] */
const player = ( fields = {} ) => ({
	gid: 9,
	kind: "player",
	name: "other",
	refObjId: 1907,
	regionId: 0x62aa,
	x: 0,
	y: 0,
	z: 0,
	heading: 0,
	...fields
});
/** @param {object} [fields] */
const context = ( fields = {} ) => ({
	local: {
		gid: 1,
		kind: "local-player",
		name: "me",
		refObjId: 1907,
		regionId: 0x62aa,
		x: 0,
		y: 0,
		z: 0,
		heading: 0,
		level: 30
	},
	social: { leader: 0, members: [] },
	fortress: { worldId: 0, worlds: [], fortresses: [], wars: [], registered: [], listId: 0 },
	capeTeam: () => undefined,
	...fields
});
const press = { selected: true, alt: false, guildWar: false };

test("a neutral player is attacked only with Alt", () => {
	assert.equal( canAttackPlayer( player(), context(), false ), false );
	assert.equal( canAttackPlayer( player(), context(), true ), true );
	assert.deepEqual( playerInteraction( player(), context(), press ), { kind: "none" } );
	assert.deepEqual( playerInteraction( player(), context(), { ...press, alt: true } ), { kind: "attack" } );
});

test("an aggressor, a murderer or the last attacker is attackable on a second click", () => {
	assert.deepEqual( playerInteraction( player( { pvpState: 1 } ), context(), press ), { kind: "attack" } );
	assert.deepEqual( playerInteraction( player( { pvpState: 2 } ), context(), press ), { kind: "attack" } );
	assert.deepEqual( playerInteraction( player(), context( { attackedName: "other" } ), press ), { kind: "attack" } );
	assert.deepEqual(
		playerInteraction( player( { pvpState: 2 } ), context(), { ...press, selected: false } ),
		{ kind: "none" },
		"an unselected player is only selected by the first click"
	);
});

test("a party member is never attacked", () => {
	const social = { leader: 1, members: [ { name: "other" } ] };
	assert.deepEqual( playerInteraction( player( { pvpState: 2 } ), context( { social } ), press ), { kind: "none" } );
});

test("an attacker below level 20 without a PvP cape is refused", () => {
	const low = context();
	const local = { ...low.local, level: 12 };
	assert.deepEqual( playerInteraction( player( { pvpState: 2 } ), { ...low, local }, press ), { kind: "low-level" } );
	assert.deepEqual(
		playerInteraction( player( { pvpState: 2 } ), { ...low, local }, { ...press, guildWar: true } ),
		{ kind: "attack" }
	);
});

test("an event match decides by team alone", () => {
	const c = context();
	const local = { ...c.local, arenaTeam: 1 };
	assert.equal( canAttackPlayer( player( { arenaTeam: 1, pvpState: 2 } ), { ...c, local }, true ), false );
	assert.equal( canAttackPlayer( player( { arenaTeam: 2 } ), { ...c, local }, false ), true );
});

test("an attack pet is sent at an attackable player by an owner of level 20", () => {
	assert.deepEqual( petPlayerAttack( player( { pvpState: 2 } ), context(), false ), { kind: "attack" } );
	assert.deepEqual( petPlayerAttack( player(), context(), false ), { kind: "none" } );
	const low = context();
	assert.deepEqual(
		petPlayerAttack( player( { pvpState: 2 } ), { ...low, local: { ...low.local, level: 19 } }, false ),
		{ kind: "low-level" }
	);
});

// A COS type word: TID 1/2/3 with TID4 in bits 11..15.
const cosWord = tid4 => 0x1c6 | tid4 << 11;
/** @param {object} [fields] */
const pet = ( fields = {} ) =>
	player( { gid: 20, kind: "cos", name: "pet", tidWord: cosWord( 3 ), ownerGid: 9, ...fields } );
/** @param {readonly object[]} rows */
const lookup = rows => ({
	entity: gid => rows.find( row => row.gid === gid ),
	rider: gid => rows.find( row => row.mountedOn === gid )
});
const none = lookup( [] );

test("6A2350 case 2: a pet is sent at another pet only past the party, ownership, CanAttack and level checks", () => {
	const owner = player();
	assert.deepEqual(
		petCosAttack( pet( { ownerGid: 1 } ), context(), true, lookup( [ player( { gid: 1 } ) ] ) ),
		{ kind: "none" },
		"one of the local player's own pets"
	);
	const social = { leader: 1, members: [ { name: "other" } ] };
	assert.deepEqual(
		petCosAttack( pet(), context( { social } ), true, lookup( [ owner ] ) ),
		{ kind: "none" },
		"a party member's pet"
	);
	assert.deepEqual(
		petCosAttack( pet(), context(), false, lookup( [ owner ] ) ),
		{ kind: "none" },
		"a neutral owner's pet without Alt"
	);
	assert.deepEqual( petCosAttack( pet(), context(), true, lookup( [ owner ] ) ), { kind: "attack" } );
	assert.deepEqual(
		petCosAttack( pet(), context(), false, lookup( [ player( { pvpState: 1 } ) ] ) ),
		{ kind: "attack" },
		"an aggressor's pet needs no Alt"
	);
	assert.deepEqual(
		petCosAttack( pet( { tidWord: cosWord( 4 ) } ), context(), true, lookup( [ owner ] ) ),
		{ kind: "none" },
		"a pickup pet is never attacked"
	);
	const low = context();
	assert.deepEqual(
		petCosAttack( pet(), { ...low, local: { ...low.local, level: 19 } }, true, lookup( [ owner ] ) ),
		{ kind: "low-level" }
	);
});

test("6FCD50: an offensive skill at a neutral player needs Alt", () => {
	assert.deepEqual( skillTargetAdmission( player(), context(), false, true, none ), { kind: "none" } );
	assert.deepEqual( skillTargetAdmission( player(), context(), true, true, none ), { kind: "cast" } );
	assert.deepEqual( skillTargetAdmission( player( { pvpState: 1 } ), context(), false, true, none ), {
		kind: "cast"
	} );
	assert.deepEqual(
		skillTargetAdmission( player(), context( { attackedName: "other" } ), false, true, none ),
		{ kind: "cast" },
		"the player this one just hit stays hostile for the attacked-name window"
	);
	assert.deepEqual( skillTargetAdmission( player(), context(), false, false, none ), { kind: "cast" } );
});

test("6FCD50: an offensive skill at a party member, or its pet, raises 4:0x22 / 4:0x23", () => {
	const social = { leader: 1, members: [ { name: "other" } ] };
	assert.deepEqual( skillTargetAdmission( player(), context( { social } ), true, true, none ), {
		kind: "notice",
		code: 0x22
	} );
	assert.deepEqual( skillTargetAdmission( pet(), context( { social } ), true, true, lookup( [ player() ] ) ), {
		kind: "notice",
		code: 0x23
	} );
});

test("CICCos_CanAttack: pets answer for their owner, horses for their rider, pickup pets never", () => {
	const owner = player( { pvpState: 1 } );
	assert.equal( canAttackCos( pet(), context(), false, lookup( [ owner ] ) ), true );
	assert.equal( canAttackCos( pet(), context(), false, lookup( [ player() ] ) ), false );
	for ( const band of [ 10, 11 ] ) {
		const engine = pet( { tidWord: cosWord( band ) } ), rows = lookup( [ owner ] );
		assert.equal( canAttackCos( engine, context(), false, rows ), true, "a siege engine" );
	}
	const horse = pet( { tidWord: cosWord( 1 ), ownerGid: undefined } );
	assert.equal(
		canAttackCos( horse, context(), false, lookup( [ player( { mountedOn: 20, pvpState: 2 } ) ] ) ),
		true
	);
	assert.equal( canAttackCos( horse, context(), false, none ), false );
	assert.equal( canAttackCos( pet( { tidWord: cosWord( 4 ) } ), context(), true, lookup( [ owner ] ) ), false );
	assert.deepEqual( skillTargetAdmission( pet(), context(), false, true, lookup( [ player() ] ) ), { kind: "none" } );
	assert.deepEqual( skillTargetAdmission( pet(), context(), true, true, lookup( [ player() ] ) ), { kind: "cast" } );
});

test("6875F0: the hover verdict judges both Alt states; party members and own pets are never targets", () => {
	assert.equal( hoverAttack( player(), context(), none ), 2, "a neutral player only with Alt" );
	assert.equal( hoverAttack( player( { pvpState: 1 } ), context(), none ), 3 );
	const social = { leader: 1, members: [ { name: "other" } ] };
	assert.equal( hoverAttack( player( { pvpState: 1 } ), context( { social } ), none ), 0 );
	assert.equal( hoverAttack( pet(), context(), lookup( [ player() ] ) ), 2 );
	assert.equal( hoverAttack( pet( { ownerGid: 1 } ), context(), none ), 0, "the local player's own pet" );
	assert.equal( hoverAttack( pet( { tidWord: cosWord( 4 ) } ), context(), lookup( [ player() ] ) ), 0 );
	assert.equal( hoverAttack( { ...player(), kind: "monster" }, context(), none ), 0 );
});

test("693E50: band 6 names the captured monster the click refusal answers for", () => {
	const captured = pet( { tidWord: cosWord( 6 ) } );
	assert.equal( capturedMonsterCos( captured ), true );
	assert.equal( capturedMonsterCos( pet() ), false, "an attack pet is not a captured monster" );
	assert.equal( capturedMonsterCos( pet( { tidWord: cosWord( 4 ) } ) ), false, "a pickup pet is not one either" );
	assert.equal( capturedMonsterCos( player() ), false, "not a pet" );
	assert.equal(
		capturedMonsterCos( { ...captured, tidWord: 0x1c4 | 6 << 11 } ),
		false,
		"not a COS type word"
	);
	// The refusal the print hangs on: band 6 is refused at every gate, with
	// or without Alt, the owner's or a stranger's.
	assert.equal( canAttackCos( captured, context(), true, lookup( [ player() ] ) ), false );
	assert.equal( cosInteraction( captured, context(), true, lookup( [ player() ] ) ), false );
	const social = { leader: 1, members: [ { name: "other" } ] };
	assert.equal(
		cosInteraction( captured, context( { social } ), true, lookup( [ player() ] ) ),
		false,
		"a party member's captured monster is refused the same way"
	);
});

test("6935F0: a double click attacks another player's transport unless it is ours, a party member's, refused or too low", () => {
	const transport = pet( { tidWord: cosWord( 2 ), ownerGid: 9 } ), owner = lookup( [ player() ] );
	assert.equal( cosInteraction( transport, context(), false, owner ), false, "a neutral transport needs Alt" );
	assert.equal( cosInteraction( transport, context(), true, owner ), true );
	assert.equal(
		cosInteraction( pet( { tidWord: cosWord( 2 ), ownerGid: 1 } ), context(), true, none ),
		false,
		"our own"
	);
	const social = { leader: 1, members: [ { name: "other" } ] };
	assert.equal( cosInteraction( transport, context( { social } ), true, owner ), false, "a party member's" );
	const low = context();
	low.local = { ...low.local, level: 10 };
	assert.equal( cosInteraction( transport, low, true, owner ), false, "below level 20 without a PvP cape" );
	assert.equal( cosInteraction( player( { pvpState: 2 } ), context(), true, none ), false, "not a pet" );
});

/*
================
fortress war relation

868F91: during the local fortress war a guilded target is judged by its
guild's fortress relation (828150, jump table 86904C): another guild and a
registered war guild are attackable, the own guild and union are not (#5109).
================
*/
test("during the local fortress war the target guild's relation decides", () => {
	const war = {
		worldId: 1,
		worlds: [ { id: 1, code: "FORT" } ],
		fortresses: [ { id: 9, code: "FORT" } ],
		wars: [ { id: 9, flags: 1 } ],
		registered: [],
		listId: 0
	};
	const inWar = context( {
		social: { leader: 0, members: [], guild: { id: 10 }, alliances: [ { id: 30 } ] },
		fortress: war
	} );
	assert.equal( canAttackPlayer( player( { guildId: 20 } ), inWar, false ), true, "another guild" );
	assert.equal( canAttackPlayer( player( { guildId: 10 } ), inWar, false ), false, "own guild" );
	assert.equal( canAttackPlayer( player( { guildId: 30 } ), inWar, false ), false, "union guild" );
	assert.equal( canAttackPlayer( player(), inWar, false ), false, "guildless target" );
	const registered = context( { ...inWar, fortress: { ...war, registered: [ 20 ] } } );
	assert.equal( canAttackPlayer( player( { guildId: 20 } ), registered, false ), true, "registered war guild" );
	const peace = context( { ...inWar, fortress: { ...war, wars: [] } } );
	assert.equal( canAttackPlayer( player( { guildId: 20 } ), peace, false ), false, "no war" );
});

/*
================
fortress structures and guards

693E50 (6941D8, 694391): a selected structure or guard is attacked only
during the local fortress war. A defender (a registered guild) strikes only
a headquarters; an attacker strikes every gate and tower, and a
headquarters only of another guild. A guard follows its guild's relation.
================
*/
test("a selected fortress structure or guard is attacked by its war side", () => {
	const war = {
		worldId: 1,
		worlds: [ { id: 1, code: "FORT" } ],
		fortresses: [ { id: 9, code: "FORT" } ],
		wars: [ { id: 9, flags: 1 } ],
		registered: [ 20 ],
		listId: 0
	};
	const click = { selected: true, ctrl: false };
	const attacker = context( { social: { leader: 0, members: [], guild: { id: 10 } }, fortress: war } );
	const defender = context( { social: { leader: 0, members: [], guild: { id: 20 } }, fortress: war } );
	const gate = player( { kind: "structure", tidWord: 3 << 11 | 0x2c4 } );
	const tower = player( { kind: "structure", tidWord: 2 << 11 | 0x2c4 } );
	const ownCamp = player( { kind: "structure", tidWord: 5 << 11 | 0x2c4, guildId: 10 } );
	const otherCamp = player( { kind: "structure", tidWord: 5 << 11 | 0x2c4, guildId: 11 } );
	const defenderGuard = player( { kind: "npc", tidWord: 4 << 11 | 0x244, guildId: 20 } );
	assert.equal( siegeTargetAttack( gate, attacker, click ), true, "an attacker strikes the gate" );
	assert.equal( siegeTargetAttack( tower, attacker, click ), true, "an attacker strikes a tower" );
	assert.equal(
		siegeTargetAttack( gate, attacker, { selected: false, ctrl: false } ),
		false,
		"the first click only selects"
	);
	assert.equal( siegeTargetAttack( ownCamp, attacker, click ), false, "never the own camp" );
	assert.equal( siegeTargetAttack( otherCamp, attacker, click ), true, "another guild's camp" );
	assert.equal( siegeTargetAttack( gate, defender, click ), false, "a defender never strikes its gate" );
	assert.equal( siegeTargetAttack( otherCamp, defender, click ), true, "a defender strikes a camp" );
	assert.equal( siegeTargetAttack( defenderGuard, attacker, click ), true, "an attacker strikes a guard" );
	assert.equal( siegeTargetAttack( defenderGuard, defender, click ), false, "never the own guard" );
	const peace = context( { social: { leader: 0, members: [], guild: { id: 10 } }, fortress: { ...war, wars: [] } } );
	assert.equal( siegeTargetAttack( gate, peace, click ), false, "no war" );
	const ctrl = { selected: false, ctrl: true };
	assert.equal( siegeTargetAttack( tower, attacker, ctrl ), true, "Ctrl strikes an unselected tower" );
	assert.equal( siegeTargetAttack( gate, defender, ctrl ), false, "Ctrl keeps the side rule" );
});

/*
================
fortress war hover cursor

6875F0 (6879C7, 687ACC): the hover shows the attack cursor 0x97 over a
structure or guard the click would attack, else 0x95; a guard is no NPC
(0x98) even outside a war.
================
*/
test("the war hover cursor marks the structures and guards a click attacks", () => {
	const war = {
		worldId: 1,
		worlds: [ { id: 1, code: "FORT" } ],
		fortresses: [ { id: 9, code: "FORT" } ],
		wars: [ { id: 9, flags: 1 } ],
		registered: [ 20 ],
		listId: 0
	};
	const attacker = context( { social: { leader: 0, members: [], guild: { id: 10 } }, fortress: war } );
	const defender = context( { social: { leader: 0, members: [], guild: { id: 20 } }, fortress: war } );
	const peace = context( { social: { leader: 0, members: [], guild: { id: 10 } }, fortress: { ...war, wars: [] } } );
	const local = /** @type {any} */ ({ kind: "local-player", gid: 1 });
	const cos = /** @type {any} */ ({ entity: () => undefined });
	const cursor = ( target, c ) => worldCursor( { ...target, hoverAttack: hoverAttack( target, c, cos ) }, local );
	const gate = player( { kind: "structure", tidWord: 3 << 11 | 0x2c4 } );
	const guard = player( { kind: "npc", tidWord: 4 << 11 | 0x244, guildId: 20 } );
	assert.equal( cursor( gate, attacker ), 0x97, "an attacker's gate" );
	assert.equal( cursor( gate, defender ), 0x95, "a defender's own gate" );
	assert.equal( cursor( gate, peace ), 0x95, "no war" );
	assert.equal( cursor( guard, attacker ), 0x97, "an enemy guard" );
	assert.equal( cursor( guard, defender ), 0x95, "an own guard" );
	assert.equal( cursor( guard, peace ), 0x95, "a guard outside the war" );
});
