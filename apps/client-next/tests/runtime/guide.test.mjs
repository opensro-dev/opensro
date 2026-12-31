/*
===========================================================================

guide.test.mjs - tests for the client modules it imports

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import { isPlaceholderText, loadEnglishCompletions } from "../../../../scripts/build/shared/englishCompletions.mjs";
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { collectGuideImageReferences } from "../../../../scripts/build/shared/guideImageReferences.mjs";
import { readGameText, TEXTDATA_FOLDER, imagePublicRoot } from "../../../../scripts/build/shared/resourceIo.mjs";
import { gameImageTexture } from "../../../../scripts/build/textures/gameImages.mjs";
import path from "node:path";
import { readGameLocalizedTextDataRows } from "../../../../scripts/build/shared/textDataIo.mjs";
import { readPublishedAssetBytes, readPublishedAssetJson } from "../../../../scripts/lib/publishedAsset.mjs";
import { configuredLevelCap } from "../../../../scripts/build/shared/levelCap.mjs";

/*
================
load
================
*/
async function load( path ) {
	return import( sourceFileUrl( path ).href );
}
const { guideBootstrap, revealGuide, automaticGuide, bubbleGuideBootstrap, dismissBubbleGuide } = await load(
	"src/engine/foundation/gameplay/guide.ts"
);
const { shardHelpArticles, withShardHelp } = await load( "src/engine/foundation/ui/shard-help.ts" );
test("the private SP command is explained only on shards that offer it", () => {
	const articles = shardHelpArticles();
	assert.deepEqual( withShardHelp( articles, [], [] ), [] );
	const rows = withShardHelp( articles, [], [ "skill-progress" ] );
	assert.equal( rows[1].title, "Skill Points" );
	assert.match( JSON.stringify( rows[1].tokens ), /\/sp/ );
});
test("the account-bound Seal of Sun is explained only on shards that run it", () => {
	const articles = shardHelpArticles();
	const titles = ( topics ) => withShardHelp( articles, [], topics ).map( ( row ) => row.title );
	assert.deepEqual( titles( [ "direct" ] ), [ "Shard rules", "Trade a prize" ] );
	assert.deepEqual( titles( [ "direct", "sun-bound" ] ), [ "Shard rules", "Trade a prize", "Seal of Sun prizes" ] );
	const rows = withShardHelp( articles, [], [ "sun-bound" ] );
	assert.match( JSON.stringify( rows[1].tokens ), /account-bound/ );
});
const { guideTokens } = await load( "src/engine/foundation/ui/guide-content.ts" );
const { createGuideResources } = await load( "src/engine/runtime/ui/guide/resources.ts" );
const { createGameplay } = await load( "src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts" );
const { createEntities } = await load( "src/engine/runtime/simulation/worker/session/world/entities/entities.ts" );
const { generalGuideArticles, CLOSING_ARTICLE } = await load( "src/engine/foundation/ui/guide-catalog.ts" );

test("guide publication discovers inline images and publishes the retail containers", async () => {
	assert.deepEqual(
		collectGuideImageReferences(
			'<IMG src="interface\\guide\\gd_start.ddj"><img src="interface/guide/gd_start.ddj">'
		),
		[ "interface/guide/gd_start.ddj" ]
	);
	assert.throws( () => collectGuideImageReferences( '<img src="interface/../secret.ddj">' ) );
	const references = collectGuideImageReferences( await readGameText( `${TEXTDATA_FOLDER}/texthelp.txt` ) );
	assert.ok( references.includes( "interface/guide/gd_start.ddj" ) );
	assert.ok( references.includes( "interface/image/eguide_minimap.ddj" ) );
	for ( const reference of references ) {
		const relative = path.join( "Media_extracted", reference.replace( /\.ddj$/, ".texture" ) );
		// The published image is the archive image's own native container
		// (textures/gameImages.mjs), not a staged copy: the same bytes.
		assert.deepEqual(
			await readFile( path.join( imagePublicRoot, relative ) ),
			gameImageTexture( `Media/${reference}` ),
			reference
		);
	}
});
test("gameplay retains guide state only after successful native enqueue and resets at bootstrap", () => {
	let refuse = true;
	const sent = [],
		owner = createGameplay( f => {
			if ( refuse ) throw Error( "closed transport" );
			sent.push( f );
		} );
	owner.bootstrap( { localPlayerEntry: { countryByte9c: 0 }, eventGuideStateMask: 0 } );
	owner.seed( { gid: 1, regionId: 0x62a7, x: 0, y: 0, z: 0, heading: 0 } );
	assert.throws( () => owner.command( { kind: "guide-event", event: 1 }, 0, undefined ), /closed transport/ );
	assert.equal( owner.take().guide.seenMask, 0 );
	refuse = false;
	owner.command( { kind: "guide-event", event: 1 }, 0, undefined );
	assert.equal( owner.take().guide.seenMask, 1 );
	owner.command( { kind: "guide-event", event: 1 }, 0, undefined );
	assert.equal( sent.length, 1 );
	owner.bootstrap( { localPlayerEntry: { countryByte9c: 0 }, eventGuideStateMask: 0 } );
	assert.equal( owner.take().guide.seenMask, 0 );
});
test("gameplay retains bubble state only after the ack enqueues and resets at bootstrap", () => {
	let refuse = true;
	const sent = [],
		owner = createGameplay( f => {
			if ( refuse ) throw Error( "closed transport" );
			sent.push( f );
		} );
	const entry = { localPlayerEntry: { countryByte9c: 0 }, eventGuideStateMask: 0, bubbleGuideStateMask: 0 };
	owner.bootstrap( entry );
	owner.seed( { gid: 1, regionId: 0x62a7, x: 0, y: 0, z: 0, heading: 0 } );
	assert.throws(
		() => owner.command( { kind: "bubble-guide-dismiss", event: 2 }, 0, undefined ),
		/closed transport/
	);
	assert.equal( owner.take().bubbleGuide.seenMask, 0 );
	refuse = false;
	owner.command( { kind: "bubble-guide-dismiss", event: 2 }, 0, undefined );
	const view = owner.take();
	assert.equal( view.bubbleGuide.seenMask, 2 );
	assert.equal( view.guide.seenMask, 0, "the popup lane's bits never move" );
	assert.equal( sent.length, 1 );
	assert.equal( sent[0].opcode, 0x7fde );
	assert.deepEqual( [ ...sent[0].payload ], [ 2, 0, 0, 0, 0, 0, 0, 0 ] );
	owner.command( { kind: "bubble-guide-dismiss", event: 2 }, 0, undefined );
	assert.equal( sent.length, 1, "an already-seen bubble acks nothing twice" );
	owner.bootstrap( entry );
	assert.equal( owner.take().bubbleGuide.seenMask, 0 );
});
test("local spawn retains server visual flags instead of synthesizing a beginner mark", () => {
	const owner = createEntities();
	owner.bootstrap( {
		protocolVersion: 3,
		nativeResult: 1,
		refObjSnapshot: [],
		character: { name: "Fixture" },
		localPlayerEntry: {
			modelRef: 1933,
			visualFlags: 2,
			startProfile: { regionId: 0x62a7, x: 0, y: 0, z: 0, angle: 0 }
		}
	} );
	const payload = new Uint8Array( 8 );
	new DataView( payload.buffer ).setUint32( 0, 7, true );
	owner.receive( { opcode: 0x32a6, payload } );
	assert.equal( owner.take().events.find( e => e.kind === "spawn" ).entity.visualFlags, 2 );
});
test("first entry acknowledges exact native mask once; durable re-entry preserves all bits", () => {
	const original = guideBootstrap( { localPlayerEntry: { countryByte9c: 0 }, eventGuideStateMask: 0x80000000 } ),
		next = revealGuide( original, 1 );
	assert.deepEqual( [ ...next.frame.payload ], [ 1, 0, 0, 128 ] );
	assert.equal( next.frame.opcode, 0x707b );
	assert.equal( original.seenMask, 0x80000000 );
	assert.equal( revealGuide( next.state, 1 ), null );
	assert.equal(
		revealGuide(
			guideBootstrap( { localPlayerEntry: { countryByte9c: 0 }, eventGuideStateMask: next.state.seenMask } ),
			1
		),
		null
	);
	assert.throws( () => guideBootstrap( { localPlayerEntry: { countryByte9c: 0 }, eventGuideStateMask: -1 } ) );
	assert.throws( () => revealGuide( original, 22 ) );
});
test("beginner bubbles keep their own mask; a dismissal acks the full mask once", () => {
	const state = bubbleGuideBootstrap( { bubbleGuideStateMask: 5 } );
	assert.deepEqual( state, { seenMask: 5 } );
	assert.equal( bubbleGuideBootstrap( {} ), undefined, "no server mask, no bubble plane" );
	assert.throws( () => bubbleGuideBootstrap( { bubbleGuideStateMask: -1 } ) );
	assert.throws( () => bubbleGuideBootstrap( { bubbleGuideStateMask: 1 << 21 } ) );
	// Bit 0 is already seen: a repeated dismissal sends nothing.
	assert.equal( dismissBubbleGuide( state, 1 ), null );
	const next = dismissBubbleGuide( state, 2 );
	assert.equal( next.frame.opcode, 0x7fde );
	assert.deepEqual( [ ...next.frame.payload ], [ 7, 0, 0, 0, 0, 0, 0, 0 ] );
	assert.equal( next.state.seenMask, 7 );
	assert.equal( state.seenMask, 5, "the accepted state is a new snapshot" );
	assert.equal( dismissBubbleGuide( next.state, 2 ), null );
	assert.throws( () => dismissBubbleGuide( state, 0 ) );
	assert.throws( () => dismissBubbleGuide( state, 22 ) );
	// The stored mask returns through bootstrap exactly (relog memory).
	assert.equal(
		dismissBubbleGuide( bubbleGuideBootstrap( { bubbleGuideStateMask: next.state.seenMask } ), 2 ),
		null
	);
});
test("automatic guide scan preserves native precedence and novice-region edges", () => {
	const facts = { moved: true, regionId: 0x62a7, monster: true, hp: 50, maxHp: 100 };
	assert.equal( automaticGuide( 0, facts ), 7 );
	assert.equal( automaticGuide( 64, facts ), 5 );
	assert.equal( automaticGuide( 80, facts ), 2 );
	assert.equal( automaticGuide( 82, { ...facts, moved: false, regionId: 0x62a9 } ), null );
	assert.equal( automaticGuide( 82, { ...facts, moved: false, regionId: 0x62aa } ), 4 );
});
test("published event articles parse without dropping native images, colors or emphasis", async () => {
	const data = await readPublishedAssetJson( "/assets/data/event-guide-catalog.json" );
	const nativeQuest = readGameLocalizedTextDataRows( `${TEXTDATA_FOLDER}/texthelp.txt` ).find( row =>
		row[1] === "SRO_GGW_EVE_QUEST"
	);
	assert.equal( nativeQuest?.[8], "", "the extracted English quest article is authored empty" );
	// Retail ships this article without English; the product localization
	// layer (englishCompletions/texthelp.json) supplies it.
	assert.equal(
		data.eventRowsByState[21].englishContent,
		loadEnglishCompletions( "texthelp.txt" ).SRO_GGW_EVE_QUEST?.english
	);
	for ( const [id, row] of Object.entries( data.eventRowsByState ) ) {
		assert.ok( guideTokens( row.englishContent ).length > 0, `article ${id}` );
	}
	const first = guideTokens( data.eventRowsByState[1].englishContent );
	assert.ok( first.some( t => t.kind === "image" && t.path.endsWith( "gd_start.texture" ) ) );
	assert.ok( first.some( t => t.kind === "text" && t.strong ) );
	assert.ok( first.some( t => t.kind === "text" && t.color?.[0] === 1 ) );
	assert.throws( () => guideTokens( '<img src="interface\\..\\secret.ddj">' ) );
});
test("guide resource lifetime cancels owned work and ignores late completions", () => {
	let serial = 0, takes = 0;
	const canceled = [];
	const owner = createGuideResources( {
		available: () => 4,
		request: () => ++serial,
		take: () => {
			takes++;
			return null;
		},
		cancel: id => canceled.push( id )
	}, "http://fixture.invalid" );
	owner.step();
	assert.equal( serial, 8 );
	owner.dispose();
	owner.step();
	assert.deepEqual( canceled, [ 1, 2, 3, 4, 5, 6, 7, 8 ] );
	assert.equal( takes, 0 );
	assert.equal( owner.data(), null );
});
test("published guide resource batch admits completely", async () => {
	const paths = [
		"cif/layouts/ifgameguide.json",
		"data/event-guide-catalog.json",
		"text/texthelp.en.json",
		"text/textuisystem.en.json",
		"cif/layouts/ifmentormatch.json",
		"cif/layouts/ifmentormatchslot.json",
		"data/questData.json",
		"cif/layouts/ifggmenu.json"
	];
	const buffers = await Promise.all( paths.map( async p => {
		const b = await readPublishedAssetBytes( "/assets/" + p );
		return b.buffer.slice( b.byteOffset, b.byteOffset + b.byteLength );
	} ) );
	let id = 0;
	const owner = createGuideResources( {
		available: () => 4,
		request: () => ++id,
		take: i => ({ kind: "bytes", buffer: buffers[i - 1] }),
		/*
================
cancel
================
		*/
		cancel() {}
	}, "http://fixture.invalid" );
	// The session publishes the shard's cap before the guide loads (#5594).
	owner.step( true, configuredLevelCap() );
	owner.step( true, configuredLevelCap() );
	assert.equal( owner.error(), null );
	assert.equal( owner.data().articles.length, 21 );
	const data = owner.data();
	const pictures = [
		...data.general.map( row => row.tokens ),
		...data.articles.flatMap( row => [ row.tokens, row.european ?? [] ] )
	].flat().filter( token => token.kind === "image" );
	assert.ok( pictures.length > 0 );
	for ( const image of pictures ) assert.ok( data.warmPaths.includes( image.path ), image.path );
	for ( const layout of [ data.layout, data.menu, data.mentor, data.mentorSlot ] ) {
		for ( const node of Object.values( layout ) ) {
			if ( node.texture?.endsWith( ".texture" ) ) {
				assert.ok( data.warmPaths.includes( node.texture ), node.texture );
			}
		}
	}
	assert.equal( new Set( data.warmPaths ).size, data.warmPaths.length );
	for ( const article of owner.data().articles ) {
		// Article 21 has English from the localization layer now, so it shares
		// the non-European shape: its European branch is its own content.
		if ( [ 1, 3, 13 ].includes( article.id ) ) assert.notDeepEqual( article.tokens, article.european );
		else {
			assert.ok( article.tokens.length > 0, `article ${article.id}` );
			assert.deepEqual( article.tokens, article.european );
		}
	}
	// This extracted media's English European fields are empty. Editing notes
	// from another column must never become guide text or trigger a seen ack.
	const source = await readPublishedAssetJson( "/assets/data/event-guide-catalog.json" );
	for ( const id of [ 1, 3, 13 ] ) {
		assert.equal(
			owner.data().articles.find( a => a.id === id ).european === null,
			source.eventRowsByState[id].englishEuropeanContent === ""
		);
	}
	const retained = owner.quests( 1, [], [] );
	assert.equal( owner.quests( 1, [], [] ), retained, "unchanged quest inputs reuse eligibility" );
	const completed = owner.quests( 1, [], [ 2 ] );
	assert.notEqual( completed, retained );
	assert.ok( completed.some( r => r.id === 100002 ) );
	assert.notEqual( owner.quests( 2, [], [ 2 ] ), completed, "level changes invalidate eligibility" );
	owner.dispose();
	assert.deepEqual( owner.quests( 1, [], [] ), [] );
});
test("general guide menu carries the completed guild title with no unrenderable rows", async () => {
	const [guide, help] = await Promise.all(
		[ "data/event-guide-catalog.json", "text/texthelp.en.json" ].map( async p =>
			await readPublishedAssetJson( "/assets/" + p )
		)
	);
	const articles = generalGuideArticles( guide, help.entries );
	const menu = articles.filter( a => a.depth === 0 );
	assert.equal( menu.find( a => a.id === 10000 ).title, "Guild system" );
	for ( const row of menu ) {
		assert.match( row.title, /[A-Za-z]/, "every general menu row stays renderable: " + row.id );
	}
});

test("native level, inventory and abnormal producers retain their discriminating gates", async () => {
	const { guideLevelEvents, guideInventoryEvents, guideAbnormalEvent, queueGuide } = await load(
		"src/engine/foundation/gameplay/guide.ts"
	);
	assert.deepEqual( guideLevelEvents( 18, 20 ), [ 8, 12, 13 ] );
	assert.deepEqual( guideLevelEvents( 19, 19 ), [] );
	assert.deepEqual( guideLevelEvents( undefined, 20 ), [] );
	const summons = new Map( [ [ 7, 0x9c6 ], [ 8, 0x11c6 ] ] ),
		items = [ { slot: 8, refObjId: 1, typeFlags: 0xbac }, { slot: 14, refObjId: 2, typeFlags: 0x1bac }, {
			slot: 15,
			refObjId: 7,
			typeFlags: 0x11ec
		}, { slot: 16, refObjId: 8, typeFlags: 0x11ec } ];
	assert.deepEqual( guideInventoryEvents( items, 13, summons ), [ 3, 14, 17, 18 ] );
	assert.deepEqual( guideInventoryEvents( [ { slot: 1, refObjId: 7, typeFlags: 0x91ec } ], 13, summons ), [] );
	assert.deepEqual( guideAbnormalEvent( new Uint8Array( 4 ) ), [] );
	assert.deepEqual( guideAbnormalEvent( Uint8Array.of( 1, 0, 0, 0, 0, 0, 0, 0, 0 ) ), [ 11 ] );
	assert.throws( () => guideAbnormalEvent( Uint8Array.of( 1, 0, 0, 0 ) ) );
	let state = queueGuide( guideBootstrap( { eventGuideStateMask: 0, localPlayerEntry: { countryByte9c: 0 } } ), [
		8,
		12,
		13,
		8
	] );
	assert.deepEqual( state.pending, [ 8, 12, 13 ] );
	state = revealGuide( state, 8 ).state;
	assert.deepEqual( queueGuide( state, [ 8, 13 ] ).pending, [ 12, 13 ] );
});

test("academy page and join are independent of persisted membership and clear only their matching requests", async () => {
	const { academyBootstrap, academyRequest, academyPacket } = await load(
		"src/engine/foundation/gameplay/academy.ts"
	);
	const original = academyBootstrap( { academyMember: false } ),
		page = academyRequest( original, { kind: "academy-page", page: 1 } );
	assert.equal( original.page, 1, "pages are 1-based, the party board's convention" );
	assert.deepEqual( [ ...page.frame.payload ], [ 1 ] );
	assert.equal( page.frame.opcode, 0x7701 );
	assert.equal( original.request, null );
	assert.throws( () => academyRequest( original, { kind: "academy-page", page: 0 } ) );
	assert.throws( () => academyRequest( page.state, { kind: "academy-page", page: 1 } ) );
	const bytes = [ 1, 1, 1, 1 ],
		u32 = n => bytes.push( n & 255, n >>> 8 & 255, n >>> 16 & 255, n >>> 24 ),
		str = ( s, wide ) => {
			bytes.push( s.length, 0 );
			for ( const c of s ) {
				bytes.push( c.charCodeAt( 0 ) );
				if ( wide ) bytes.push( 0 );
			}
		};
	u32( 7 );
	u32( 0 );
	bytes.push( 2 );
	str( "Welcome", true );
	u32( 4 );
	bytes.push( 60, 60 );
	u32( 1933 );
	str( "Guardian", false );
	u32( 2 );
	bytes.push( 3 );
	u32( 9 );
	u32( 0 );
	const frame = { opcode: 0xb701, payload: Uint8Array.from( bytes ) }, listed = academyPacket( page.state, frame );
	assert.equal( listed.request, null );
	assert.equal( listed.page, 1, "the answer's page byte is stored as shown" );
	assert.equal( listed.rows[0].name, "Guardian" );
	assert.equal( listed.rows[0].detail, "Welcome" );
	assert.equal( listed.own, null, "another player's row is not the own entry" );
	// 0x769A30: a listed row under the local name is the own entry, so one
	// registered before this session still opens Modify and Delete.
	assert.deepEqual( academyPacket( page.state, frame, 0, "Guardian" ).own, { id: 7, kind: 2, detail: "Welcome" } );
	const join = academyRequest( listed, { kind: "academy-join", id: 7 }, 59 );
	assert.equal( join.frame.opcode, 0x7592 );
	assert.deepEqual( [ ...join.frame.payload ], [ 7, 0, 0, 0 ] );
	assert.equal( academyPacket( join.state, frame ).request.kind, "join" );
	assert.equal(
		academyPacket( join.state, { opcode: 0xb701, payload: Uint8Array.of( 2, 1 ) } ).request.kind,
		"join"
	);
	for ( const level of [ undefined, 0, 60, 255 ] ) {
		assert.throws( () => academyRequest( listed, { kind: "academy-join", id: 7 }, level ) );
	}
	const ack = academyPacket( join.state, { opcode: 0xb592, payload: Uint8Array.of( 1, 1 ) } );
	assert.equal( ack.request, null );
	assert.equal( ack.member, false, "join receipt cannot fabricate membership" );
	const seed = [
		10,
		1,
		7,
		0,
		0,
		0,
		...Array( 17 ).fill( 0 ),
		0,
		0,
		0,
		0,
		1,
		7,
		0,
		0,
		0,
		7,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		2,
		0,
		...Array( 16 ).fill( 0 ),
		39,
		39,
		...Array( 17 ).fill( 0 ),
		0,
		0
	];
	const admitted = academyPacket( ack, { opcode: 0x3ac5, payload: Uint8Array.from( seed ) } );
	assert.equal( admitted.member, true, "complete native roster seed commits membership" );
	assert.equal( admitted.localMemberId, 7 );
	assert.equal( admitted.members[0].kind, 2 );
	assert.equal( admitted.members[0].level, 39 );
	assert.equal( admitted.members[0].entryLevel, 39 );
	assert.throws( () => academyPacket( listed, { ...frame, payload: frame.payload.subarray( 0, -1 ) } ) );
	assert.throws( () => academyRequest( { ...listed, member: true }, { kind: "academy-join", id: 7 }, 39 ) );
});

test("academy own entry registers, modifies and deletes through its acks", async () => {
	const { academyBootstrap, academyRequest, academyPacket } = await load(
		"src/engine/foundation/gameplay/academy.ts"
	);
	const u32 = n => [ n & 255, n >>> 8 & 255, n >>> 16 & 255, n >>> 24 & 255 ],
		wide = s => {
			const out = [ s.length & 255, s.length >>> 8 & 255 ];
			for ( const c of s ) out.push( c.charCodeAt( 0 ) & 255, c.charCodeAt( 0 ) >>> 8 );
			return out;
		};
	const base = academyBootstrap( { academyMember: false } );
	assert.equal( base.own, null );
	// Ownership gates close before any frame is composed.
	assert.throws( () => academyRequest( base, { kind: "academy-modify", recruit: 1, detail: "Hi" } ) );
	assert.throws( () => academyRequest( base, { kind: "academy-delete" } ) );
	// The kind byte is 1 (student invitation) or 2 (second guardian), never 0.
	assert.throws( () => academyRequest( base, { kind: "academy-register", recruit: 0, detail: "Hi" } ) );
	assert.throws( () => academyRequest( base, { kind: "academy-register", recruit: 3, detail: "Hi" } ) );
	assert.throws( () => academyRequest( base, { kind: "academy-register", recruit: 1, detail: "" } ) );
	assert.throws( () => academyRequest( base, { kind: "academy-register", recruit: 1, detail: "x".repeat( 51 ) } ) );
	const reg = academyRequest( base, { kind: "academy-register", recruit: 2, detail: "Need a guardian" } );
	assert.equal( reg.frame.opcode, 0x755d );
	assert.deepEqual( [ ...reg.frame.payload ], [ ...u32( 0 ), ...u32( 0 ), 2, ...wide( "Need a guardian" ) ] );
	assert.deepEqual( reg.state.request, { kind: "register", id: 0 } );
	const registered = academyPacket( reg.state, {
		opcode: 0xb55d,
		payload: Uint8Array.from( [ 1, ...u32( 9 ), ...u32( 0 ), 2, ...wide( "Need a guardian" ), ...u32( 3 ) ] )
	} );
	assert.deepEqual( registered.own, { id: 9, kind: 2, detail: "Need a guardian" } );
	assert.equal( registered.request, null );
	assert.throws( () => academyRequest( registered, { kind: "academy-register", recruit: 1, detail: "x" } ) );
	const mod = academyRequest( registered, { kind: "academy-modify", recruit: 1, detail: "Edited" } );
	assert.equal( mod.frame.opcode, 0x713e );
	assert.deepEqual( [ ...mod.frame.payload ], [ ...u32( 9 ), ...u32( 0 ), 1, ...wide( "Edited" ) ] );
	const modified = academyPacket( mod.state, {
		opcode: 0xb13e,
		payload: Uint8Array.from( [ 1, ...u32( 9 ), ...u32( 0 ), 1, ...wide( "Edited" ) ] )
	} );
	assert.deepEqual( modified.own, { id: 9, kind: 1, detail: "Edited" } );
	assert.equal( modified.request, null );
	const del = academyRequest( modified, { kind: "academy-delete" } );
	assert.equal( del.frame.opcode, 0x770b );
	assert.deepEqual( [ ...del.frame.payload ], u32( 9 ) );
	const deleted = academyPacket( del.state, { opcode: 0xb70b, payload: Uint8Array.from( [ 1, ...u32( 9 ) ] ) } );
	assert.equal( deleted.own, null );
	assert.equal( deleted.request, null );
	// A foreign delete ack and a failure arm leave the snapshot standing.
	const foreign = academyPacket( modified, { opcode: 0xb70b, payload: Uint8Array.from( [ 1, ...u32( 4 ) ] ) } );
	assert.deepEqual( foreign.own, { id: 9, kind: 1, detail: "Edited" } );
	const refused = academyPacket( reg.state, { opcode: 0xb55d, payload: Uint8Array.of( 2, 2 ) } );
	assert.equal( refused.own, null );
	assert.equal( refused.request, null );
	assert.equal( refused.result, 2 );
});

test("anchored UI retains native sampling and drops retired character products", async () => {
	const { copyUi } = await load( "src/engine/foundation/ui/ui.ts" ),
		{ projectCharacterLabels } = await load( "src/engine/foundation/ui/character-labels.ts" );
	const source = {
			revision: 1,
			width: 800,
			height: 600,
			quads: [ {
				characterAnchor: 7,
				alphaCutoff: 128 / 255,
				uvTurn: 1,
				rect: [ -21.5, -27.5, 16, 16 ],
				clip: [ 0, 0, 800, 600 ],
				uv: [ 0, 0, 1, 1 ],
				texture: "native-icon",
				color: [ 1, 1, 1, 1 ]
			} ]
		},
		owned = copyUi( source );
	assert.equal( owned.quads[0].alphaCutoff, 128 / 255 );
	assert.equal( owned.quads[0].uvTurn, 1 );
	assert.deepEqual( projectCharacterLabels( owned, new Map( [ [ 7, [ 400.75, 300.75, .5 ] ] ] ) ).quads[0].rect, [
		378.5,
		272.5,
		16,
		16
	] );
	assert.equal( projectCharacterLabels( owned, new Map() ).quads.length, 0 );
	assert.equal( owned.quads[0].characterAnchor, 7 );
	assert.throws( () => copyUi( { ...source, quads: [ { ...source.quads[0], characterAnchor: -1 } ] } ) );
});
test("the controls article alone gains the port's closing image", () => {
	const rows = [
		{ enabled: true, id: 3000, depth: 0, parentOrCount: 2, menuKey: "controls" },
		{
			enabled: true,
			id: CLOSING_ARTICLE,
			depth: 1,
			parentOrCount: 3000,
			menuKey: "mouse",
			englishContent: "click"
		},
		{ enabled: true, id: 3002, depth: 1, parentOrCount: 3000, menuKey: "chat", englishContent: "type" }
	];
	const text = { controls: "Controls", mouse: "Mouse", chat: "Chat" };
	const articles = generalGuideArticles( { rows }, text );
	const closing = articles.find( a => a.id === CLOSING_ARTICLE ).tokens;
	assert.deepEqual( closing.slice( 0, -3 ), guideTokens( "click" ) );
	assert.deepEqual( closing.slice( -3, -1 ), [ { kind: "break" }, { kind: "break" } ] );
	assert.deepEqual( closing.at( -1 ), {
		kind: "image",
		path: "/assets/images/Media_extracted/interface/guide/gd_control.png"
	} );
	assert.deepEqual( articles.find( a => a.id === 3002 ).tokens, guideTokens( "type" ) );
});
