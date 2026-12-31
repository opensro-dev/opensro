/*
===========================================================================

contributor-titles.test.mjs - the Contributor title: roster, nameplate, chat

Port-only, not native (#3358): under SRO_CONTRIBUTOR_TITLES the server
pushes the shown roster (0x3FC1); a rostered player's name prints
through the Contributor title format on the name line (#3502 slice E)
and chat tags the sender gold-orange. No
roster (the flag off) draws exactly the native stack and plain lines.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";

const { createContributorTitles, OP_CONTRIBUTOR_TITLES, OP_CONTRIBUTOR_PROMPT } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/contributor-titles/contributor-titles.ts"
);
const {
	overheadLayout,
	titledNameRow,
	boardDisplayName,
	titledDisplayName,
	nameLineTitleFormat,
	nameLineSpans,
	duelNameSpans,
	CONTRIBUTOR_TITLE_FORMAT,
	TITLE_NAME_GAP,
	withoutBoardPass
} = await import(
	"../../src/engine/foundation/ui/overhead-layout.ts"
);
const { chatLayout } = await import( "../../src/engine/foundation/ui/chat-layout.ts" );
const { decodeAuthoredLayout } = await import( "../../src/engine/foundation/ui/authored-layout.ts" );
const { CONTRIBUTOR_TAG, CONTRIBUTOR_TAG_COLOR, TITLE_CHAT_COLOR } = await import(
	"../../src/engine/foundation/ui/chat-layout.ts"
);
const { chatLineColor } = await import( "../../src/engine/foundation/ui/chat-presentation.ts" );
const { defaultGameOptions } = await import( "../../src/engine/foundation/gameplay/game-options.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );

const options = defaultGameOptions();

/*
================
rosterBody
================
*/
function rosterBody( names ) {
	let length = 2;
	const encoded = names.map( name => {
		length += 2 + name.length;
		return name;
	} );
	const payload = new Uint8Array( length ), view = new DataView( payload.buffer );
	view.setUint16( 0, encoded.length, true );
	let offset = 2;
	for ( const name of encoded ) {
		view.setUint16( offset, name.length, true );
		offset += 2;
		for ( let i = 0; i < name.length; i++ ) payload[offset++] = name.charCodeAt( i );
	}
	return payload;
}

test("the roster frame decodes its names and replaces wholesale", () => {
	const titles = createContributorTitles();
	assert.deepEqual( titles.names(), [] );
	assert.equal( titles.receive( { opcode: 0x3015, payload: rosterBody( [ "Hero" ] ) } ), false );
	assert.equal(
		titles.receive( { opcode: OP_CONTRIBUTOR_TITLES, payload: rosterBody( [ "Hero", "Sage" ] ) } ),
		true
	);
	assert.deepEqual( titles.names(), [ "Hero", "Sage" ] );
	// The next roster replaces the last, never extends it.
	assert.equal( titles.receive( { opcode: OP_CONTRIBUTOR_TITLES, payload: rosterBody( [ "Sage" ] ) } ), true );
	assert.deepEqual( titles.names(), [ "Sage" ] );
	// An empty roster clears every title (the flag turned off, the
	// last contributor logged out or hid theirs).
	assert.equal( titles.receive( { opcode: OP_CONTRIBUTOR_TITLES, payload: rosterBody( [] ) } ), true );
	assert.deepEqual( titles.names(), [] );
	titles.receive( { opcode: OP_CONTRIBUTOR_TITLES, payload: rosterBody( [ "Hero" ] ) } );
	titles.clear();
	assert.deepEqual( titles.names(), [], "world exit clears the roster" );
});

test("a malformed roster is a protocol error and keeps the last one", () => {
	const titles = createContributorTitles();
	titles.receive( { opcode: OP_CONTRIBUTOR_TITLES, payload: rosterBody( [ "Hero" ] ) } );
	const bad = [
		new Uint8Array( 0 ),
		new Uint8Array( 1 ),
		// Count two, one name present.
		rosterBody( [ "Hero" ] ).map( ( b, i ) => i === 0 ? 2 : b ),
		// A name length running past the payload.
		new Uint8Array( [ 1, 0, 9, 0, 65 ] ),
		// Trailing bytes after the last name.
		new Uint8Array( [ ...rosterBody( [ "Hero" ] ), 0 ] )
	];
	for ( const payload of bad ) {
		assert.throws( () => titles.receive( { opcode: OP_CONTRIBUTOR_TITLES, payload } ), /Invalid contributor/ );
	}
	assert.deepEqual( titles.names(), [ "Hero" ] );
});

const local = { gid: 1, refObjId: 1907, kind: "local-player", name: "Me", heading: 0, regionId: 257, x: 0, y: 0, z: 0 };
const hero = { ...local, gid: 5, kind: "player", name: "Hero", guildName: "Guild" };

/*
================
layoutFor

The layout reads the whole GameplayState type; the fixtures below carry
only the fields the overhead rows consult.
================
*/
function layoutFor( entity, game ) {
	return overheadLayout( entity, local, /** @type {any} */ (game), options );
}

test("a rostered player's name line takes the Contributor title format, adding no row", () => {
	const game = { localGid: 1, social: emptySocial( "Me" ), vitals: [], contributorTitles: [ "Hero" ] };
	// The title prints through the name, like a worn title: no board
	// segment, no extra row - the rows above the name stand exactly
	// where an untitled player's do.
	// In the square brackets of its chat tag; worn titles print bare
	// (owner, 2026-12-17).
	assert.equal( CONTRIBUTOR_TITLE_FORMAT, "[Contributor] %s" );
	const format = nameLineTitleFormat( hero, game.contributorTitles, game.localGid, options );
	assert.equal( format, CONTRIBUTOR_TITLE_FORMAT );
	assert.equal( titledDisplayName( "Hero", format ), "[Contributor] Hero" );
	const layout = layoutFor( hero, game );
	const plain = layoutFor( hero, { ...game, contributorTitles: [] } );
	assert.equal( layout.guildY, plain.guildY );
	assert.equal( layout.statusY, plain.statusY );
	assert.equal( layout.speechY, plain.speechY );
	// The local player's own title shows too.
	assert.equal(
		nameLineTitleFormat( local, [ "Me" ], game.localGid, options ),
		CONTRIBUTOR_TITLE_FORMAT
	);
});

test("the worn title wins the name line; the title options gate the Contributor title too", () => {
	const titled = { ...hero, characterTitleFormat: "<Snake Slayer> %s" };
	assert.equal(
		nameLineTitleFormat( titled, [ "Hero" ], 1, options ),
		"<Snake Slayer> %s",
		"a worn title fills the line first"
	);
	// Hiding other players' titles hides the Contributor title with
	// them, and a hidden worn title does not yield its line to it.
	const noOthers = { ...options, otherTitles: false };
	assert.equal( nameLineTitleFormat( hero, [ "Hero" ], 1, noOthers ), undefined );
	assert.equal( nameLineTitleFormat( titled, [ "Hero" ], 1, noOthers ), undefined );
	// The player's own title answers to the own-title option.
	const noOwn = { ...options, ownTitle: false };
	assert.equal( nameLineTitleFormat( local, [ "Me" ], 1, noOwn ), undefined );
	assert.equal(
		nameLineTitleFormat( local, [ "Me" ], 1, options ),
		CONTRIBUTOR_TITLE_FORMAT
	);
});

test("the title sits left of the name, the pair centred as one board", () => {
	const row = titledNameRow( 60, 40 );
	// The title starts the board, the name follows after the gap, and
	// the whole board is centred on the character.
	assert.equal( row.total, 60 + TITLE_NAME_GAP + 40 );
	assert.equal( row.left, -(row.total >> 1) );
	assert.equal( row.nameLeft, row.left + 60 + TITLE_NAME_GAP );
	assert.ok( row.nameLeft > row.left );
	// No title: the name alone, centred exactly as before.
	assert.deepEqual( titledNameRow( 0, 40 ), { left: -20, nameLeft: -20, total: 40 } );
});

test("no roster, no title: the native stack is untouched", () => {
	const bare = { localGid: 1, social: emptySocial( "Me" ), vitals: [] };
	for ( const game of [ bare, { ...bare, contributorTitles: [] }, { ...bare, contributorTitles: [ "Sage" ] } ] ) {
		assert.equal( nameLineTitleFormat( hero, game.contributorTitles, 1, options ), undefined );
		assert.equal( layoutFor( hero, game ).guildY, -20 );
	}
	// Only a player carries the title, whatever the roster names.
	const monster = { ...hero, kind: "monster" };
	assert.equal( nameLineTitleFormat( monster, [ "Hero" ], 1, options ), undefined );
	// The /id-off pass still strips the board's rows wholesale.
	const stripped = withoutBoardPass( layoutFor( hero, { ...bare, contributorTitles: [ "Hero" ] } ) );
	assert.equal( stripped.guildText, "" );
});

const chatFixtureLayout = decodeAuthoredLayout(
	readPublishedAssetJsonSync( "/assets/cif/layouts/ifchatviewer.json" )
);

/*
================
chatDraws

Run the chat layout over lines with a recording text service; the
drawn runs come back in order.
================
*/
/**
 * @param {any[]} lines
 * @param {string[] | undefined} contributorTitles
 * @param {import("../../src/engine/foundation/gameplay/staff-roster.ts").StaffRosterEntry[]} [staffRoster]
 */
function chatDraws(
	lines,
	contributorTitles,
	staffRoster,
	/** @type {Map<string, string> | undefined} */ titleFormats = undefined
) {
	const draws = [];
	chatLayout( {
		layout: chatFixtureLayout,
		width: 1024,
		height: 768,
		rows: 2,
		tab: 0,
		input: "",
		lines,
		contributorTitles,
		staffRoster,
		titleFormats,
		welcome: "",
		copy: key => key,
		size: () => [ 16, 16 ],
		text: ( value, rect, clip, color, style ) => {
			draws.push( { value, rect, color, style } );
			return [];
		},
		hover: null,
		pressed: null,
		measure: value => value.length * 7
	} );
	return draws;
}

test("a rostered sender is tagged in gold-orange on global and normal chat alike", () => {
	const lines = [
		{ channel: 6, name: "Hero", text: "hello all", outgoing: false },
		{ channel: 1, name: "Hero", text: "hello near", outgoing: false },
		{ channel: 1, name: "Sage", text: "untagged", outgoing: false },
		{ channel: 7, name: "Hero", text: "a notice", outgoing: false }
	];
	const draws = chatDraws( lines, [ "Hero" ] );
	const tags = draws.filter( d => d.value === CONTRIBUTOR_TAG );
	assert.equal( tags.length, 2, "one tag per rostered sender line, never on a notice" );
	assert.equal( CONTRIBUTOR_TAG_COLOR, 0xffb000 );
	for ( const tag of tags ) {
		assert.deepEqual( tag.color, [ 1, 0xb0 / 255, 0, 1 ] );
		assert.deepEqual( tag.style, { fontStyle: 2 } );
	}
	// The rest of each tagged line keeps its channel colour: yellow on
	// global (6), white nearby (1) - the tag is what stands out.
	const rests = draws.filter( d => d.value.startsWith( "Hero:" ) );
	assert.equal( rests.length, 2 );
	assert.deepEqual( rests[0].color, chatLineColor( 6 ) );
	assert.deepEqual( rests[1].color, chatLineColor( 1 ) );
	assert.equal( rests[0].rect[0], tags[0].rect[0] + CONTRIBUTOR_TAG.length * 7 );
	// The untagged sender draws as one plain run.
	const plain = draws.filter( d => d.value.startsWith( "Sage:" ) );
	assert.equal( plain.length, 1 );
	assert.deepEqual( plain[0].color, chatLineColor( 1 ) );
	// Without a roster nothing is tagged, on any channel.
	const bare = chatDraws( lines, undefined );
	assert.equal( bare.filter( d => d.value === CONTRIBUTOR_TAG ).length, 0 );
	assert.equal( bare.filter( d => d.value.startsWith( "Hero:" ) ).length, 2 );
});

test("the login prompt raises one dialog per frame, answering with the contributor commands", () => {
	const titles = createContributorTitles();
	assert.equal( titles.receive( { opcode: OP_CONTRIBUTOR_PROMPT, payload: Uint8Array.of( 1 ) } ), true );
	const elsewhere = titles.takePrompt();
	assert.deepEqual( elsewhere?.dialog?.answers, {
		confirmLabel: "UIIT_PORT_CONTRIBUTOR_MOVE",
		confirmChat: "/contributor here",
		cancelLabel: "UIIT_PORT_CONTRIBUTOR_KEEP",
		cancelChat: "/contributor keep"
	} );
	// Taken once: the next look finds nothing until the server asks again.
	assert.equal( titles.takePrompt(), undefined );
	titles.receive( { opcode: OP_CONTRIBUTOR_PROMPT, payload: Uint8Array.of( 2 ) } );
	const holder = titles.takePrompt();
	assert.deepEqual( holder?.dialog?.answers, { confirmLabel: "UIIT_CTL_CONFIRM", confirmChat: "/contributor keep" } );
	for ( const payload of [ Uint8Array.of(), Uint8Array.of( 3 ), Uint8Array.of( 1, 1 ) ] ) {
		assert.throws( () => titles.receive( { opcode: OP_CONTRIBUTOR_PROMPT, payload } ) );
	}
	// A roster frame never raises the prompt.
	titles.receive( { opcode: OP_CONTRIBUTOR_TITLES, payload: Uint8Array.of( 0, 0 ) } );
	assert.equal( titles.takePrompt(), undefined );
});

test("a staff sender's role tag is its own span, spaced and coloured like the Contributor tag (#4415)", () => {
	// The seeded gm role: tag [GM], name 0xFFFFD87A, chat 0xFFFFAEC3.
	const gm = { name: "Boss", tag: "[GM]", nameColor: 0xffffd87a, chatColor: 0xffffaec3 };
	const lines = [
		{ channel: 3, name: "Boss", text: "hello", outgoing: false },
		{ channel: 1, name: "Hero", text: "both", outgoing: false }
	];
	const draws = chatDraws( lines, [ "Hero" ], [ gm, { ...gm, name: "Hero" } ] );
	const gmTags = draws.filter( d => d.value === "[GM] " );
	assert.equal( gmTags.length, 2, "every staff sender line leads with its role tag and a space" );
	for ( const tag of gmTags ) {
		assert.deepEqual( tag.color, [ 1, 0xb0 / 255, 0, 1 ], "the Contributor tag's colour" );
		assert.deepEqual( tag.style, { fontStyle: 2 } );
	}
	// The rest of the GM's line keeps the role's chat colour, after the tag.
	const rest = draws.find( d => d.value.startsWith( "Boss:" ) );
	assert.ok( rest );
	assert.deepEqual( rest.color, [ 1, 0xae / 255, 0xc3 / 255, 1 ] );
	assert.equal( rest.rect[0], gmTags[0].rect[0] + "[GM] ".length * 7 );
	// A Contributor who is also staff: both tags, Contributor first.
	const contributor = draws.find( d => d.value === CONTRIBUTOR_TAG );
	assert.ok( contributor );
	assert.equal( gmTags[1].rect[0], contributor.rect[0] + CONTRIBUTOR_TAG.length * 7 );
	assert.ok( draws.some( d => d.value.startsWith( "Hero:" ) && d.rect[0] === gmTags[1].rect[0] + 5 * 7 ) );
	// A tag the console saved with its own space is not spaced twice.
	const spaced = chatDraws( [ lines[0] ], undefined, [ { ...gm, tag: "[GM] " } ] );
	assert.equal( spaced.filter( d => d.value === "[GM] " ).length, 1 );
	// No staff roster: the GM's line is one plain run, nothing tagged.
	assert.equal( chatDraws( lines, undefined ).filter( d => d.value.startsWith( "[GM]" ) ).length, 0 );
});

test("a staff name that already starts with its tag shows the tag once (owner, 2026-11-28)", () => {
	// Local worlds name a GM "[GM]Test2" and roster it too; production
	// rosters plain names, which keep their whole name after the tag.
	const gm = { name: "[GM]Test2", tag: "[GM]", nameColor: 0xffffd87a, chatColor: 0xffffaec3 };
	const draws = chatDraws( [ { channel: 3, name: "[GM]Test2", text: "hey", outgoing: false } ], undefined, [ gm ] );
	assert.equal( draws.filter( d => d.value === "[GM] " ).length, 1 );
	assert.ok( draws.some( d => d.value.startsWith( "Test2:hey" ) ), JSON.stringify( draws.map( d => d.value ) ) );
	assert.ok( !draws.some( d => d.value.includes( "[GM]Test2" ) ), "the name's own [GM] was drawn after the tag" );
});

test("every title keeps its yellow run on the name line; an untitled line is one run", () => {
	// #5791 drew the whole "<Contributor> Name" line in the name's colour;
	// the title is yellow (owner, 2026-11-14 and 2026-12-06), and so is
	// every worn title ("Big Spender" was drawn in the name's colour,
	// owner 2026-12-17).
	const line = titledDisplayName( "Hero", CONTRIBUTOR_TITLE_FORMAT );
	assert.deepEqual( nameLineSpans( line, CONTRIBUTOR_TITLE_FORMAT ), [
		{ text: "[Contributor] ", title: true },
		{ text: "Hero", title: false }
	] );
	assert.deepEqual( nameLineSpans( "Big Spender Hero", "Big Spender %s" ), [
		{ text: "Big Spender ", title: true },
		{ text: "Hero", title: false }
	] );
	// A title after the name is its own run too.
	assert.deepEqual( nameLineSpans( "Hero the Brave", "%s the Brave" ), [
		{ text: "Hero", title: false },
		{ text: " the Brave", title: true }
	] );
	assert.deepEqual( nameLineSpans( "Hero", undefined ), [ { text: "Hero", title: false } ] );
	// A line the format no longer frames is one run.
	assert.deepEqual( nameLineSpans( "[GM]Hero", "Big Spender %s" ), [ { text: "[GM]Hero", title: false } ] );
	assert.deepEqual( nameLineSpans( "Big Spender ", "Big Spender %s" ), [
		{ text: "Big Spender ", title: false }
	] );
	// A duelist's worn title stays yellow beside the side mark.
	assert.deepEqual( duelNameSpans( "Big Spender Hero", "Big Spender %s" )[0], {
		text: "Big Spender ",
		title: true,
		emblem: false
	} );
});

test("a titled sender's chat label is bare, yellow and parted from the name", () => {
	const titleFormats = new Map( [ [ "Hero", "Big Spender %s" ] ] );
	const draws = chatDraws(
		[ { channel: 1, name: "Hero", text: "hey", outgoing: false } ],
		undefined,
		[],
		titleFormats
	);
	const label = draws.find( d => d.value === "Big Spender " );
	assert.ok( label, JSON.stringify( draws.map( d => d.value ) ) );
	// TITLE_CHAT_COLOR, the native yellow.
	assert.equal( TITLE_CHAT_COLOR, 0xffff00 );
	assert.deepEqual( label.color, [ 1, 1, 0, 1 ] );
	assert.ok( draws.some( d => d.value.startsWith( "Hero:hey" ) ), JSON.stringify( draws.map( d => d.value ) ) );
});
test("every staff title frames the spaced role and name for both local and remote boards", () => {
	const gm = { name: "TestHero", tag: "[GM]", nameColor: 0xffffd87a, chatColor: 0xffffaec3 };
	for ( const kind of /** @type {const} */ ([ "local-player", "player" ]) ) {
		const entity = { kind, name: gm.name };
		for ( const label of [ "Bug Hunter #1", "Big Spender", "[Contributor]", "Trader #2" ] ) {
			const format = label + " %s";
			const line = boardDisplayName( entity, entity.name, format, [ gm ] );
			assert.equal( line, label + " [GM] TestHero" );
			assert.deepEqual( nameLineSpans( line, format ), [
				{ text: label + " ", title: true },
				{ text: "[GM] TestHero", title: false }
			] );
		}
		const wrap = "King %s the Brave";
		const named = boardDisplayName( entity, "[GM]TestHero", wrap, [ { ...gm, tag: "[GM] " } ] );
		assert.deepEqual( duelNameSpans( named, wrap ), [
			{ text: "King ", title: true, emblem: false },
			{ text: "[GM] TestHero", title: false, emblem: true },
			{ text: " the Brave", title: true, emblem: false }
		] );
		assert.equal( boardDisplayName( entity, entity.name, undefined, [ gm ] ), "[GM] TestHero" );
		assert.equal( boardDisplayName( { ...entity, boardName: "Hidden" }, "*Hidden", undefined, [ gm ] ), "*Hidden" );
	}
});

test("chat places a worn title ahead of the staff role and falls back to Contributor only without a title", () => {
	const gm = { name: "Boss", tag: "[GM]", nameColor: 0xffffd87a, chatColor: 0xffffaec3 };
	const draws = chatDraws(
		[ { channel: 1, name: gm.name, text: "hey", outgoing: false } ],
		[ gm.name ],
		[ gm ],
		new Map( [ [ gm.name, "Bug Hunter #1 %s" ] ] )
	);
	const parts = draws.filter( d => [ "Bug Hunter #1 ", "[GM] ", "[Contributor] ", "Boss:hey" ].includes( d.value ) );
	assert.deepEqual( parts.map( d => d.value ), [ "Bug Hunter #1 ", "[GM] ", "Boss:hey" ] );
	assert.deepEqual( parts[0].color, [ 1, 1, 0, 1 ] );
});
