/*
===========================================================================

alchemy-notice-scroll.test.mjs - a result brings scrolled status history current

Reproduces #6121 through the production HUD and checks the painted notice.
===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const { REINFORCE_RESULT_OPCODE } = await import( "../../src/engine/contracts/opcodes.ts" );
const { createInventory } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts"
);

const TARGET_SLOT = 25;
const WEAPON_TYPE = 0x2c;
const EQUIPMENT_BODY_BYTES = 18;
const PLUS_OFFSET = 4;
const DURABILITY_OFFSET = 13;
const DURABILITY = 73;
const OLD_LEVEL = 5;
const NEW_LEVEL = 6;
const HISTORY_ROWS = 12;

/*
================
equipmentBody
================
*/
function equipmentBody( plus ) {
	const body = Buffer.alloc( EQUIPMENT_BODY_BYTES );
	body.writeUInt32LE( 1 );
	body[PLUS_OFFSET] = plus;
	body.writeUInt32LE( DURABILITY, DURABILITY_OFFSET );
	return [ ...body ];
}

/*
================
reinforcement result over scrolled history

The status pane is read twelve rows back when the +6 result lands; native
524FDC -> 523B70 -> 544E00 moves the scrollbar to its end on insertion.
================
*/
test("a reinforcement result brings the system pane back to the latest plus", () => {
	const fixture = uiFixture();
	const { ui, state } = fixture;
	const bag = createInventory( () => {}, () => {} );
	bag.bootstrap( {
		refItemSnapshot: [ { refObjId: 1, typeFlags: WEAPON_TYPE } ],
		equipItems: [ { slot: TARGET_SLOT, refObjId: 1, body: equipmentBody( OLD_LEVEL ) } ]
	} );
	bag.process( { kind: "alchemy-open" }, 0 );
	const history = Array.from( { length: HISTORY_ROWS }, ( _, index ) => ({
		key: "",
		sequence: index + 1,
		text: "Earlier result " + (index + 1)
	}) );
	try {
		const initial = { ...state, gameplay: { ...state.gameplay, ...bag.state(), notices: history } };
		const scene = ui.step( initial, 1 );
		assert.ok( fixture.hasText( "Earlier result 12" ) );
		const panel = scene?.controls.find( control => control.id === "status-panel" );
		assert.ok( panel );
		const [x, y] = panel.rect;
		ui.event( { kind: "scroll", x: x + 24, y: y + 24, delta: -1 } );
		ui.step( initial, 2 );
		assert.ok( !fixture.hasText( "Earlier result 12" ), "reading older rows survives an idle update" );
		const result = Uint8Array.of( 1, 1, TARGET_SLOT, ...equipmentBody( NEW_LEVEL ) );
		assert.equal( bag.receive( REINFORCE_RESULT_OPCODE, result ), true );
		assert.equal( bag.state().inventory.find( item => item.slot === TARGET_SLOT )?.plus, NEW_LEVEL );
		const reinforced = { ...initial, gameplay: { ...initial.gameplay, ...bag.state() } };
		ui.step( reinforced, 3 );
		assert.ok( fixture.hasText( "changed to [6]" ), "the result appears on its first HUD update" );

		ui.event( { kind: "scroll", x: x + 24, y: y + 24, delta: -1 } );
		ui.step( reinforced, 4 );
		assert.ok( !fixture.hasText( "changed to [6]" ), "repainting the same result keeps scrollback available" );
	} finally {
		fixture.dispose();
	}
});
