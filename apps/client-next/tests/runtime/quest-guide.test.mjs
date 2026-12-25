/*
===========================================================================

quest-guide.test.mjs - tests for quest-guide.ts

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
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { questGuideRecords } from "../../../../scripts/build/shared/questGuideRecords.mjs";
import { completeGuideTitles, GUIDE_TITLE_COMPLETIONS } from "../../../../scripts/build/shared/textResources.mjs";
import { readGameLocalizedTextDataRows, readGameTextDataRows } from "../../../../scripts/build/shared/textDataIo.mjs";
import { TEXTDATA_FOLDER } from "../../../../scripts/build/shared/resourceIo.mjs";
import { extractedRoot } from "../../../../scripts/build/world/paths.mjs";
import path from "node:path";
import { readPublishedAssetJson } from "../../../../scripts/lib/publishedAsset.mjs";
import { configuredLevelCap } from "../../../../scripts/build/shared/levelCap.mjs";

const { decodeQuestGuide, questGuideRows } = await import(
	sourceFileUrl( "src/engine/foundation/ui/quest-guide.ts" ).href
);
const q = ( id, level = 1, symbol = "QNO_" + id, prerequisites = [], contentKey = "body" + id ) => ({
	id,
	level,
	symbol,
	prerequisites,
	contentKey
});
function catalog( records ) {
	return {
		records,
		articles: [
			{ id: 100000, parent: records.length, depth: 0, title: "Region", tokens: [], contentKey: "region" },
			...records.map( ( r, i ) => ({
				id: 100001 + i,
				parent: 100000,
				depth: 1,
				title: "Quest " + r.id,
				tokens: [ { kind: "text", value: "Authored " + r.id, color: null, strong: false } ],
				contentKey: r.contentKey
			}) )
		]
	};
}
/*
================
importedQuests

The quest symbols later-world imports added to questdata, read from each
enabled import's marker in the extraction (the Roc's MEETROC and ARCHEMY
chain, roc_import.py step 3c). The native capture predates them, so the
guide equals the capture plus exactly these.
================
*/
function importedQuests() {
	const symbols = new Set();
	for ( const marker of enabledMarkers() ) {
		if ( Array.isArray( marker.quests ) ) {
			for ( const symbol of marker.quests ) symbols.add( symbol );
		}
	}
	return symbols;
}

/*
================
importedGuideRows

The gameguidedata ids the enabled imports added (the Arabia quest tables:
30 region heads and 82 quest articles). The native capture predates them,
so the catalog equals the native articles plus exactly these.
================
*/
function importedGuideRows() {
	const ids = new Set();
	for ( const marker of enabledMarkers() ) {
		for ( const id of marker.rows?.["gameguidedata.txt"] ?? [] ) ids.add( Number( id ) );
	}
	return ids;
}

/*
================
switchedOffGuideRows

The gameguidedata ids whose service cell is off. An import keeps its
source's cell, and the guide shows no such row: v1.696 itself hides the
trader's first Egypt temple quest (190001) and lists the hunter's and thief's.
================
*/
function switchedOffGuideRows() {
	const rows = readGameTextDataRows( `${TEXTDATA_FOLDER}/gameguidedata.txt` );
	return new Set( rows.filter( fields => fields[0] !== "1" ).map( fields => Number( fields[1] ) ) );
}

/*
================
importedGuideTextKeys

The text keys the imported guide rows name (gameguidedata columns 5 and 6,
the same columns the builder publishes), less any a native row also names:
named, every one; required, the ones the client must find (each title, and
the body of a depth-1 article; a region head shows no body, and 340000
"Lamp of Wish 1" names one no later client wrote).
================
*/
function importedGuideTextKeys() {
	const ids = importedGuideRows(), named = new Set(), required = new Set(), native = new Set();
	for ( const fields of readGameTextDataRows( `${TEXTDATA_FOLDER}/gameguidedata.txt` ) ) {
		if ( fields[0] !== "1" || Number( fields[1] ) < 100000 ) continue;
		if ( !ids.has( Number( fields[1] ) ) ) {
			native.add( fields[5] ).add( fields[6] );
			continue;
		}
		named.add( fields[5] ).add( fields[6] );
		required.add( fields[6] );
		if ( fields[3] === "1" ) required.add( fields[5] );
	}
	const own = keys => new Set( [ ...keys ].filter( key => !native.has( key ) ) );
	return { named: own( named ), required: own( required ) };
}

/*
================
enabledMarkers

Every enabled import marker in the extraction; a root no build
on this machine has made yet carries none (contentImportsIn's
rule), not an ENOENT.
================
*/
function enabledMarkers() {
	if ( !existsSync( extractedRoot ) ) return [];
	return readdirSync( extractedRoot )
		.filter( name => /^\.opensro-.+\.json$/.test( name ) )
		.map( name => JSON.parse( readFileSync( path.join( extractedRoot, name ), "utf8" ) ) )
		.filter( marker => marker.enabled === true );
}

/*
================
questLevels

Each quest symbol's level, from the guide projection with no cap: the row
parse is the producer's own (questGuideRecords), so only its cut at
guideLevelCap is under test.
================
*/
function questLevels() {
	const read = name => readGameTextDataRows( `${TEXTDATA_FOLDER}/${name}` );
	const records = questGuideRecords( read( "questdata.txt" ), read( "questcontentsdata.txt" ), Infinity );
	return new Map( records.map( record => [ record.symbol, record.level ] ) );
}
const children = rows => rows.filter( r => r.depth === 1 );

test("raw guide projection matches native capture; published captions apply explicit localization corrections", async () => {
	const native = JSON.parse( await readFile( "tests/fixtures/quest-guide-retail.json", "utf8" ) );
	const data = await readPublishedAssetJson( "/assets/data/questData.json" );
	assert.equal( native.binarySha256, "375e868234437e815af8ce9289ddea7ec9144430f4ea24e32988a6d6c9dd108a" );
	const imported = importedQuests();
	assert.deepEqual( data.guideRecords.filter( record => !imported.has( record.symbol ) ), native.records );
	// ...plus exactly the imported quests the guide's level cap admits: an
	// import whose reachable quests never reached the guide must fail here,
	// not pass as a native guide, and one above the cap (the Arabia quests,
	// 121-130, on a cap-90 shard) must stay out.
	assert.ok( Number.isSafeInteger( data.guideLevelCap ), "questData names the level cap its guide was cut at" );
	const guided = new Set( data.guideRecords.map( record => record.symbol ) );
	const levels = questLevels();
	const admitted = symbol => levels.get( symbol ) <= data.guideLevelCap;
	assert.deepEqual( [ ...imported ].filter( symbol => admitted( symbol ) && !guided.has( symbol ) ), [] );
	assert.deepEqual( [ ...imported ].filter( symbol => !admitted( symbol ) && guided.has( symbol ) ), [] );
	// This oracle comes from ReadProcessMemory of the hash-bound original client.
	// Never overwrite it with hashes of our generated/localized product output.
	const raw = {};
	const rawSource = {};
	for ( const name of [ "textquest.txt", "texthelp.txt" ] ) {
		for ( const fields of readGameLocalizedTextDataRows( `${TEXTDATA_FOLDER}/${name}` ) ) {
			const key = fields[1];
			if ( fields[0] !== "1" || !(key in native.guideTextHashes) || key in raw ) {
				continue;
			}
			raw[key] = (fields[8] ?? "").replaceAll( "\\n", "\n" );
			rawSource[key] = name;
		}
	}
	assert.deepEqual(
		Object.fromEntries(
			Object.entries( raw ).map( (
				[key, value]
			) => [ key, createHash( "sha256" ).update( value ).digest( "hex" ) ] )
		),
		native.guideTextHashes
	);
	// Published captions: the retail text, then the English completion layer
	// where retail left the cell as a placeholder, then the guide titles.
	const localized = Object.fromEntries(
		Object.entries( raw ).map( ( [key, value] ) => {
			const completion = isPlaceholderText( value ) ?
				loadEnglishCompletions( rawSource[key] )[key]?.english :
				undefined;
			return [ key, completion === undefined ? value : completion.replaceAll( "\\n", "\n" ) ];
		} )
	);
	// The texts the imported guide rows name (their titles and bodies) come
	// on top of the native ones, and each must be published.
	const importedKeys = importedGuideTextKeys();
	assert.deepEqual(
		Object.fromEntries(
			Object.entries( data.guideTextEntries ).filter( ( [key] ) => !importedKeys.named.has( key ) )
		),
		completeGuideTitles( localized )
	);
	assert.deepEqual( [ ...importedKeys.required ].filter( key => !(key in data.guideTextEntries) ), [] );
});

test("guide title completions fill only untranslated cells and never shadow shipped English", () => {
	assert.equal( Object.keys( GUIDE_TITLE_COMPLETIONS ).length, 25 );
	const entries = {
		SRO_GGW_MENU_QCH_MSG: "0",
		SRO_GGW_MENU_QCONS_MSG: "",
		SRO_GGW_MENU_GDG_MSG: "그래드 시스템",
		REAL_KEY: "Real English",
		OTHER: "0"
	};
	completeGuideTitles( entries );
	assert.equal( entries.SRO_GGW_MENU_QCH_MSG, "Jangan" );
	assert.equal( entries.SRO_GGW_MENU_QCONS_MSG, "Constantinople" );
	assert.equal( entries.SRO_GGW_MENU_GDG_MSG, "Guild system" );
	assert.equal( entries.REAL_KEY, "Real English" );
	assert.equal( entries.OTHER, "0" );
});
test("quest dictionary groups carry corrected English region titles, never 0 or blank", async () => {
	const load = async p => await readPublishedAssetJson( "/assets/" + p );
	const [guide, quests] = await Promise.all( [
		load( "data/event-guide-catalog.json" ),
		load( "data/questData.json" )
	] );
	// The published tree is baked for the shard's cap (#5594).
	const c = decodeQuestGuide( guide, quests, configuredLevelCap() );
	const imported = importedGuideRows();
	const heads = c.articles.filter( a => a.depth === 0 );
	const groups = heads.map( a => a.title );
	// The native groups exactly; an import's region heads (the Arabia
	// quests') come on top and must read as titles too.
	assert.deepEqual( heads.filter( a => !imported.has( a.id ) ).map( a => a.title ).sort(), [
		"Asia Minor",
		"Central Asia",
		"Constantinople",
		"Donwhang",
		"Donwhang Stone Cave",
		"East Europe",
		"Hotan",
		"Jangan",
		"Special",
		"Taklamakan"
	] );
	for ( const title of groups ) assert.match( title, /[A-Za-z]/ );
});
test("publication reverses successor edges, keeps service/level gates and first record identity", () => {
	const row = (
		id,
		symbol,
		level = 1,
		service = "1"
	) => [
		service,
		String( id ),
		symbol,
		String( level ),
		"debug",
		"name",
		"reward",
		"xxx",
		"body" + id,
		"npc",
		"condition"
	];
	const records = questGuideRecords( [
		row( 2, "B" ),
		row( 1, "A" ),
		row( 3, "C" ),
		row( 1, "duplicate" ),
		row( 4, "off", 1, "0" ),
		row( 5, "future", 91 )
	], [ [ "A", "", 0, "B,C" ], [ "B", "", 0, "C" ], [ "C", "", 0, "xxx" ] ] );
	assert.deepEqual( records.map( r => [ r.id, r.symbol, r.prerequisites ] ), [ [ 1, "A", [] ], [ 2, "B", [ 1 ] ], [
		3,
		"C",
		[ 1, 2 ]
	] ] );
});
test("guide records follow the configured level cap", () => {
	const guide = { rows: [] },
		quests = { guideRecords: [ q( 1, 105 ), q( 2, 110 ) ], guideTextEntries: {} };
	assert.throws( () => decodeQuestGuide( guide, quests ), /Invalid quest guide record/ );
	const expanded = decodeQuestGuide( guide, quests, 110 );
	assert.deepEqual( expanded.records.map( r => r.level ), [ 105, 110 ] );
	assert.throws(
		() => decodeQuestGuide( guide, { guideRecords: [ q( 3, 111 ) ], guideTextEntries: {} }, 110 ),
		/Invalid quest guide record/
	);
	assert.deepEqual(
		decodeQuestGuide( guide, { guideRecords: [ q( 1, 90 ) ], guideTextEntries: {} } ).records.map( r => r.level ),
		[ 90 ]
	);
});
test("publication admits records up to the configured cap only", () => {
	const source = [
		[ "1", "1", "A", "105", "debug", "name", "reward", "xxx", "body1", "npc", "condition" ],
		[ "1", "2", "B", "111", "debug", "name", "reward", "xxx", "body2", "npc", "condition" ]
	];
	assert.deepEqual( questGuideRecords( source, [] ), [] );
	assert.deepEqual( questGuideRecords( source, [], 110 ).map( r => r.id ), [ 1 ] );
});
test("unaccepted quests are included through level + 10; QSP and five special trades require actual level", () => {
	const trades = [
		"QNO_TRADE_CH_SPECIAL2_1",
		"QNO_TRADE_WC_SPECIAL2_1",
		"QNO_TRADE_TK_SPECIAL_1",
		"QNO_TRADE_RM_SPECIAL_1",
		"QNO_TRADE_AM_SPECIAL_1"
	];
	const c = catalog( [
		q( 1, 11 ),
		q( 2, 12 ),
		q( 3, 2, "QSP_EXAMPLE" ),
		...trades.map( ( s, i ) => q( 4 + i, 2, s ) )
	] );
	assert.deepEqual( children( questGuideRows( c, 1, [], [] ) ).map( r => r.title ), [ "Quest 1" ] );
	assert.equal( children( questGuideRows( c, 2, [], [] ) ).length, 8 );
});
test("active quests append beyond the level collection but still obey prerequisites", () => {
	const c = catalog( [ q( 1, 40 ), q( 2, 40, "QNO_2", [ 3 ] ), q( 3 ) ] );
	assert.deepEqual( children( questGuideRows( c, 1, [ 1, 2 ], [] ) ).map( r => r.title ), [ "Quest 1", "Quest 3" ] );
	assert.equal( children( questGuideRows( c, 1, [ 1, 2 ], [ 3 ] ) ).length, 3 );
});
test("all prerequisites are required except the third inventory expansion any-branch", () => {
	const c = catalog( [
		q( 1 ),
		q( 2 ),
		q( 3, 60, "QNO_NORMAL", [ 1, 2 ] ),
		q( 4, 60, "QSP_KT_EXINVENTORY_3", [ 1, 2 ] )
	] );
	assert.equal( children( questGuideRows( c, 60, [], [] ) ).length, 2 );
	assert.deepEqual( children( questGuideRows( c, 60, [], [ 1 ] ) ).map( r => r.title ), [
		"Quest 1",
		"Quest 2",
		"Quest 4"
	] );
	assert.equal( children( questGuideRows( c, 60, [], [ 1, 2 ] ) ).length, 4 );
});
test("completed color overrides recommended/current/low colors including level-zero tutorial", () => {
	const c = catalog( [ q( 1, 0 ), q( 2, 1 ), q( 3, 2 ) ] ), rows = children( questGuideRows( c, 1, [], [ 2 ] ) );
	assert.deepEqual( rows.map( r => r.color ), [ [ 1, 217 / 255, 83 / 255, 1 ], [ .6, .6, .6, 1 ], [
		253 / 255,
		59 / 255,
		59 / 255,
		1
	] ] );
	assert.deepEqual( children( questGuideRows( c, 4, [], [] ) )[0].color, [ 1, 1, 1, 1 ] );
});
test("matching uses content symbols, keeps first collected record, and retains empty categories", () => {
	const c = catalog( [ q( 1, 50, "QNO_1", [], "shared" ), q( 2, 1, "QNO_2", [], "shared" ) ] );
	const rows = children( questGuideRows( c, 1, [ 1 ], [ 1 ] ) );
	assert.equal( rows.length, 2 );
	assert.deepEqual( rows[0].color, [ 1, 217 / 255, 83 / 255, 1 ] );
	assert.deepEqual( questGuideRows( c, 246, [], [] ).map( r => r.depth ), [ 0 ], "native uint8 level + 10 wraps" );
});
test("retail catalog admits every authored quest article with full body and correct dependency direction", async () => {
	const load = async p => await readPublishedAssetJson( "/assets/" + p );
	const [guide, quests, help] = await Promise.all( [
		load( "data/event-guide-catalog.json" ),
		load( "data/questData.json" ),
		load( "text/texthelp.en.json" )
	] );
	// The published tree is baked for the shard's cap (#5594).
	const c = decodeQuestGuide( guide, quests, configuredLevelCap() );
	// The 200 native articles, and every article an import added on top.
	const imported = importedGuideRows();
	const native = c.articles.filter( a => !imported.has( a.id ) );
	assert.equal( native.length, 200 );
	assert.equal( native.filter( a => a.depth === 1 ).length, 190 );
	const hidden = switchedOffGuideRows();
	assert.deepEqual( [ ...imported ].filter( id => !hidden.has( id ) && !c.articles.some( a => a.id === id ) ), [] );
	assert.deepEqual( c.articles.filter( a => hidden.has( a.id ) ), [], "a row the data switches off stays out" );
	const tutorial = c.records.find( r => r.symbol === "QTUTORIAL_CH" ),
		smith = c.records.find( r => r.symbol === "QNO_CH_SMITH_1" );
	assert.ok( smith.prerequisites.includes( tutorial.id ) );
	assert.ok( !tutorial.prerequisites.includes( smith.id ) );
	const rows = questGuideRows( c, 1, [], [] ), article = rows.find( r => r.id === 100001 );
	assert.ok(
		c.articles.find( a => a.id === 100003 ).tokens.some( t =>
			t.kind === "text" && t.value.includes( "Find the shoes" )
		),
		"embedded LF must not truncate English article"
	);
	assert.equal(
		c.articles.find( a => a.id === 104000 ).title,
		"Donwhang Stone Cave",
		"untranslated captions complete from attested region names, never translator notes"
	);
	assert.ok( article.tokens.some( t => t.kind === "text" && t.value.includes( "General Sonhyeon" ) ) );
	assert.ok( !rows.some( r => r.id === 100002 ), "unaccepted successor is hidden until tutorial completion" );
	assert.ok( questGuideRows( c, 1, [], [ tutorial.id ] ).some( r => r.id === 100002 ) );
	assert.throws( () => decodeQuestGuide( guide, { ...quests, guideRecords: undefined } ), /metadata/ );
	const missing = { ...quests, guideTextEntries: { ...quests.guideTextEntries } };
	delete missing.guideTextEntries.SN_PAYCON_QTUTORIAL_CH;
	assert.throws( () => decodeQuestGuide( guide, missing, configuredLevelCap() ), /article text/ );
});
