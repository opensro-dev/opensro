/*
===========================================================================

party-matching-ui.test.mjs - current party order and color in the production HUD.

Leaders and members share the pinned row without sharing listing ownership.
The list scrolls with its own bar, and under the v1.696 interface option
the window takes the later client's captions.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { fontAtlas, uiFixture } from "../helpers/ui-fixture.mjs";

test("waiting for a listing keeps the world and skill bar usable outside the popup", t => {
	const sent = [], f = uiFixture( message => sent.push( message ) );
	t.after( () => f.dispose() );
	Object.assign( f.state.gameplay, {
		skills: [ 7 ],
		quickSlots: [ { slot: 1, kind: 0x49, payload: 7 } ]
	} );
	const [x, y] = [ f.state.width / 2, f.state.height / 2 ];
	for ( let now = 0; now < 1600; now += 100 ) f.ui.step( f.state, now );
	f.ui.event( { kind: "activate", id: "mall-notice-close" } );
	f.ui.step( f.state, 1600 );
	f.state.gameplay = {
		...f.state.gameplay,
		partyMatching: {
			auto: [],
			page: 1,
			pages: 1,
			rows: [],
			own: null,
			request: null,
			pending: null,
			result: null,
			joining: { name: "Listing leader", since: 1600 }
		}
	};
	const waiting = f.ui.step( f.state, 1800 );
	assert.ok( waiting );
	assert.equal(
		f.ui.blocks( x + 215, y + 100 ),
		false,
		"ground clicks and camera drags outside still reach the world"
	);
	assert.equal( f.ui.blocks( x, y ), true, "clicking the popup itself does not move the character" );
	assert.ok( waiting.controls.some( c => c.id === "hotbar:1" ), "the pointer can still use the skill slot" );
	f.ui.event( { kind: "key", code: "Digit1" } );
	f.ui.event( { kind: "activate", id: "hotbar:1" } );
	assert.deepEqual(
		sent.flatMap( m => m.kind === "gameplay" && "skillId" in m.command ? [ m.command.skillId ] : [] ),
		[ 7, 7 ]
	);
	f.ui.step( f.state, 2000 );
	assert.equal( f.ui.blocks( x, y ), true, "using the skill does not dismiss the popup" );
	f.ui.step( f.state, 11600 );
	assert.equal( f.ui.blocks( x, y ), false, "the ordinary waiting timeout still retires the popup" );
});

for ( const leader of [ true, false ] ) {
	test(`matching highlights the current party for ${leader ? "leaders" : "members"} on every page`, t => {
		const f = uiFixture();
		t.after( () => f.dispose() );
		const currentName = leader ? "Player" : "Leader";
		const current = {
			id: 99,
			party: 0,
			name: currentName,
			race: 0,
			members: 2,
			type: 3,
			purpose: 0,
			min: 1,
			max: 90,
			title: "Our party"
		};
		Object.assign( f.state.gameplay, {
			social: {
				localName: "Player",
				self: 1,
				leader: leader ? 1 : 2,
				options: 3,
				members: [ { id: 1, name: "Player" }, { id: 2, name: "Leader" } ]
			},
			partyMatching: {
				auto: [],
				page: 1,
				pages: 3,
				rows: [],
				own: leader ? current : null,
				request: null,
				pending: null,
				result: null
			}
		} );
		let now = 0, frame;
		/*
		================
		draw
		================
		*/
		function draw() {
			// One step per draw: the fixture settles pending assets and the
			// skill catalogue inside a step, so extra steps only repaint the
			// same settled frame (20 steps cost ~28 s of this file's ~36 s).
			frame = f.ui.step( f.state, now += 100 ) ?? frame;
			assert.ok( frame );
			return frame;
		}
		draw();
		f.ui.event( { kind: "activate", id: "open-window:Party Matching" } );
		for ( let page = 1; page <= 3; page++ ) {
			f.state.gameplay = {
				...f.state.gameplay,
				partyMatching: {
					...f.state.gameplay.partyMatching,
					page,
					rows: [ { ...current, id: page, name: "Other" }, current, {
						...current,
						id: page + 10,
						name: "Another"
					} ]
				}
			};
			for ( const sort of [ 60, 60, 63, 63 ] ) {
				f.ui.event( { kind: "activate", id: "party-match:" + sort } );
				const frame = draw();
				const rows = frame.controls.filter( control => control.id.startsWith( "party-match-row:" ) );
				assert.equal( rows[0]?.id, "party-match-row:99" );
				assert.equal( rows.length, 3 );
				for ( const row of rows ) {
					const inside = f.scenes.at( -1 ).quads.filter( quad =>
							quad.rect[0] >= row.rect[0] && quad.rect[0] < row.rect[0] + row.rect[2] &&
							quad.rect[1] >= row.rect[1] && quad.rect[1] < row.rect[1] + row.rect[3]
						),
						glyphs = inside.filter( quad => quad.texture === fontAtlas.image ),
						icons = inside.filter( quad => quad.texture.includes( "/interface/party/pt_" ) );
					assert.ok( glyphs.length > 0 );
					assert.ok( icons.length > 0 );
					// The current party's text and type icon share the native tint.
					for ( const quad of [ ...glyphs, ...icons ] ) {
						assert.deepEqual(
							quad.color,
							row.id === "party-match-row:99" ? [ 135 / 255, 233 / 255, 1, 1 ] : [ 1, 1, 1, 1 ]
						);
					}
					// The background looks the same on every row.
					assert.ok( !inside.some( quad => quad.texture === "" ) );
				}
				assert.equal( !!frame.controls.find( control => control.id === "party-match:19" )?.disabled, !leader );
				assert.equal( !!frame.controls.find( control => control.id === "party-match:20" )?.disabled, !leader );
			}
		}
		if ( !leader ) {
			f.state.gameplay = { ...f.state.gameplay, social: { ...f.state.gameplay.social, leader: 0, members: [] } };
			f.ui.event( { kind: "activate", id: "party-match:60" } );
			const rows = draw().controls.filter( control => control.id.startsWith( "party-match-row:" ) );
			assert.equal( rows[0].id, "party-match-row:3" );
		}
	});
}

/*
================
listing
================
*/
function listing( id, race ) {
	return { id, party: 0, name: "P" + id, race, members: 1, type: 0, purpose: 0, min: 1, max: 90, title: "Row " + id };
}

for ( const on of [ false, true ] ) {
	test(`matching scrolls with its bar and names races, later skin ${on}`, t => {
		const f = uiFixture();
		t.after( () => f.dispose() );
		const rows = Array.from( { length: 20 }, ( _, i ) => listing( 100 + i, i & 1 ) );
		Object.assign( f.state.gameplay, {
			partyMatching: { auto: [], page: 1, pages: 1, rows, own: null, request: null, pending: null, result: null }
		} );
		let now = 0, frame;
		const draw = () => {
			for ( let i = 0; i < 20; i++ ) frame = f.ui.step( f.state, now += 100 ) ?? frame;
			assert.ok( frame );
			return frame;
		};
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { v1696Interface: on } }) );
		draw();
		f.ui.event( { kind: "activate", id: "open-window:Party Matching" } );
		const first = () => draw().controls.find( c => c.id.startsWith( "party-match-row:" ) )?.id;
		assert.equal( first(), "party-match-row:100" );
		const listed = draw();
		for ( const id of [ "party-match-scroll-up", "party-match-scroll-thumb", "party-match-scroll-down" ] ) {
			assert.ok( listed.controls.some( c => c.id === id ), id );
		}
		f.ui.event( { kind: "activate", id: "party-match-scroll-down" } );
		assert.equal( first(), "party-match-row:101" );
		f.ui.event( { kind: "activate", id: "party-match-scroll-up" } );
		assert.equal( first(), "party-match-row:100" );
		// org_ss/party_matching.png: the later client reads "No.", "CHN" and "EUR".
		// A caption that does not fit its button drops to the smaller font 1.
		const shown = value => f.hasText( value ) || f.hasText( value, "1" );
		for ( const [retail, later] of [ [ "Number", "No." ], [ "Chinese", "CHN" ], [ "Europe", "EUR" ] ] ) {
			assert.equal( shown( later ), on, later );
			assert.equal( shown( retail ), !on, retail );
		}
	});
}

for ( const flexibleGameWindows of [ false, true ] ) {
	test(`the party box drawn is the one that answers, movable windows ${flexibleGameWindows}`, t => {
		/** @type {any[]} */
		const sent = [];
		const f = uiFixture( c => {
			// Opening the window asks for its page.
			if ( c.kind === "gameplay" && c.command.kind !== "party-match-page" ) sent.push( c.command );
		} );
		t.after( () => f.dispose() );
		const own = listing( 9, 0 ),
			ask = ( a, name ) => ({
				a,
				b: 42,
				expires: 1e9,
				member: { id: 77, name, model: 1907, level: 20, region: 1 }
			});
		let now = 0;
		/** @type {any} */
		let frame;
		const show = request => {
			f.state.gameplay = {
				...f.state.gameplay,
				partyMatching: {
					auto: [],
					page: 1,
					pages: 1,
					rows: [ own ],
					own,
					request,
					pending: null,
					result: null
				}
			};
			for ( let i = 0; i < 10; i++ ) frame = f.ui.step( f.state, now += 100 ) ?? frame;
			return frame.controls.map( c => c.id ).filter( id => /^party-(form|answer)/.test( id ) ).sort();
		};
		const click = id => f.ui.event( { kind: "activate", id } ), key = code => f.ui.event( { kind: "key", code } );
		f.state.gameplay.social = { localName: "Player", self: 1, leader: 0, options: 3, members: [] };
		f.state.gameplay.progression = { level: 10, masteries: [] };
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: { flexibleGameWindows } }) );
		show( null );
		click( "open-window:Party Matching" );
		show( null );

		// Deleting: the request takes the question's place, buttons and keys.
		const question = [ "party-form-cancel", "party-form-confirm" ],
			answers = [ "party-answer:0", "party-answer:1" ];
		click( "party-match:20" );
		assert.deepEqual( show( null ), question );
		assert.deepEqual( show( ask( 7, "First" ) ), answers );
		click( "party-form-confirm" );
		assert.equal( sent.length, 0, "the covered question deletes nothing" );
		click( "party-answer:0" );
		assert.deepEqual( show( ask( 8, "Second" ) ), answers );
		key( "Enter" );
		assert.deepEqual( sent.map( c => [ c.kind, c.a, c.answer ] ), [
			[ "party-match-answer", 7, 0 ],
			[ "party-match-answer", 8, 1 ]
		] );
		assert.deepEqual( show( null ), question, "the question returns when the request is gone" );
		key( "Escape" );
		assert.deepEqual( show( null ), [] );
		click( "party-match:20" );
		show( null );
		key( "Enter" );
		assert.equal( sent.at( -1 ).kind, "party-match-delete" );

		// Typing a title: what is typed on goes nowhere, and the form keeps its text.
		click( "party-match:19" );
		show( null );
		const type = value =>
			f.ui.event( {
				kind: "edit",
				id: "party-form-title",
				value,
				start: value.length,
				end: value.length,
				composing: false
			} );
		f.ui.event( { kind: "focus", id: "party-form-title" } );
		type( "Kept" );
		assert.deepEqual( show( ask( 9, "Third" ) ), answers );
		type( "Kepttttt" );
		f.ui.event( { kind: "focus", id: null } );
		key( "Escape" );
		assert.deepEqual( [ sent.at( -1 ).a, sent.at( -1 ).answer ], [ 9, 2 ] );
		show( null );
		assert.equal( frame.controls.find( c => c.id === "party-form-title" ).value, "Kept" );
	});
}

for (
	const [flexibleGameWindows, v1696Interface] of [ [ false, false ], [ false, true ], [ true, false ], [
		true,
		true
	] ]
) {
	test(`a request to join comes before the Academy form, movable ${flexibleGameWindows}, later ${v1696Interface}`, t => {
		/** @type {any[]} */
		const sent = [];
		const f = uiFixture( c => {
			if ( c.kind === "gameplay" && !c.command.kind.endsWith( "-page" ) ) sent.push( c.command );
		} );
		t.after( () => f.dispose() );
		const own = listing( 9, 0 ), member = { id: 77, name: "Asker", model: 1907, level: 20, region: 1 };
		const academy = { page: 1, pages: 1, rows: [], own: null, request: null };
		let now = 0;
		/** @type {any} */
		let frame;
		const show = request => {
			const partyMatching = {
				auto: [],
				page: 1,
				pages: 1,
				rows: [ own ],
				own,
				request,
				pending: null,
				result: null
			};
			f.state.gameplay = /** @type {any} */ ({ ...f.state.gameplay, academy, partyMatching });
			for ( let i = 0; i < 12; i++ ) frame = f.ui.step( f.state, now += 100 ) ?? frame;
			const ids = frame.controls.map( c => c.id );
			return [ "party-answer:1", "academy-form-confirm" ].filter( id => ids.includes( id ) );
		};
		const click = id => f.ui.event( { kind: "activate", id } ), key = code => f.ui.event( { kind: "key", code } );
		const type = value =>
			f.ui.event( {
				kind: "edit",
				id: "academy-form-detail",
				value,
				start: value.length,
				end: value.length,
				composing: false
			} );
		const preferences = { flexibleGameWindows, v1696Interface };
		f.ui.event( /** @type {any} */ ({ kind: "experimental-preferences", value: preferences }) );
		show( null );
		show( null );
		click( "open-window:Academy Matching" );
		show( null );
		click( "academy-register" );
		type( "Draft" );
		assert.deepEqual( show( null ), [ "academy-form-confirm" ] );
		assert.deepEqual( show( { a: 7, b: 42, expires: 1e9, member } ), [ "party-answer:1" ] );
		type( "Late" );
		click( "academy-form-confirm" );
		assert.equal( sent.length, 0, "the covered form sends nothing" );
		key( "Enter" );
		assert.deepEqual( sent, [ { kind: "party-match-answer", a: 7, b: 42, answer: 1 } ] );
		assert.deepEqual( show( null ), [ "academy-form-confirm" ] );
		key( "Enter" );
		assert.deepEqual( sent.at( -1 ), { kind: "academy-register", recruit: 1, detail: "Draft" } );
	});
}

/*
================
shopFixture

A buy question and a request to join on one screen. ask opens the question,
request lets the player ask; both answer the drawn control ids.
================
*/
function shopFixture( preferences = {} ) {
	/** @type {any[]} */
	const sent = [];
	const f = uiFixture( c => sent.push( c.command ) );
	Object.assign( f.state.gameplay, {
		target: 17,
		targetCapabilities: 1,
		inventorySlotCount: 109,
		equipmentSlotCount: 13,
		progression: { gold: "5000", masteries: [] }
	} );
	f.state.entities.push( { ...f.state.entities[0], gid: 17, kind: "npc", name: "Merchant" } );
	let now = 0;
	/** @type {any} */
	let frame;
	const draw = () => {
		for ( let i = 0; i < 12; i++ ) frame = f.ui.step( f.state, now += 100 ) ?? frame;
		return frame.controls.map( c => c.id );
	};
	const send = event => f.ui.event( /** @type {any} */ (event) );
	const game = values => {
		f.state.gameplay = /** @type {any} */ ({ ...f.state.gameplay, ...values });
		return draw();
	};
	send( { kind: "experimental-preferences", value: preferences } );
	draw();
	send( { kind: "activate", id: "shop-open" } );
	draw();
	const offers = [ { tab: 0, slot: 2, refObjId: 3630, name: "Potion", price: "60", maxStack: 50 } ];
	game( { shop: { npc: 17, name: "Merchant", offers }, shopCompletionRevision: 1 } );
	return {
		f,
		sent,
		send,
		draw,
		ask: () => {
			game( { partyMatching: null } );
			send( { kind: "activate", id: "shop-offer:0" } );
			return draw();
		},
		request: () => {
			const member = { id: 77, name: "Asker", model: 1907, level: 20, region: 1 };
			const request = { a: 7, b: 42, expires: 1e9, member };
			return game( {
				partyMatching: {
					auto: [],
					page: 1,
					pages: 1,
					rows: [],
					own: null,
					request,
					pending: null,
					result: null
				}
			} );
		},
		raise: ( id, dx, dy ) => {
			send( { kind: "press", id } );
			send( { kind: "drag", id, dx, dy } );
			send( { kind: "drag-end", id } );
			return draw();
		}
	};
}
const BUY = { kind: "shop-buy", tab: 0, slot: 2, quantity: 1 };
const ACCEPT = { kind: "party-match-answer", a: 7, b: 42, answer: 1 };

test("a request to join under a shop question leaves the keys and buttons to the question", t => {
	const { f, sent, send, draw, ask, request } = shopFixture();
	t.after( () => f.dispose() );
	for ( const answer of [ { kind: "key", code: "Enter" }, { kind: "activate", id: "shop-trade" } ] ) {
		ask();
		const ids = request();
		assert.deepEqual( [ ids.includes( "shop-trade" ), ids.includes( "party-answer:1" ) ], [ true, false ] );
		sent.length = 0;
		send( answer );
		assert.deepEqual( sent, [ BUY ], answer.kind );
		draw();
	}
});

for ( const v1696Interface of [ false, true ] ) {
	test(`with movable windows the front question gets the keys, later ${v1696Interface}`, t => {
		const { f, sent, send, draw, ask, request, raise } = shopFixture( {
			flexibleGameWindows: true,
			v1696Interface
		} );
		t.after( () => f.dispose() );
		/** @type {[string, any[]][]} */
		const front = [ [ "Enter", [ BUY ] ], [ "Escape", [] ] ];
		for ( const [code, expected] of front ) {
			ask();
			raise( "shop-dialog-drag", -320, 0 );
			const drawn = request();
			assert.ok( drawn.includes( "shop-trade" ) && drawn.includes( "party-answer:1" ), "both are drawn" );
			const ids = raise( "shop-dialog-drag", 320, 80 );
			assert.ok( ids.indexOf( "shop-trade" ) > ids.indexOf( "party-answer:1" ), "the question is in front" );
			sent.length = 0;
			send( { kind: "key", code } );
			assert.deepEqual( sent, expected, code );
			assert.equal( draw().includes( "shop-trade" ), false, "the question is answered" );
			sent.length = 0;
			send( { kind: "key", code: "Enter" } );
			assert.deepEqual( sent, [ ACCEPT ], "then the request is next" );
		}
		ask();
		request();
		sent.length = 0;
		send( { kind: "key", code: "Enter" } );
		assert.deepEqual( sent, [ ACCEPT ], "a request in front is answered first" );
	});
}
