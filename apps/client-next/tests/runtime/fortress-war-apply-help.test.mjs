/*
===========================================================================

fortress-war-apply-help.test.mjs - the war application window's help texts
and its header row

660930 (CIFFortressWarApply_OnCreate) sets four style-0x80 help texts on
the window: the info area (502) and the three column heads (511..513)
carry the TP explanations, the way the tax window's 19..21 do (664DA0).

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";
const fortress = await import( "../../src/engine/foundation/gameplay/fortress.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );
const TEXT_FILE = readPublishedAssetJsonSync( "/assets/text/textuisystem.en.json" );
const TEXT = TEXT_FILE.entries ?? TEXT_FILE;

const MANAGER = 23;
const SELF = 5;

test("660930's four help texts and the header cap ride the application window", t => {
	const f = uiFixture( () => {} );
	t.after( () => f.dispose() );
	f.state.entities.push( { ...f.state.entities[0], gid: MANAGER, refObjId: 2100, kind: "npc", name: "Manager" } );
	Object.assign( f.state.gameplay, {
		target: MANAGER,
		targetCapabilities: 0x800000,
		npcConversation: { phase: "menu", gid: MANAGER },
		fortress: {
			...fortress.fortressBootstrap( {
				gameWorldData: [ { gameWorldId: 7, warName: "FORTRESS_JANGAN" } ],
				siegeFortressData: [ { fortressId: 1, codeName: "FORTRESS_JANGAN", nameStrId: "SN_FORTRESS_JANGAN" } ]
			} ),
			worldId: 7,
			wars: [ { id: 1, name: "Holders", flags: 0 } ]
		},
		social: {
			...emptySocial( "Player" ),
			self: SELF,
			guild: {
				id: 9,
				name: "Holders",
				level: 3,
				gp: 0,
				subject: "",
				contents: "",
				crest: 0,
				members: [ { id: SELF, name: "Player", grade: 0, role: 1, level: 60, permissions: 31 } ]
			}
		}
	} );
	let now = 0, last = null;
	const step = () => {
		for ( let i = 0; i < 16; i++ ) last = f.ui.step( f.state, now += 100 ) ?? last;
		return last;
	};
	step();
	f.ui.event( { kind: "activate", id: "npc-fortress-war" } );
	// The official's answer (a new application sequence) opens the window.
	f.state.gameplay.fortressApplication = { warStart: null, applied: null, sequence: 1 };
	const shown = step();
	for (
		const [id, key] of [
			[ 502, "UIIT_MSG_TP_FORT_WARAPPLY_INFO" ],
			[ 511, "UIIT_MSG_TP_FORT_WARAPPLY_FORTRESS" ],
			[ 512, "UIIT_MSG_TP_FORT_WARAPPLY_GUILD" ],
			[ 513, "UIIT_MSG_TP_FORT_WARAPPLY_APPLICATION" ]
		]
	) {
		const help = shown.controls.find( c => c.id === "fortress-war-help:" + id );
		assert.ok( help, "no help region for control " + id );
		assert.equal( help.helpText, TEXT[key], "wrong help text for control " + id );
	}
	// gil_shape 514 closes the header row at the list's right edge: 660930
	// leaves the layout's static as it is, so its art shows after the
	// "Type of application" head (513) and the row reaches x 424.
	const head = shown.controls.find( c => c.id === "fortress-war-head:513" );
	assert.ok( head, "no head 513" );
	const right = head.rect[0] + head.rect[2];
	const cap = f.scenes.at( -1 ).quads.find( q =>
		/gil_shape/.test( q.texture ?? "" ) && q.rect[0] === right && q.rect[1] === head.rect[1]
	);
	assert.ok( cap, "no header cap after the last column head" );
	assert.deepEqual( cap.rect.slice( 2 ), [ 16, 24 ] );
});
