/*
===========================================================================

v1696-extended-quickslot-ui.test.mjs - later extended shortcut bars

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";

/*
================
settle
================
*/
function settle( f, now ) {
	let semantics = null;
	for ( let i = 0; i < 100; i++ ) semantics = f.ui.step( f.state, now + i * 50 ) ?? semantics;
	return semantics;
}

for ( const [width, height] of [ [ 1024, 768 ], [ 1920, 1080 ] ] ) {
	for ( const on of [ false, true ] ) {
		test(`extended bars at ${width}x${height} with later skin ${on}`, () => {
			let loads = 0, saves = 0;
			/** @type {import('../../src/engine/contracts/session.ts').SessionCommand[]} */
			const commands = [];
			/** @type {boolean[]} */
			const claims = [];
			/** @type {unknown} */
			let lastSaved = null;
			const f = uiFixture(
				command => commands.push( command ),
				undefined,
				undefined,
				undefined,
				undefined,
				undefined,
				undefined,
				undefined,
				undefined,
				{
					loadV1696Quickslots: () => {
						loads++;
						return {
							rows: [ { slot: 81, kind: 0x4a, payload: 4002 }, { slot: 90, kind: 0x4a, payload: 4004 }, {
								slot: 91,
								kind: 0x4a,
								payload: 4003
							} ],
							second: { enabled: false, open: true, vertical: false, double: false, position: null }
						};
					},
					saveV1696Quickslots: value => {
						saves++;
						lastSaved = value;
					},
					claimAltDigits: value => claims.push( value )
				}
			);
			try {
				f.state.width = width;
				f.state.height = height;
				/** @type {any} */ (f.state.gameplay).quickSlots = [ { slot: 1, kind: 0x4a, payload: 4001 } ];
				f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: on } }) );
				let scene = settle( f, 1000 );
				assert.ok( scene?.controls.some( c => c.id === "hotbar:41" ) );
				if ( !on ) {
					commands.length = 0;
					f.ui.event( { kind: "key", code: "Digit1" } );
					const bare = commands.at( -1 );
					assert.ok( bare );
					commands.length = 0;
					f.ui.event( { kind: "key", code: "Digit1", alt: true } );
					assert.deepEqual( commands.at( -1 ), bare );
					assert.deepEqual( claims, [] );
					assert.equal(
						scene?.controls.some( c => c.id.startsWith( "ext2-" ) || c.id.startsWith( "ext-page-" ) ),
						false
					);
					f.ui.event( { kind: "activate", id: "ext-options" } );
					settle( f, 7000 );
					f.ui.event( { kind: "activate", id: "ext-slot-lock" } );
					f.ui.event( { kind: "activate", id: "ext-options-ok" } );
					settle( f, 13000 );
					assert.equal( loads, 0 );
					assert.equal( saves, 0 );
					return;
				}
				commands.length = 0;
				f.ui.event( { kind: "key", code: "Digit1", alt: true } );
				assert.ok(
					commands.some( command =>
						command.kind === "gameplay" && command.command.kind === "action-command" &&
						command.command.id === 4001
					)
				);
				assert.deepEqual( claims, [] );
				f.ui.event( { kind: "activate", id: "ext-page-next" } );
				scene = settle( f, 7000 );
				assert.ok( scene?.controls.some( c => c.id === "hotbar:51" ) );
				assert.equal( scene?.controls.some( c => c.id === "hotbar:41" ), false );
				f.ui.event( { kind: "activate", id: "ext-options" } );
				scene = settle( f, 13000 );
				assert.ok( scene?.controls.some( c => c.id === "ext-second" ) );
				f.ui.event( { kind: "activate", id: "ext-second" } );
				f.ui.event( { kind: "activate", id: "ext-options-ok" } );
				scene = settle( f, 19000 );
				assert.ok( scene?.controls.some( c => c.id === "ext2-drag" ) );
				assert.ok( scene?.controls.some( c => c.id === "hotbar:81" ) );
				assert.deepEqual( claims, [ true ] );
				assert.ok( f.hasText( "Alt+1", "1" ) );
				assert.ok( f.hasText( "Alt+0", "1" ) );
				commands.length = 0;
				f.ui.event( { kind: "key", code: "Digit1", alt: true } );
				assert.ok(
					commands.some( command =>
						command.kind === "gameplay" && command.command.kind === "action-command" &&
						command.command.id === 4002
					)
				);
				commands.length = 0;
				f.ui.event( { kind: "key", code: "Digit0", alt: true } );
				assert.ok(
					commands.some( command =>
						command.kind === "gameplay" && command.command.kind === "action-command" &&
						command.command.id === 4004
					)
				);
				f.ui.event( { kind: "activate", id: "ext2-page-next" } );
				commands.length = 0;
				f.ui.event( { kind: "key", code: "Digit1", alt: true } );
				assert.ok(
					commands.some( command =>
						command.kind === "gameplay" && command.command.kind === "action-command" &&
						command.command.id === 4003
					)
				);
				const origin = scene?.controls.find( c => c.id === "ext2-drag" )?.rect;
				assert.ok( origin );
				const beforeDrag = saves;
				f.ui.event( { kind: "drag", id: "ext2-drag", dx: 2, dy: 3 } );
				f.ui.event( { kind: "drag", id: "ext2-drag", dx: 4, dy: 5 } );
				assert.equal( saves, beforeDrag );
				f.ui.event( { kind: "drag-end", id: "ext2-drag", x: 0, y: 0 } );
				assert.equal( saves, beforeDrag + 1 );
				assert.deepEqual(
					/** @type {import('../../src/engine/foundation/ui/v1696-quickslots.ts').V1696QuickslotRecord} */ (lastSaved)
						.second.position,
					[ origin[0] + 6, origin[1] + 8 ]
				);
				f.ui.event( { kind: "activate", id: "ext-open" } );
				f.ui.event( { kind: "activate", id: "ext2-open" } );
				scene = settle( f, 25000 );
				assert.equal(
					scene?.controls.some( c => c.id.startsWith( "ext-page-" ) || c.id.startsWith( "ext2-page-" ) ),
					false
				);
				f.ui.event(
					/** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: false } })
				);
				assert.deepEqual( claims, [ true, false ] );
			} finally {
				f.dispose();
			}
		});
	}
}

test("same character on another division reloads the local bar", () => {
	let loads = 0;
	const f = uiFixture(
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		{
			loadV1696Quickslots: () => ({
				rows: [],
				second: { enabled: ++loads === 1, open: true, vertical: false, double: false, position: null }
			})
		}
	);
	try {
		f.state.session = { ...f.state.session, .../** @type {any} */ ({ divisionId: "first" }) };
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		let scene = settle( f, 1000 );
		assert.ok( scene?.controls.some( c => c.id === "ext2-drag" ) );
		f.state.session = { ...f.state.session, .../** @type {any} */ ({ divisionId: "second" }) };
		f.ui.event( { kind: "hover", id: "ext-drag" } );
		scene = settle( f, 7000 );
		assert.equal( loads, 2 );
		assert.equal( scene?.controls.some( c => c.id === "ext2-drag" ), false );
	} finally {
		f.dispose();
	}
});

test("disposing the active second bar releases Alt digits", () => {
	/** @type {boolean[]} */
	const claims = [];
	const f = uiFixture(
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		{
			loadV1696Quickslots: () => ({
				rows: [],
				second: { enabled: true, open: true, vertical: false, double: false, position: null }
			}),
			claimAltDigits: on => claims.push( on )
		}
	);
	try {
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: true } }) );
		settle( f, 1000 );
		assert.deepEqual( claims, [ true ] );
	} finally {
		f.dispose();
	}
	assert.deepEqual( claims, [ true, false ] );
});
