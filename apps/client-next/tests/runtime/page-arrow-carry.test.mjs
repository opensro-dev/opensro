/*
===========================================================================

page-arrow-carry.test.mjs - an item carried to another page of its window

Port-only: a page arrow of the storage and of a pet's bag turns the page under
a lifted item (the bridge's half is tests/browser/ui-click-carry.test.mjs).
Its slot has left the window then, and the item still follows the cursor and
lands on the page that shows.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const STEP_MS = 100;
const SETTLE_STEPS = 10;
const ITEM = {
	slot: 0,
	quantity: 20,
	refObjId: 7,
	typeFlags: 0x8ec,
	icon: "item/etc/hp_potion_01.ddj",
	name: "Potion"
};
const PET = { gid: 7, refObjId: 100, band: 4, hp: 100, mp: 0, status: 84, dead: false, inventory: [ ITEM ] };
const WINDOWS = [
	{
		panel: "Storage",
		open: "open-window:Storage",
		gameplay: { storage: { npc: 17, phase: "open", capacity: 150, gold: "0", items: [ ITEM ] } },
		source: "storage-slot:0",
		next: "storage-next",
		target: "storage-slot:31",
		move: {
			kind: "storage-move",
			move: { type: 1, source: 0, destination: 31, quantity: 20, gold: 0 }
		}
	},
	{
		panel: "COS inventory",
		open: "cos-status:7",
		gameplay: { cosRecords: [ PET ] },
		source: "cos-slot:0",
		next: "cos-next",
		target: "cos-slot:29",
		move: { kind: "cos-inventory-move", gid: 7, source: 0, destination: 29, quantity: 20 }
	}
];

for ( const row of WINDOWS ) {
	test( row.panel + ": an item lifted on page 1 is placed on page 2", async () => {
		const sent = [], f = uiFixture( command => sent.push( command.command ) );
		try {
			f.state.gameplay = { ...f.state.gameplay, inventoryPending: false, ...row.gameplay };
			let now = 1000, scene;
			const draw = async () => {
				for ( let i = 0; i < SETTLE_STEPS; i++ ) {
					scene = f.ui.step( f.state, now += STEP_MS ) ?? scene;
					await new Promise( resolve => setImmediate( resolve ) );
				}
			};
			const control = id => scene.controls.find( c => c.id === id );
			await draw();
			f.ui.event( { kind: "activate", id: row.open } );
			await draw();
			const source = control( row.source ), arrow = control( row.next );
			assert.equal( source?.carry, true );
			assert.equal( arrow?.keepsCarry, true, "the arrow turns under a carried item" );
			f.ui.event( { kind: "drag", id: row.source, dx: 5, dy: 5 } );
			f.ui.event( { kind: "activate", id: row.next } );
			await draw();
			assert.equal( control( row.source ), undefined, "the lifted slot left with its page" );
			f.ui.event( { kind: "drag", id: row.source, dx: 20, dy: 0 } );
			await draw();
			const cursor = [ source.rect[0] + 25, source.rect[1] + 5, 32, 32 ];
			assert.ok(
				f.scenes.at( -1 ).quads.some( q =>
					q.texture?.includes( "hp_potion_01" ) && q.rect.every( ( v, i ) => v === cursor[i] )
				),
				"the item follows the cursor on the other page"
			);
			const [x, y] = control( row.target ).rect;
			sent.length = 0;
			f.ui.event( { kind: "drag-end", id: row.source, x: x + 4, y: y + 4 } );
			assert.deepEqual( sent, [ row.move ] );
		} finally {
			f.dispose();
		}
	} );
}
