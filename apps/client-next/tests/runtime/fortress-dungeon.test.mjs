/*
===========================================================================

fortress-dungeon.test.mjs - the Cave of Discipline at the manager

The cave doors on the fortress wire (0x71E1 actions 0x1D query, 0x1E
create, 0x1F enter; 0xB1E1 answers), the window's state folding and
its buttons, against the server's shapes (apps/server siege and
fortress_dungeon: [action][1]... or [action][2][refusal low byte]).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const fortress = await import( sourceFileUrl( "src/engine/foundation/gameplay/fortress.ts" ).href );
const services = await import( sourceFileUrl( "src/engine/foundation/gameplay/fortress-services.ts" ).href );
const dungeonHud = await import( sourceFileUrl( "src/engine/runtime/ui/hud/fortress-dungeon-hud.ts" ).href );
const dungeonView = await import( sourceFileUrl( "src/engine/runtime/ui/hud/fortress-dungeon-view.ts" ).href );
const introView = await import( sourceFileUrl( "src/engine/runtime/ui/hud/fortress-intro-view.ts" ).href );
const npcTalk = await import( sourceFileUrl( "src/engine/foundation/ui/npc-talk.ts" ).href );
const notices = await import( sourceFileUrl( "src/engine/foundation/gameplay/fortress-dungeon-notice.ts" ).href );
const { panelCloseId } = await import( sourceFileUrl( "src/engine/foundation/ui/panels.ts" ).href );
const { uiFixture } = await import( "../helpers/ui-fixture.mjs" );
const { OPENERS } = await import( "../helpers/ui-panel-scenarios.mjs" );
const QUERY_REFUSALS = [ 0x02, 0x03, 0x0b, 0xff ];
const QUERY_DECLINED = "UIIT_PORT_FORTRESS_DUNGEON_ERR_QUERY";
const WAITING = "UIIT_PORT_FORTRESS_DUNGEON_WAITING";
const TALK_END = "npc-talkend";
// One HUD step long enough for its fades and requests to settle.
const SETTLE_MS = 1600;

/*
================
reply
================
*/
function reply( bytes ) {
	return services.fortressServiceReply( { opcode: 0xb1e1, payload: Uint8Array.from( bytes ) } );
}

test("the cave doors are 0x71E1 [npc][action][fortress]", () => {
	for (
		const [action, kind] of [
			[ services.FORTRESS_DUNGEON_QUERY, "query" ],
			[ services.FORTRESS_DUNGEON_CREATE, "create" ],
			[ services.FORTRESS_DUNGEON_ENTER, "enter" ]
		]
	) {
		const frame = services.fortressServiceRequest( { target: 0x01020304, action, fortress: 9 } );
		assert.equal( frame.opcode, 0x71e1, kind );
		assert.deepEqual( [ ...frame.payload ], [ 4, 3, 2, 1, action, 9, 0, 0, 0 ], kind );
	}
});

test("the query answer reads creations, the standing, the inside count and free re-entry", () => {
	assert.deepEqual( reply( [ 0x1d, 1, 2, 0, 0 ] ), {
		action: 0x1d,
		result: 1,
		creations: 2,
		dungeonOpen: false,
		freeAdmission: false
	} );
	assert.deepEqual( reply( [ 0x1d, 1, 3, 1, 7, 1 ] ), {
		action: 0x1d,
		result: 1,
		creations: 3,
		dungeonOpen: true,
		inside: 7,
		freeAdmission: true
	} );
	assert.throws( () => reply( [ 0x1d, 1, 3, 1, 7 ] ), /Truncated/ );
	assert.throws( () => reply( [ 0x1d, 1, 3, 0, 0, 9 ] ), /Trailing/ );
});

test("the door the port does not speak (0x1B) neither composes nor parses", () => {
	assert.throws( () => services.fortressServiceRequest( { target: 1, action: 0x1b, fortress: 9 } ), /Unsupported/ );
	assert.throws( () => reply( [ 0x1b, 1 ] ), /Unsupported/ );
});

test("a creation answers created, an entry nothing past the result, refusals keep the low byte", () => {
	assert.deepEqual( reply( [ 0x1e, 1, 1 ] ), { action: 0x1e, result: 1, created: true } );
	assert.deepEqual( reply( [ 0x1f, 1 ] ), { action: 0x1f, result: 1 } );
	assert.deepEqual( reply( [ 0x1f, 2, 0x49 ] ), { action: 0x1f, result: 2, error: 0x49 } );
});

/*
================
fold

One window folding: request at sequence 0, then a service answer at
the given sequence.
================
*/
function fold( hud, service, sequence ) {
	hud.observe( { service, serviceSequence: sequence }, 77, true );
}

test("ordinary fortress and unknown refusals end the cave wait without overriding system notices", () => {
	for ( const code of QUERY_REFUSALS ) {
		const hud = dungeonHud.createFortressDungeonHud();
		hud.request( 77, 9, 0 );
		const refused = reply( [ services.FORTRESS_DUNGEON_QUERY, 2, code ] );
		assert.equal( notices.fortressDungeonNotice( refused ), null );
		fold( hud, refused, 1 );
		const shown = dungeonView.fortressDungeonView( {
			origin: [ 0, 0 ],
			...hud.viewState( true ),
			copy: key => key
		} );
		assert.ok( shown.some( op => op.kind === "text" && op.value === QUERY_DECLINED ) );
		assert.ok( !shown.some( op => op.kind === "button" || op.value === WAITING ) );
	}
});

test("a refused refresh retires the old buttons and only a fresh query replaces its answer", () => {
	const hud = dungeonHud.createFortressDungeonHud();
	hud.request( 77, 9, 0 );
	const available = { action: services.FORTRESS_DUNGEON_QUERY, result: 1, dungeonOpen: true };
	fold( hud, available, 1 );
	fold( hud, { action: services.FORTRESS_DUNGEON_QUERY, result: 2, error: 0x42 }, 2 );
	assert.equal( hud.context(), null );
	fold( hud, { action: services.FORTRESS_INTRO_QUERY, result: 1 }, 3 );
	assert.equal( hud.refusal(), "UIIT_PORT_FORTRESS_DUNGEON_ERR_MISSING" );
	hud.request( 77, 9, 3 );
	assert.equal( hud.refusal(), null );
	fold( hud, available, 4 );
	assert.equal( hud.context().open, true );
});

test("the window fills from the query, stands the cave on creation and closes on entry", () => {
	const hud = dungeonHud.createFortressDungeonHud();
	hud.request( 77, 9, 0 );
	assert.equal( hud.npc(), 77 );
	assert.equal( hud.context(), null );
	fold( hud, { action: 0x1d, result: 1, creations: 1, dungeonOpen: false, freeAdmission: false }, 1 );
	assert.deepEqual( hud.context(), { creations: 1, open: false, inside: 0, free: false } );
	fold( hud, { action: 0x1e, result: 1, created: true }, 2 );
	assert.deepEqual( hud.context(), { creations: 2, open: true, inside: 0, free: false } );
	fold( hud, { action: 0x1f, result: 1 }, 3 );
	assert.equal( hud.npc(), null );
});

test("a refusal changes nothing in the window and losing the manager closes it", () => {
	const hud = dungeonHud.createFortressDungeonHud();
	hud.request( 77, 9, 0 );
	fold( hud, { action: 0x1d, result: 2, error: 0x3d }, 1 );
	assert.equal( hud.context(), null );
	assert.equal( hud.npc(), 77 );
	hud.observe( undefined, 78, true );
	assert.equal( hud.npc(), null );
});

test("a refused query shows its line in place of the waiting one", () => {
	const hud = dungeonHud.createFortressDungeonHud();
	hud.request( 77, 9, 0 );
	fold( hud, { action: 0x1d, result: 2, error: 0x42 }, 1 );
	assert.equal( hud.context(), null );
	assert.equal( hud.refusal(), "UIIT_PORT_FORTRESS_DUNGEON_ERR_MISSING" );
	const shown = dungeonView.fortressDungeonView( {
		origin: [ 0, 0 ],
		context: hud.context(),
		canCreate: true,
		refusal: hud.refusal(),
		copy: key => key
	} );
	assert.ok( shown.some( op => op.kind === "text" && op.value === "UIIT_PORT_FORTRESS_DUNGEON_ERR_MISSING" ) );
	fold( hud, { action: 0x1e, result: 2, error: 0x44 }, 2 );
	assert.equal( hud.refusal(), "UIIT_PORT_FORTRESS_DUNGEON_ERR_MISSING" );
	fold( hud, { action: 0x1d, result: 1, creations: 0, dungeonOpen: false, freeAdmission: false }, 3 );
	assert.equal( hud.refusal(), null );
	assert.deepEqual( hud.context(), { creations: 0, open: false, inside: 0, free: false } );
});

test("the manager conversation offers the cave row after the service row", () => {
	const layout = /** @type {any} */ ({
		GDR_NT_TALKBOX: { rect: [ 0, 0, 300, 400 ] },
		GDR_NPCTALK_SCROLL: { rect: [ 300, 0, 16, 400 ] }
	});
	const ids = extra =>
		npcTalk.npcTalkLayout( {
			state: /** @type {any} */ ({ phase: "menu", gid: 7 }),
			layout,
			origin: [ 0, 0 ],
			copy: key => key,
			measure: () => 8,
			draw: () => [],
			size: () => undefined,
			hover: null,
			pressed: null,
			top: 0,
			...extra
		} ).controls.map( control => control.id );
	const manager = ids( { canFortressManager: true } );
	assert.ok( manager.includes( "npc-fortress-tax" ) );
	assert.ok( manager.indexOf( "npc-fortress-dungeon" ) > manager.indexOf( "npc-fortress-schedule" ) );
	assert.ok( !ids( {} ).includes( "npc-fortress-dungeon" ) );
});

test("the buttons arm only while their door can fire", () => {
	const copy = key => key;
	const closed = dungeonView.fortressDungeonView( {
		origin: [ 0, 0 ],
		context: { creations: 0, open: false, inside: 0, free: false },
		canCreate: true,
		copy
	} );
	assert.deepEqual(
		closed.filter( op => op.kind === "button" ).map( op => op.id ),
		[ "fortress-dungeon-create" ]
	);
	const open = dungeonView.fortressDungeonView( {
		origin: [ 0, 0 ],
		context: { creations: 1, open: true, inside: 4, free: true },
		canCreate: true,
		copy
	} );
	assert.deepEqual(
		open.filter( op => op.kind === "button" ).map( op => op.id ),
		[ "fortress-dungeon-enter" ]
	);
	const noRole = dungeonView.fortressDungeonView( {
		origin: [ 0, 0 ],
		context: { creations: 0, open: false, inside: 0, free: false },
		canCreate: false,
		copy
	} );
	assert.equal( noRole.filter( op => op.kind === "button" ).length, 0 );
	const waiting = dungeonView.fortressDungeonView( { origin: [ 0, 0 ], context: null, canCreate: true, copy } );
	assert.ok( waiting.some( op => op.kind === "text" && op.value === WAITING ) );
});

test("every button of the cave and introduction windows carries its caption", () => {
	const copy = key => key;
	const cave = dungeonView.fortressDungeonView( {
		origin: [ 0, 0 ],
		context: { creations: 0, open: false, inside: 0, free: false },
		canCreate: true,
		copy
	} );
	const intro = introView.fortressIntroView( { origin: [ 0, 0 ], text: "Welcome", canEdit: true, copy } );
	for ( const ops of [ cave, intro ] ) {
		const armed = ops.filter( op => op.kind === "button" );
		assert.ok( armed.length > 0 );
		for ( const button of armed ) {
			assert.ok( ops.some( op => op.kind === "text" && op.value === button.label && op.rect === button.rect ) );
		}
	}
});

// The later control wins a click: a window under the menu it was opened
// from shows its buttons but cannot be pressed.
for ( const window of [ "Cave of Discipline", "Fortress Introduction" ] ) {
	test(`${window} opens over the talk menu`, () => {
		const f = uiFixture();
		let clock = 0;
		const step = () => f.ui.step( f.state, clock += SETTLE_MS );
		step();
		OPENERS[window]( f, step );
		step();
		const ids = f.presented().controls.map( control => control.id );
		f.dispose();
		assert.ok( ids.includes( TALK_END ), "the talk menu stays open" );
		assert.ok( ids.indexOf( panelCloseId( window ) ) > ids.lastIndexOf( TALK_END ), ids.join( " " ) );
	});
}

test("the cave's refusals show the lines the fortress notice table leaves silent", () => {
	const key = service => notices.fortressDungeonNotice( service )?.key;
	assert.equal( key( { action: 0x1e, result: 2, error: 0x44 } ), "UIIT_PORT_FORTRESS_DUNGEON_ERR_OPEN" );
	assert.equal( key( { action: 0x1f, result: 2, error: 0x49 } ), "UIIT_PORT_FORTRESS_DUNGEON_ERR_FULL" );
	assert.equal( key( { action: 0x1d, result: 2, error: 0x42 } ), "UIIT_PORT_FORTRESS_DUNGEON_ERR_MISSING" );
	assert.equal( key( { action: 0x1e, result: 2, error: 0x3e } ), "UIIT_PORT_FORTRESS_DUNGEON_ERR_ROLE" );
	// Codes the v1.150 table already routes, another action's answer and a
	// success answer all stay with the ordinary notice path.
	assert.equal( key( { action: 0x1f, result: 2, error: 0x0f } ), undefined );
	assert.equal( key( { action: 0x1f, result: 2, error: 0x0b } ), undefined );
	assert.equal( key( { action: 0x1c, result: 2, error: 0x42 } ), undefined );
	assert.equal( key( { action: 0x1f, result: 1 } ), undefined );
	assert.equal( key( undefined ), undefined );
});

test("every cave refusal key has its port copy", async () => {
	const { createPortCopy } = await import( sourceFileUrl( "src/engine/foundation/ui/port-copy.ts" ).href );
	const portCopy = createPortCopy();
	assert.ok( portCopy( QUERY_DECLINED ) );
	for (
		const code of [ 0x3d, 0x3e, 0x42, 0x43, 0x44, 0x45, 0x48, 0x49, 0x4b ]
	) {
		const key = notices.fortressDungeonNotice( { action: 0x1f, result: 2, error: code } )?.key;
		assert.ok( key, "code " + code.toString( 16 ) );
		assert.notEqual( portCopy( key ), "", key );
	}
});
