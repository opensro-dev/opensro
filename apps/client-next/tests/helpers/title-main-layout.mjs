/*
===========================================================================

title-main-layout.mjs - the v1.696 title_main layout as a test fixture

The Title window's two pages (hud/title-window-view.ts and
hud/achievement-page-view.ts) draw the controls of title_main.2dt; this
fixture publishes the ones they read, at their authored rects, so a
test draws either page without the built layout.

===========================================================================
*/
import "./native-source-loader.mjs";
const { decodeResLayout, resLayoutImages, RES_LAYOUT_V1696_IMAGE_ROOT } = await import(
	"../../src/engine/foundation/ui/res-layout.ts"
);

// The achievement page's slots: seven, 33 pixels apart, from 500.
const FEAT_SLOTS = 7;
const FEAT_FIRST = 500;
const FEAT_TOP = 351;
const FEAT_PITCH = 33;

/*
================
layoutControl

One published control record; children are linked after the list is
built.
================
*/
export function layoutControl( key, parent, type, rect, fields = {} ) {
	return {
		key,
		id: Number( key.split( "/" ).pop() ),
		parent,
		children: [],
		type,
		className: "",
		rect,
		frame: "",
		texture: "",
		text: "",
		textKey: "",
		color: 0xffffffff,
		flags: 0x10100,
		rootWord: 0,
		...fields
	};
}

/*
================
linkedLayout

The decoded layout of a list of controls.
================
*/
export function linkedLayout( name, root, controls ) {
	for ( const control of controls ) {
		const parent = /** @type {any} */ (controls.find( row => row.key === control.parent ));
		parent?.children.push( control.key );
	}
	return decodeResLayout(
		{ format: "res-ui-layout", version: 2, name, root, controls, reparented: [] },
		resLayoutImages( RES_LAYOUT_V1696_IMAGE_ROOT, [ "interface/ifcommon/com_button" ] )
	);
}

/*
================
titleLayout

title_main's controls both pages read (v1.696 res_ui/title_main.2dt),
at their authored rects.
================
*/
export function titleLayout() {
	const page = "200";
	const controls = [
		layoutControl( "750", null, 0, [ 317, 232, 467, 366 ], { frame: "interface/frame/mframe_wnd_" } ),
		layoutControl( "110", "750", 16, [ 329, 272, 72, 24 ], {
			texture: "interface/ifcommon/com_long_tab_off.ddj",
			textKey: "UIIT_STT_TITLE_TITLE"
		} ),
		layoutControl( "120", "750", 16, [ 401, 272, 72, 24 ], {
			texture: "interface/ifcommon/com_long_tab_off.ddj",
			textKey: "UIIT_STT_ACHIEVE"
		} ),
		layoutControl( "140", "750", 5, [ 283, 276, 40, 273 ], { texture: "interface/title/title_maintab_6.ddj" } ),
		...[ 136, 131, 132, 133, 134, 135 ].map( ( id, i ) =>
			layoutControl( `140/${id}`, "140", 4, [ 283, 296 + 39 * i, 40, 40 ], {
				texture: `interface/title/title_button_${[ "ok", "all", "quest", "unique", "match", "event" ][i]}.ddj`
			} )
		),
		layoutControl( "218", "750", 2, [ 331, 300, 440, 284 ], {
			frame: "interface/ifcommon/bg_tile/com_bg_tile_b.ddj"
		} ),
		layoutControl( page, "750", 1, [ 329, 294, 446, 294 ], { frame: "interface/inventory/int_window_" } ),
		...[
			[ "212", 1, [ 331, 297, 441, 31 ], { frame: "interface/inventory/int_window_" } ],
			[ "210", 5, [ 335, 304, 102, 18 ], {} ],
			[ "201", 3, [ 441, 303, 251, 20 ], { frame: "interface/ifcommon/com_blacksquare_" } ],
			[ "202", 2, [ 443, 301, 247, 19 ], { frame: "interface/ifcommon/bg_tile/com_bg_tile_e.ddj" } ],
			[ "203", 5, [ 447, 302, 240, 20 ], {} ],
			[ "204", 5, [ 331, 328, 442, 24 ], { texture: "interface/title/title_menubar.ddj" } ],
			[ "228", 7, [ 369, 329, 193, 13 ], {} ],
			[ "229", 7, [ 578, 328, 193, 13 ], {} ],
			[ "126", 5, [ 331, 333, 32, 13 ], {} ],
			[ "213", 3, [ 574, 350, 197, 234 ], { frame: "interface/ifcommon/com_blacksquare_" } ],
			[ "214", 2, [ 578, 353, 190, 230 ], { frame: "interface/ifcommon/bg_tile/com_bg_tile_d.ddj" } ],
			[ "216", 7, [ 579, 353, 174, 202 ], {} ],
			[ "217", 13, [ 559, 367, 16, 186 ], { texture: "interface/ifcommon/com_scroll_bar.ddj" } ],
			[ "219", 4, [ 575, 557, 182, 24 ], { texture: "interface/title/title_use_button.ddj" } ],
			[ "226", 4, [ 693, 300, 76, 24 ], { texture: "interface/ifcommon/com_button.ddj" } ]
		].map( ( [id, type, rect, fields] ) => layoutControl( `${page}/${id}`, page, type, rect, fields ) )
	];
	for ( let i = 0; i < 7; i++ ) {
		const id = 300 + 10 * i, key = `${page}/${id}`, top = 351 + 33 * i;
		controls.push(
			layoutControl( key, page, 4, [ 331, top, 228, 34 ], { texture: "interface/title/title_list.ddj" } ),
			layoutControl( `${key}/${id + 1}`, key, 5, [ 337, top + 7, 20, 20 ] ),
			layoutControl( `${key}/${id + 2}`, key, 7, [ 368, top + 6, 183, 26 ] ),
			layoutControl( `${key}/${id + 3}`, key, 5, [ 332, top + 4, 28, 28 ] )
		);
	}
	controls.push( ...achievementControls() );
	return linkedLayout( "title_main", "750", controls );
}

/*
================
achievementControls

Page 400 (title_main's Achievement tab) and category column 130, as
the layout authors it. The later client shows 130 on the Title page and
140 on this one (0xe26fe0); both stand in the same place.
================
*/
function achievementControls() {
	const page = "400";
	const controls = [
		layoutControl( "130", "750", 5, [ 283, 276, 40, 273 ], { texture: "interface/title/title_maintab_6.ddj" } ),
		...[ 137, 131, 132, 133, 134, 135 ].map( ( id, i ) =>
			layoutControl( `130/${id}`, "130", 4, [ 283, 296 + 39 * i, 40, 40 ], {
				texture: `interface/title/title_button_${[ "ok", "all", "quest", "unique", "match", "event" ][i]}.ddj`
			} )
		),
		layoutControl( page, "750", 1, [ 329, 294, 446, 294 ], { frame: "interface/inventory/int_window_" } ),
		...[
			[ "404", 1, [ 331, 297, 441, 31 ], { frame: "interface/inventory/int_window_" } ],
			[ "405", 5, [ 335, 304, 62, 18 ], {} ],
			[ "411", 2, [ 403, 303, 363, 19 ], { frame: "interface/ifcommon/bg_tile/com_bg_tile_e.ddj" } ],
			[ "412", 3, [ 399, 303, 369, 20 ], { frame: "interface/ifcommon/com_blacksquare_" } ],
			[ "416", 10, [ 400, 303, 366, 18 ], { texture: "interface/title/title_gage.ddj" } ],
			[ "417", 7, [ 553, 301, 32, 13 ], {} ],
			[ "409", 5, [ 331, 328, 442, 24 ], { texture: "interface/title/title_menubar.ddj" } ],
			[ "407", 7, [ 368, 328, 203, 20 ], {} ],
			[ "406", 7, [ 579, 328, 186, 20 ], {} ],
			[ "401", 3, [ 574, 350, 197, 234 ], { frame: "interface/ifcommon/com_blacksquare_" } ],
			[ "402", 2, [ 578, 353, 190, 230 ], { frame: "interface/ifcommon/bg_tile/com_bg_tile_d.ddj" } ],
			[ "413", 7, [ 579, 353, 173, 227 ], {} ],
			[ "414", 13, [ 559, 367, 16, 186 ], { texture: "interface/ifcommon/com_scroll_bar.ddj" } ]
		].map( ( [id, type, rect, fields] ) => layoutControl( `${page}/${id}`, page, type, rect, fields ) )
	];
	for ( let i = 0; i < FEAT_SLOTS; i++ ) {
		const id = FEAT_FIRST + 10 * i, key = `${page}/${id}`, top = FEAT_TOP + FEAT_PITCH * i;
		controls.push(
			layoutControl( key, page, 4, [ 331, top, 228, 34 ], { texture: "interface/title/title_list.ddj" } ),
			layoutControl( `${key}/${id + 1}`, key, 5, [ 337, top + 7, 20, 20 ] ),
			layoutControl( `${key}/${id + 2}`, key, 7, [ 368, top + 6, 183, 26 ] ),
			layoutControl( `${key}/${id + 3}`, key, 5, [ 332, top + 4, 28, 28 ] ),
			layoutControl( `${key}/${id + 4}`, key, 7, [ 495, top + 6, 56, 26 ] )
		);
	}
	return controls;
}
