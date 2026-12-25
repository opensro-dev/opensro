/*
===========================================================================

store-page.test.mjs - a shard's own store page: what it gets and may ask

Uses the mall's real rules (item-mall.ts), so a purchase the native window
would refuse is refused here too.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const HUD = "../../src/engine/runtime/ui/hud/";
const { createStorePageHud } = await import( HUD + "store-page-hud.ts" );
const { createItemMall } = await import( HUD + "item-mall.ts" );
const { createMallDoll } = await import( HUD + "mall-doll.ts" );
const { storePageAction, storePageList } = await import( "../../src/engine/foundation/ui/store-page.ts" );
const { createStoreFrame } = await import( "../../src/engine/runtime/platform/store-frame.ts" );
const { createStoreCall } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/mall/store-call.ts"
);

const OFFER = {
	group: 1,
	shop: 1,
	tab: 2,
	slot: 0,
	packageId: 7,
	name: "SN_DRESS",
	description: "xxx",
	icon: "item/a.ddj",
	silk: 100,
	giftSilk: 0,
	currencyMask: 2,
	allowsPoints: false,
	purchaseLimit: 1,
	itemIds: [ 40 ]
};
const GOOD = "1:2:0:7";
const TABS = [
	{ shop: 1, tab: 2, category: "MALL_AVATAR", label: "Dress" },
	{ shop: 9, tab: 0, category: "MALL_HOT", label: "UIIT_STT_SILKMALL_UPDATE_ITEM" }
];
const FULL = [ 0, 0, 800, 600 ];

/*
================
world

A frame's view; a copy each time, as the worker's publication is.
================
*/
function world( mall = {}, gameplay = {} ) {
	return structuredClone( {
		session: { phase: "world", character: "Tester" },
		gameplay: {
			storePage: "/store/",
			localGid: 5,
			itemMall: {
				tabs: TABS,
				offers: [ OFFER ],
				silk: 200,
				earnedSilk: 0,
				earnedTradable: false,
				paidSilk: true,
				giftSilk: 500,
				points: 0,
				pending: false,
				revision: 1,
				...mall
			},
			...gameplay
		}
	} );
}

/*
================
store
================
*/
function store() {
	const sent = [], itemMall = createItemMall();
	const hud = createStorePageHud( {
		itemMall,
		doll: createMallDoll(),
		pictures: () => ({ step: () => false, dispose() {} }),
		strings: () => ({ SN_DRESS: "Dress" }),
		send: command => sent.push( command )
	} );
	return { hud, itemMall, sent };
}

test("only a shard with a page of its own opens it", () => {
	const { hud, itemMall } = store();
	assert.equal( hud.step( world(), 0 ), false );
	itemMall.open();
	assert.equal( hud.step( world( {}, { storePage: undefined } ), 0 ), false );
	assert.equal( hud.view(), undefined );
	assert.equal( hud.step( world(), 0 ), true );
	assert.deepEqual( [ hud.view().url, hud.view().state.goods[0].title ], [ "/store/", "Dress" ] );
	assert.deepEqual( hud.view().state.balances, { silk: 200, bonus: 500, honor: 0 } );
	assert.equal( hud.step( world(), 0 ), false, "a fresh copy of the same state tells nothing new" );
	hud.action( { kind: "close" } );
	hud.step( world(), 0 );
	assert.equal( hud.view(), undefined );
	assert.equal( itemMall.isOpen(), false );
});

test("a lost session closes the page, and the native mall never takes its place", () => {
	const { hud, itemMall } = store();
	const away = gameplay => ({ ...world( {}, gameplay ), session: { phase: "connecting" } });
	itemMall.open();
	hud.step( world(), 0 );
	assert.equal( hud.step( away( { storePage: undefined } ), 0 ), true );
	assert.deepEqual( [ hud.view(), itemMall.isOpen() ], [ undefined, false ] );
	itemMall.open();
	hud.step( away(), 0 );
	assert.equal( itemMall.isOpen(), false );
	assert.equal( hud.step( world(), 0 ), false, "the page waits for the next F10" );
});

test("a list that never came is asked for again, but not while the bag is busy", () => {
	const { hud, itemMall, sent } = store();
	const empty = gameplay => world( {}, { itemMall: undefined, ...gameplay } );
	itemMall.open();
	hud.step( empty( {} ), 1000 );
	hud.step( empty( {} ), 2000 );
	hud.step( empty( { inventoryPending: true } ), 9000 );
	assert.equal( sent.length, 0 );
	hud.step( empty( {} ), 9001 );
	hud.step( empty( {} ), 9002 );
	assert.deepEqual( sent, [ { kind: "mall-open" } ] );
	hud.step( world(), 99_000 );
	assert.equal( sent.length, 1 );
});

test("a purchase goes out once and its answer is told", () => {
	const { hud, itemMall, sent } = store();
	itemMall.open();
	hud.step( world(), 0 );
	hud.action( { kind: "buy", good: "1:2:0:8", quantity: 1 } );
	assert.equal( sent.length, 0, "a good at another price is another good" );
	hud.action( { kind: "buy", good: GOOD, quantity: 1 } );
	hud.action( { kind: "buy", good: GOOD, quantity: 1 } );
	assert.deepEqual( sent.map( command => command.kind ), [ "mall-buy" ] );
	assert.deepEqual( [ sent[0].request.packageId, sent[0].request.quantity ], [ 7, 1 ] );
	hud.step( world( { silk: 300 } ), 0 );
	assert.deepEqual( [ hud.view().state.busy, hud.view().state.balances.silk ], [ true, 300 ] );
	hud.step( world( { revision: 2, silk: 70 } ), 0 );
	const { busy, bought, problem } = hud.view().state;
	assert.deepEqual( [ busy, bought, problem ], [ false, 1, "" ] );
	hud.action( { kind: "buy", good: GOOD, quantity: 1 } );
	hud.step( world( { revision: 2, silk: 70 } ), 0 );
	assert.equal( sent.length, 1 );
	assert.equal( hud.view().state.problem, "Not enough Silk." );
});

test("a list the server pushes replaces the goods and settles no purchase", () => {
	const { hud, itemMall } = store();
	itemMall.open();
	hud.step( world(), 0 );
	hud.action( { kind: "buy", good: GOOD, quantity: 1 } );
	hud.step( world( { offers: [], pushes: 1 } ), 0 );
	const { busy, bought } = hud.view().state;
	assert.deepEqual( [ hud.view().state.goods.length, busy, bought ], [ 0, true, 0 ] );
});

test("a refused purchase says why and counts nothing", () => {
	const { hud, itemMall } = store();
	itemMall.open();
	hud.step( world(), 0 );
	hud.action( { kind: "buy", good: GOOD, quantity: 1 } );
	hud.step( world( { revision: 2, error: "Your bag is full." } ), 0 );
	assert.deepEqual( [ hud.view().state.bought, hud.view().state.problem ], [ 0, "Your bag is full." ] );
	hud.action( { kind: "dismiss" } );
	hud.step( world( { revision: 2, error: "Your bag is full." } ), 0 );
	assert.equal( hud.view().state.problem, "" );
});

test("the page's question and the program's answer pass unread", () => {
	const { hud, itemMall, sent } = store(), lane = createStoreCall();
	itemMall.open();
	hud.step( world(), 0 );
	hud.action( { kind: "call", id: 9, body: '{"any":1}' } );
	assert.deepEqual( sent, [ { kind: "store-call", id: 9, body: '{"any":1}' } ] );
	const frame = lane.request( 9, '{"any":1}' );
	assert.equal( frame.opcode, 26 );
	assert.equal( new TextDecoder().decode( frame.payload ), '{"id":9,"body":{"any":1}}' );
	const answer = value => lane.answer( new TextEncoder().encode( JSON.stringify( value ) ) );
	answer( { version: 1, id: 9, body: { some: "thing" } } );
	assert.equal( hud.step( world( {}, { storeReply: lane.reply() } ), 0 ), true );
	assert.deepEqual( hud.view().state.reply, { order: 1, id: 9, body: { some: "thing" } } );
	assert.equal( hud.step( world( {}, { storeReply: lane.reply() } ), 0 ), false );
	answer( { version: 1, id: 9, error: "busy" } );
	assert.deepEqual( lane.reply(), { order: 2, id: 9, error: "busy" } );
	assert.throws( () => answer( { version: 2, id: 9 } ) );
});

test("the mannequin is drawn only where the page left a hole for it", () => {
	const { hud, itemMall } = store();
	itemMall.open();
	hud.step( world(), 0 );
	const draw = () => {
		const quads = [], blocks = [];
		hud.draw( FULL, 5, quads, blocks );
		return { counts: [ quads.length, blocks.length ], doll: quads.at( -1 ).doll };
	};
	assert.deepEqual( draw().counts, [ 1, 1 ] );
	hud.action( { kind: "stage", rect: [ 500, 0, 200, 300 ] } );
	assert.deepEqual( draw().counts, [ 3, 1 ] );
	hud.action( { kind: "turn", by: 90 } );
	hud.action( { kind: "zoom", by: -1 } );
	assert.deepEqual( draw().doll, { gid: 5, yaw: Math.PI / 2, zoom: 1.15 } );
});

test("a listing names its shelves, and a marked good stands on the HOT shelf too", () => {
	const state = world( { offers: [ OFFER, { ...OFFER, slot: 1, badge: "new", silk: 0, giftSilk: 80 } ] } );
	const { categories, goods } = storePageList( /** @type {any} */ (state.gameplay.itemMall), key => key );
	assert.deepEqual( categories.map( row => [ row.key, row.shelves.map( shelf => shelf.id ) ] ).sort(), [
		[ "MALL_AVATAR", [ "1:2" ] ],
		[ "MALL_HOT", [ "9:0" ] ]
	] );
	assert.deepEqual( goods.map( good => [ good.id, good.silk, good.bonus, [ ...good.shelves ].sort() ] ), [
		[ GOOD, 100, 0, [ "1:2" ] ],
		[ "1:2:1:7", 0, 80, [ "1:2", "9:0" ] ]
	] );
	assert.equal( goods[0].outcome, "This item will be account-bound" );
});

test("one try-on per place: another tab's dress replaces the dress and keeps the wings", () => {
	const { hud, itemMall } = store();
	const row = ( packageId, tab, item, name ) => ({
		...OFFER,
		packageId,
		tab,
		slot: packageId,
		name,
		itemIds: [ item ]
	});
	const offers = [ OFFER, row( 8, 5, 41, "SN_WINGS" ), row( 9, 5, 42, "SN_OTHER" ) ];
	const step = clash => {
		itemMall.previewState( { wearable: [ 40, 41, 42 ], sockets: { 40: 1, 41: 2, 42: 1 }, clash } );
		hud.step( world( { offers } ), 0 );
		return hud.view().state;
	};
	itemMall.open();
	const { goods } = step( undefined );
	assert.deepEqual( goods.map( good => good.part ), [ "dress", "attachment", "dress" ] );
	for ( const good of goods ) hud.action( { kind: "wear", good: good.id } );
	assert.deepEqual( itemMall.previewRequest(), [ 41, 42 ] );
	assert.equal( step( undefined ).clash, undefined );
	assert.equal( step( 40 ).clash, "Dress" );
	assert.equal( step( 77 ).clash, "", "a piece the mall does not sell is the player's own" );
});

test("the ammunition follows the trained skills, not the plain attack", () => {
	const { hud, itemMall } = store();
	const skill = ( id, kind, mastery, level ) => ({
		id,
		masteries: [ { ID: mastery, Level: level } ],
		admit: { weaponKinds: [ kind, 0 ] }
	});
	const skillCatalog = [
		skill( 1, 6, 259, 0 ),
		skill( 2, 6, 259, 5 ),
		skill( 3, 12, 515, 1 ),
		skill( 4, 13, 515, 1 ),
		skill( 5, 12, 515, 0 )
	];
	const shoots = skills => {
		hud.step( world( {}, { skills, skillCatalog } ), 0 );
		return hud.view().state.ammunition;
	};
	itemMall.open();
	assert.deepEqual( shoots( [ 1, 4, 5 ] ), [] );
	assert.deepEqual( shoots( [ 1, 2 ] ), [ "arrow" ] );
	assert.deepEqual( shoots( [ 3, 4 ] ), [ "bolt" ] );
});

test("the page is told the character's sex once it is known", () => {
	const { hud, itemMall } = store();
	const told = localSex => {
		hud.step( world( {}, { localSex } ), 0 );
		return hud.view().state.gender;
	};
	itemMall.open();
	assert.deepEqual( [ undefined, 0, 1 ].map( told ), [ undefined, "female", "male" ] );
});

test("what a page sends is checked field by field", () => {
	const good = [
		{ kind: "ready" },
		{ kind: "buy", good: GOOD, quantity: 2 },
		{ kind: "history", list: "buy", period: 3 },
		{ kind: "call", id: 1, body: "{}" },
		{ kind: "stage", rect: null },
		{ kind: "stage", rect: [ 0, 1.5, 2, 3 ] },
		{ kind: "turn", by: -4 },
		{ kind: "pictures", paths: [ "a" ] }
	];
	for ( const action of good ) assert.deepEqual( storePageAction( { ...action, extra: 1 } ), action );
	const bad = [
		null,
		"ready",
		{},
		{ kind: "send-gold" },
		{ kind: "buy", good: GOOD, quantity: 0 },
		{ kind: "buy", good: GOOD, quantity: 1.5 },
		{ kind: "buy", good: 7, quantity: 1 },
		{ kind: "history", list: "all", period: 0 },
		{ kind: "history", list: "buy", period: 4 },
		{ kind: "call", id: 1, body: '{},"id":2' },
		{ kind: "call", id: 1, body: JSON.stringify( "x".repeat( 1000 ) ) },
		{ kind: "stage", rect: [ 0, 1, 2, Infinity ] },
		{ kind: "zoom", by: NaN },
		{ kind: "pictures", paths: [ 1 ] }
	];
	for ( const action of bad ) assert.equal( storePageAction( action ), null, JSON.stringify( action ) );
});

/*
================
frameWorld

As much of a browser as the store's frame touches: posts keeps what the page
was told and for which origin, and say is a message from the frame.
================
*/
function frameWorld( t ) {
	const posts = [],
		actions = [],
		page = { postMessage: ( message, origin ) => posts.push( [ message.kind, origin ] ) };
	/** @type {( event: any ) => void} */
	let hear = () => {};
	const element = () => ({ style: {}, remove() {}, focus() {}, contentWindow: page });
	const globals = {
		document: { createElement: element, body: { append() {} }, activeElement: null },
		window: { addEventListener: ( _, listener ) => (hear = listener) },
		location: { href: "https://game.example/play" }
	};
	for ( const [name, value] of Object.entries( globals ) ) {
		const before = Object.getOwnPropertyDescriptor( globalThis, name );
		Object.defineProperty( globalThis, name, { value, configurable: true } );
		t.after( () =>
			before ? Object.defineProperty( globalThis, name, before ) : Reflect.deleteProperty( globalThis, name )
		);
	}
	const frame = createStoreFrame( {
		send: action => actions.push( action.kind ),
		toUi: rect => rect,
		focusGame() {},
		cursor: () => "auto",
		signal: new AbortController().signal
	} );
	const say = ( data, origin, /** @type {any} */ source = page ) => hear( { data, origin, source } );
	return { frame, posts, actions, say };
}

test("only the page at the shard's address is heard and told", t => {
	const { frame, posts, actions, say } = frameWorld( t );
	const view = url => ({ url, state: { bought: 0 }, icons: new Map(), iconRevision: 0 });
	const site = "https://store.example", other = "https://other.example";
	frame.present( /** @type {any} */ (view( site + "/page/" )) );
	say( { kind: "ready" }, other );
	say( { kind: "ready" }, site, {} );
	assert.deepEqual( posts, [] );
	say( { kind: "ready" }, site );
	assert.deepEqual( posts, [ [ "open", site ], [ "state", site ] ] );
	say( { kind: "take-off" }, other );
	assert.deepEqual( actions, [] );
	say( { kind: "take-off" }, site );
	assert.deepEqual( actions, [ "take-off" ] );
	frame.present( /** @type {any} */ (view( "/store/" )) );
	say( { kind: "ready" }, "https://game.example" );
	assert.deepEqual( posts.at( -1 ), [ "state", "https://game.example" ], "a path is the client's own site" );
});
