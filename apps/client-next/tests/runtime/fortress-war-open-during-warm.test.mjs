/*
===========================================================================

fortress-war-open-during-warm.test.mjs - the war application window opens during the warm-up

Native shows the window on the frame the official's answer arrives:
CPSMission_OnFortressManagerResponse0xB1E1 subtype 6 success (client
75518D) calls 69EA10, which builds, centres and shows it in one call.
The port holds a window until its art is resident, and world entry
demands about 1,800 images it only warms (#5468). With an image lane
that serves a few images per tick, the window's slot board sat behind
hundreds of warm images (#5595).

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { uiFixture } from "../helpers/ui-fixture.mjs";
const fortress = await import( "../../src/engine/foundation/gameplay/fortress.ts" );
const { emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );

const MANAGER = 23;
const SELF = 5;
// The image lane: concurrent requests and images served per tick.
const LANE_SLOTS = 2;
const LANE_PER_TICK = 2;
// World entry runs until the HUD's catalogues have settled, at most this long.
const ENTRY_STEPS = 80;
// The window and the talk menu beside it draw a few dozen images; at two a
// tick they are resident well within this many steps once they go first.
const OPEN_STEPS = 40;
const SLOT_BOARD = "interface/guild/gil_bar02_deselect.";

test("the official's answer draws the application window while the warm-up still runs", t => {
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
	f.throttle( LANE_SLOTS, LANE_PER_TICK );
	let now = 0;
	const tick = () => {
		f.tick();
		f.rawStep( f.state, now += 16 );
	};
	const drawn = () => !!f.presented()?.controls.some( c => c.id === "fortress-war-close" );
	for ( let i = 0; i < ENTRY_STEPS && (i < 2 || f.ui.stats().hudSettling); i++ ) tick();
	const slotBoardLoaded = () => f.textures.some( ( [path, image] ) => path.includes( SLOT_BOARD ) && image );
	assert.equal( slotBoardLoaded(), false, "the warm-up must still be ahead of the slot board" );
	f.ui.event( { kind: "activate", id: "npc-fortress-war" } );
	// The official's answer (a new application sequence) opens the window.
	f.state.gameplay.fortressApplication = { warStart: null, applied: null, sequence: 1 };
	let steps = 0;
	while ( steps < OPEN_STEPS && !drawn() ) {
		tick();
		steps++;
	}
	assert.ok( drawn(), `the window was not drawn ${OPEN_STEPS} steps after the answer` );
});
