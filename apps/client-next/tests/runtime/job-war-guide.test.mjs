/*
===========================================================================

job-war-guide.test.mjs - the port-only Job War category of the H guide

The category joins the general guide only when the shard publishes the
SRO_JOB_WAR switch at world entry; off, the guide keeps the native rows.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const JOB_WAR_CONFIG = new URL( "../../../server/config/jobwar/jobwar.json", import.meta.url );
const { rewards: REWARDS, load: LOAD } = JSON.parse( readFileSync( JOB_WAR_CONFIG, "utf8" ) );

/*
================
load
================
*/
async function load( path ) {
	return import( sourceFileUrl( path ).href );
}
const { jobWarGuides, withJobWarGuide, JOB_WAR_GUIDE_CATEGORY } = await load(
	"src/engine/foundation/ui/job-war-guide.ts"
);
const { generalGuideArticles } = await load( "src/engine/foundation/ui/guide-catalog.ts" );
const { createGameplay } = await load( "src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts" );

// A one-category native index, in the published catalogue's row shape.
const NATIVE = generalGuideArticles(
	{
		rows: [
			{ enabled: true, id: 1000, depth: 0, parentOrCount: 1, menuKey: "GROUP" },
			{
				enabled: true,
				id: 1001,
				depth: 1,
				parentOrCount: 1000,
				menuKey: "ARTICLE",
				englishContent: "<sml2>native</sml2>"
			}
		]
	},
	{ GROUP: "Group", ARTICLE: "Article" }
);

/*
================
textOf
================
*/
function textOf( article ) {
	return article.tokens.filter( t => t.kind === "text" ).map( t => t.value ).join( "" );
}

test("the Job War category holds its articles in the native guide's shape", () => {
	const rows = jobWarGuides().honor, [category, ...articles] = rows;
	assert.equal( category.id, JOB_WAR_GUIDE_CATEGORY );
	assert.equal( category.depth, 0 );
	assert.equal( category.parent, articles.length );
	assert.ok( articles.length > 0 );
	articles.forEach( ( article, i ) => {
		assert.equal( article.id, JOB_WAR_GUIDE_CATEGORY + i + 1 );
		assert.equal( article.depth, 1 );
		assert.equal( article.parent, JOB_WAR_GUIDE_CATEGORY );
		const title = article.tokens.find( t => t.kind === "text" );
		assert.equal( title.strong, true );
		assert.ok( title.value.startsWith( i + 1 + ". " + article.title ) );
	} );
	assert.match( textOf( articles.find( a => a.title === "Reaching the caravan" ) ), /teleport/ );
});

test("the guide lists the Job War only when the shard runs it", () => {
	const guides = jobWarGuides();
	for ( const honor of [ false, true ] ) {
		assert.equal( withJobWarGuide( NATIVE, guides, { jobWar: false, honor } ), NATIVE );
	}
	const on = withJobWarGuide( NATIVE, guides, { jobWar: true, honor: true } );
	assert.deepEqual( on.map( a => a.id ), [ ...NATIVE.map( a => a.id ), ...guides.honor.map( a => a.id ) ] );
	const taken = [ ...NATIVE, { ...NATIVE[0], id: JOB_WAR_GUIDE_CATEGORY } ];
	assert.throws( () => withJobWarGuide( taken, guides, { jobWar: true, honor: false } ), /id taken/ );
});

test("the shard guide shows only configured topics and keeps unknown rules hidden", () => {
	const options = { jobWar: false, honor: false, topics: [ "sarin", "prize", "unknown" ] };
	const rows = withJobWarGuide( [], jobWarGuides(), options );
	assert.deepEqual( rows.map( a => a.title ), [ "Shard rules", "Magic POP gear", "Ch'in Tomb floor 5" ] );
	assert.match( rows.map( textOf ).join( " " ), /05:00, 11:00, 17:00 and 23:00 UTC/ );
});

test("the guide names honor points only when the shard runs Activity Honor", () => {
	const guides = jobWarGuides();
	const text = honor =>
		withJobWarGuide( [], guides, { jobWar: true, honor } ).filter( a => a.depth === 1 ).map( textOf ).join( " " );
	assert.ok( text( true ).includes( REWARDS.hunterBase.honor + " Activity Honor for the escort" ) );
	assert.ok( text( true ).includes( REWARDS.thiefSale.honorPerStar + " Activity Honor per star" ) );
	assert.ok( text( true ).includes( REWARDS.thiefSale.honorCap + " Activity Honor per run" ) );
	assert.ok( text( false ).includes( LOAD.maxLoadsPerRun + " loads" ) );
	assert.doesNotMatch( text( true ), /more piles fall/ );
	assert.doesNotMatch( text( false ), /honor/i );
	assert.match( text( false ), /100,000,000 gold, 4,000 job EXP/ );
	assert.match( text( false ), /12,000,000 gold, at most 160,000,000 gold a run/ );
	assert.deepEqual( guides.plain.map( a => a.id ), guides.honor.map( a => a.id ) );
});

test("world entry publishes the Job War guide switch, absent when off", () => {
	for ( const on of [ false, true ] ) {
		const owner = createGameplay( () => {} );
		owner.bootstrap( {
			localPlayerEntry: { countryByte9c: 0 },
			eventGuideStateMask: 0,
			...(on ? { jobWarGuide: true } : {})
		} );
		owner.seed( { gid: 1, regionId: 0x62a7, x: 0, y: 0, z: 0, heading: 0 } );
		assert.equal( owner.take().jobWarGuide, on ? true : undefined );
	}
});
