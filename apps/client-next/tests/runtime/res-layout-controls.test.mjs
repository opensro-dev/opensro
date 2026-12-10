/*
===========================================================================

res-layout-controls.test.mjs - the drawer's per-control rules

The check box, static text and button rules of the res-layout drawer
(#5157 split them one function per type). Each test names the owner
state it arms and the art, text style or click control that state must
produce, on a three-control layout built here.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const model = await import( "../../src/engine/foundation/ui/res-layout.ts" );
const {
	createResLayoutWindow,
	RES_LAYOUT_TYPE_WND,
	RES_LAYOUT_TYPE_CHECKBOX,
	RES_LAYOUT_TYPE_TEXT,
	RES_LAYOUT_TYPE_BUTTON
} = await import( "../../src/engine/runtime/ui/res-layout/res-layout.ts" );

// The published v1.150 root every stem here resolves under.
const ROOT = "/assets/images/Media_extracted/";
// One full-texture quad corner list, as the importer writes it.
const FULL_UV = [ 0, 0, 1, 0, 1, 1, 0, 1 ];
const WHITE = 4294967295;
const CHECK = "check", LABEL = "label", BUTTON = "button";

/*
================
control

One decoded-shape control under the root.
================
*/
function control( key, type, texture, extra = {} ) {
	return {
		key,
		id: key.length,
		parent: "root",
		children: [],
		type,
		className: "",
		rect: [ 10, 10, 40, 20 ],
		frame: "",
		texture,
		text: "",
		textKey: "",
		color: WHITE,
		flags: 0,
		rootWord: 0,
		uv: FULL_UV,
		...extra
	};
}

/*
================
layout

A root window holding a check box (authored with checkTexture), a static
text and a button.
================
*/
function layout( checkTexture = "interface/ifcommon/com_check_off.ddj" ) {
	return model.decodeResLayout( {
		format: "res-ui-layout",
		version: 2,
		name: "controls",
		root: "root",
		reparented: [],
		controls: [
			{
				...control( "root", RES_LAYOUT_TYPE_WND, "interface/ifcommon/com_bg.ddj" ),
				parent: null,
				children: [ CHECK, LABEL, BUTTON ],
				rect: [ 0, 0, 200, 100 ],
				rootWord: 1
			},
			control( CHECK, RES_LAYOUT_TYPE_CHECKBOX, checkTexture ),
			control( LABEL, RES_LAYOUT_TYPE_TEXT, "", { text: "authored", textKey: "UIIT_LABEL" } ),
			control( BUTTON, RES_LAYOUT_TYPE_BUTTON, "interface/ifcommon/com_button.ddj" )
		]
	} );
}

/*
================
recordingFrame

Every texture resident; text calls recorded with their style.
================
*/
function recordingFrame() {
	const texts = [];
	const frame = /** @type {any} */ ({
		paths: [],
		quads: [],
		controls: [],
		full: [ 0, 0, 1024, 768 ],
		white: [ 1, 1, 1, 1 ],
		resources: { has: () => true, size: () => [ 4, 4 ] },
		text: {
			quads: ( value, _rect, _clip, _color, style ) => {
				texts.push( { value, style } );
				return [];
			}
		}
	});
	return { frame, texts };
}

/*
================
drawn

One draw of a fresh window after the caller arms it.
================
*/
/** @param {string} [checkTexture] */
function drawn( armWindow, checkTexture ) {
	const window = createResLayoutWindow( layout( checkTexture ), { text: ( key, fallback ) => key + "=" + fallback } );
	armWindow( window );
	const { frame, texts } = recordingFrame();
	window.draw( frame, 0, 0 );
	return { frame, texts, hit: id => frame.controls.find( entry => entry.id === id ) };
}

test("a checked box draws its _on art and reports itself selected", () => {
	const checked = drawn( window => {
		window.setId( CHECK, "toggle" );
		window.setChecked( CHECK, true );
	} );
	assert.ok( checked.frame.paths.includes( ROOT + "interface/ifcommon/com_check_on.texture" ) );
	assert.equal( checked.hit( "toggle" ).selected, true );
	const unchecked = drawn( window => window.setId( CHECK, "toggle" ) );
	assert.ok( unchecked.frame.paths.includes( ROOT + "interface/ifcommon/com_check_off.texture" ) );
	assert.equal( unchecked.hit( "toggle" ).selected, false );
});

test("static text: the owner's text wins, null falls back, ellipsis is opt-in", () => {
	const authored = drawn( () => {} );
	assert.deepEqual( authored.texts.map( entry => entry.value ), [ "UIIT_LABEL=authored" ] );
	assert.equal( authored.texts[0].style.overflow, undefined );
	const owned = drawn( window => {
		window.setText( LABEL, "Owner" );
		window.setEllipsis( LABEL, true );
	} );
	assert.deepEqual( owned.texts.map( entry => entry.value ), [ "Owner" ] );
	assert.equal( owned.texts[0].style.overflow, "ellipsis" );
	const cleared = drawn( window => window.setText( LABEL, null ) );
	assert.deepEqual( cleared.texts.map( entry => entry.value ), [ "UIIT_LABEL=authored" ] );
});

test("a button keeps its authored art for an empty image and labels its click", () => {
	const pressed = drawn( window => {
		window.setId( BUTTON, "go" );
		window.setImage( BUTTON, "" );
		window.setStates( BUTTON, { press: true } );
	} );
	assert.ok( pressed.frame.paths.includes( ROOT + "interface/ifcommon/com_button_press.texture" ) );
	// An empty label is no label: the click reads its id.
	assert.equal( pressed.hit( "go" ).label, "go" );
	const labelled = drawn( window => {
		window.setId( BUTTON, "go" );
		window.setLabel( BUTTON, "Start" );
	} );
	assert.equal( labelled.hit( "go" ).label, "Start" );
	assert.equal( labelled.hit( "go" ).selected, undefined );
});

test("a box authored with its _on art draws its _off art while unchecked (questlist track box)", () => {
	const authoredOn = "interface/ifcommon/com_checkbutton_on.ddj";
	const unchecked = drawn( window => window.setId( CHECK, "toggle" ), authoredOn );
	assert.ok( unchecked.frame.paths.includes( ROOT + "interface/ifcommon/com_checkbutton_off.texture" ) );
	assert.ok( !unchecked.frame.paths.includes( ROOT + "interface/ifcommon/com_checkbutton_on.texture" ) );
	const checked = drawn( window => window.setChecked( CHECK, true ), authoredOn );
	assert.ok( checked.frame.paths.includes( ROOT + "interface/ifcommon/com_checkbutton_on.texture" ) );
});
