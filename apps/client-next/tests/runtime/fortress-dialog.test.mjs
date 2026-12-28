/*
===========================================================================

fortress-dialog.test.mjs - the fortress production, tax, war and staff questions

The boxes run with painters that only note what they are asked to draw. Each
question takes its own ten ids of the shared message box page. Making needs a
count and taking tax an amount; cancelling an order shows the count without
an edit. The war and the staff question are plain text.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { layout, node, painted } from "../helpers/noted-paint.mjs";
const { drawProductionQuestion, drawTaxQuestion } = await import(
	"../../src/engine/runtime/ui/hud/fortress-dialog.ts"
);
const { fortressWarQuestionText } = await import( "../../src/engine/foundation/ui/fortress-war-apply.ts" );
const { fortressStaffFee, fortressStaffQuestion } = await import(
	"../../src/engine/foundation/ui/fortress-staff.ts"
);

// The four questions' first ids, and one that belongs to none of them.
const LEVY = 90, RATE = 100, MAKE = 110, CANCEL = 120, OTHER = 130;
const PAGE = layout( ...Array.from( { length: OTHER - LEVY + 1 }, ( _, index ) => node( LEVY + index ) ) );
const FEE = "%d gold, %d points";
const WORDS = {
	UIIT_MSG_FORT_SMITH_PRODUCT_WINDOW: "Make %s?",
	UIIT_MSG_FORT_SMITH_PRODUCT_CANCEL_WINDOW: "Stop %s?",
	UIIT_MSG_FORT_MANAGER_TAXCHANGE_WINDOW1: "%s:",
	UIIT_MSG_FORT_MANAGER_TAXCHANGE_WINDOW2: "now %d",
	UIIT_MSG_FORT_MANAGER_TAXCHANGE_WINDOW3: "then %d",
	UIIT_MSG_FORT_MANAGER_EMPLOY_WINDOW: "Hire %s for " + FEE,
	SN_FORTRESS_MANAGER_EMPLOY_FEE: FEE,
	UIIT_MSG_FORT_OFFICIAL_WARAPPLY_WINDOW: "Besiege %s for %d?",
	UIIT_MSG_FORT_OFFICIAL_UNIONAPPLY_WINDOW: "Defend %s for %d?",
	UIIT_MSG_FORT_OFFICIAL_WARAPPLY_CANCEL_WINDOW: "Drop the siege of %s?",
	UIIT_MSG_FORT_OFFICIAL_UNIONAPPLY_CANCEL_WINDOW: "Drop the defence of %s?"
};
const copy = key => WORDS[key] ?? key;

/*
================
opened

Draws one box. Returns its texts, its edits, the ids of the page it drew,
and each answer's refusal by control id.
================
*/
function opened( drawBox, view ) {
	/** @type {any[]} */ const edits = [];
	const { calls, texts } = painted( ( frame, draw ) =>
		drawBox( { ...frame, copy }, draw, { page: PAGE, edit: spec => edits.push( spec ), ...view } )
	);
	const [page] = calls.nativePage, [[chrome, caption]] = calls.messageChrome;
	return {
		texts,
		edits,
		chrome,
		caption,
		page,
		ids: Object.values( page.layout ).map( row => row.id ),
		buttons: calls.authoredLabeledButton,
		answers: Object.fromEntries( calls.authoredLabeledButton.map( b => [ b.id, b.disabled ] ) )
	};
}

const tens = first => Array.from( { length: 10 }, ( _, index ) => first + index );
const making = ( count, item = "Ram" ) => opened( drawProductionQuestion, { making: true, item, count } );
const taking = amount => opened( drawTaxQuestion, { fortress: "Jangan", ask: { kind: "collect", amount } } );

test("making asks for a count, and refuses none and zero", () => {
	const box = making( "3" );
	assert.deepEqual( box.ids, tens( MAKE ) );
	assert.deepEqual( box.page.exclude, [ MAKE, MAKE + 1, MAKE + 4, MAKE + 6 ] );
	assert.deepEqual( box.texts, { [MAKE + 4]: "Make Ram?" } );
	assert.deepEqual( box.edits.map( e => [ e.node.id, e.id, e.value, e.maxLength ] ), [
		[ MAKE + 6, "fortress-production-count", "3", 2 ]
	] );
	assert.deepEqual( box.answers, { "fortress-production-yes": false, "fortress-production-no": false } );
	for ( const count of [ "", "0" ] ) {
		assert.deepEqual( making( count ).answers, {
			"fortress-production-yes": true,
			"fortress-production-no": false
		} );
	}
});

test("an item's name is printed as it is", () => {
	assert.equal( making( "1", "A$&B" ).texts[MAKE + 4], "Make A$&B?" );
});

test("cancelling shows the order's count without an edit", () => {
	const box = opened( drawProductionQuestion, { making: false, item: "Ram", count: "0" } );
	assert.deepEqual( box.ids, tens( CANCEL ) );
	assert.deepEqual( box.texts, { [CANCEL + 4]: "Stop Ram?", [CANCEL + 6]: "0" } );
	assert.deepEqual( box.edits, [] );
	assert.equal( box.answers["fortress-production-yes"], false );
	assert.deepEqual( box.buttons.map( b => b.node.id ), [ CANCEL + 1, CANCEL ] );
});

test("a new tax rate names the fortress, the old rate and the new", () => {
	const box = opened( drawTaxQuestion, { fortress: "Jangan", ask: { kind: "rate", from: 10, to: 0 } } );
	assert.deepEqual( box.ids, tens( RATE ) );
	assert.deepEqual( box.page.exclude, [ RATE, RATE + 1 ] );
	assert.deepEqual( box.texts, { [RATE + 4]: "Jangan:", [RATE + 5]: "now 10", [RATE + 6]: "then 0" } );
	assert.deepEqual( box.edits, [] );
	assert.deepEqual( box.buttons.map( b => [ b.node.id, b.id, b.disabled ] ), [
		[ RATE + 1, "fortress-tax-yes", false ],
		[ RATE, "fortress-tax-no", false ]
	] );
});

test("taking tax needs an amount", () => {
	const box = taking( "200" );
	assert.deepEqual( box.ids, tens( LEVY ) );
	assert.deepEqual( box.page.exclude, [ LEVY + 4, LEVY + 5, LEVY + 6 ] );
	assert.deepEqual( box.edits.map( e => [ e.node.id, e.id, e.value, e.maxLength ] ), [
		[ LEVY + 4, "fortress-tax-amount", "200", 64 ]
	] );
	assert.deepEqual( box.buttons.map( b => [ b.node.id, b.id, b.disabled ] ), [
		[ LEVY + 6, "fortress-tax-yes", false ],
		[ LEVY + 5, "fortress-tax-no", false ]
	] );
	assert.deepEqual( taking( "" ).answers, { "fortress-tax-yes": true, "fortress-tax-no": false } );
});

test("each box is centred at its own size, and its buttons get one", () => {
	const rate = opened( drawTaxQuestion, { fortress: "", ask: { kind: "rate", from: 1, to: 2 } } );
	for (
		const [box, width, height]
			of /** @type {const} */ ([ [ making( "1" ), 316, 178 ], [ rate, 292, 178 ], [ taking( "1" ), 286, 151 ] ])
	) {
		const [x, y, w, h] = box.chrome.frame;
		assert.deepEqual( [ w, h ], [ width, height ] );
		assert.deepEqual( [ x, y ], [ Math.trunc( (1600 - width) / 2 ), Math.trunc( (900 - height) / 2 ) ] );
		assert.deepEqual( [ box.page.px, box.page.py ], [ x, y ] );
		assert.equal( box.caption, "UIIT_STT_CONFIRM_BOX" );
		for ( const button of box.buttons ) {
			assert.deepEqual( button.node.rect, [ button.node.id, 0, 76, 24 ] );
			assert.equal( button.caption, button.node.text );
		}
	}
});

test("the war question says what is asked, of which fortress and its fee", () => {
	const ask = question => fortressWarQuestionText( copy, question, { name: "Hotan", fee: 500 } );
	assert.equal( ask( 0x64 ), "Besiege Hotan for 500?" );
	assert.equal( ask( 0x65 ), "Defend Hotan for 500?" );
	assert.equal( ask( 0x66 ), "Drop the siege of Hotan?" );
	assert.equal( ask( 0x67 ), "Drop the defence of Hotan?" );
});

test("hiring names the staff member and the fee the row shows", () => {
	const names = [ [ 1, "BATTLEAID" ], [ 2, "SMITH" ], [ 4, "TRAINER" ] ];
	assert.equal( fortressStaffFee( copy ), "30000 gold, 3000 points" );
	for ( const [flag, name] of names ) {
		assert.equal(
			fortressStaffQuestion( copy, Number( flag ) ),
			"Hire SN_FORTRESS_MANAGER_NPC_NAME_" + name + " for " + fortressStaffFee( copy )
		);
	}
});
