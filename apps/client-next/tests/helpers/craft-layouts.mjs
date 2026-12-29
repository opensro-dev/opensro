/*
===========================================================================

craft-layouts.mjs - the v1.696 craft windows' layouts as test fixtures

The controls of making_recipe_treeview.2dt, making_npc_ui4_treeview.2dt and
making_item.2dt at their authored rects, so a test draws the craft windows
(hud/craft-windows.ts) without the built layouts. One row per control:
key, parent, type, rect, frame, texture.

===========================================================================
*/
import { layoutControl, linkedLayout } from "./title-main-layout.mjs";

const RECIPES = [
	[ "221", null, 0, [ 94, 74, 422, 505 ], "interface/frame/mframe_wnd_", "" ],
	[ "6", "221", 2, [ 110, 119, 384, 437 ], "interface/ifcommon/bg_tile/com_bg_tile_e.ddj", "" ],
	[ "7", "221", 5, [ 104, 111, 402, 458 ], "", "" ],
	[ "7/115", "7", 1, [ 106, 114, 399, 454 ], "interface/inventory/int_window_", "" ],
	[ "7/116", "7", 2, [ 113, 120, 381, 435 ], "interface/ifcommon/bg_tile/com_bg_tile_b.ddj", "" ],
	[ "7/122", "7", 3, [ 115, 121, 381, 391 ], "interface/ifcommon/com_blacksquare_", "" ],
	[ "7/123", "7", 2, [ 119, 124, 373, 385 ], "interface/ifcommon/bg_tile/com_bg_tile_e.ddj", "" ],
	[ "7/50", "7", 4, [ 187, 528, 112, 24 ], "", "interface/ifcommon/com_mid_button02.ddj" ],
	[ "7/51", "7", 4, [ 313, 528, 112, 24 ], "", "interface/ifcommon/com_mid_button02.ddj" ],
	[ "100", "221", 23, [ 119, 129, 357, 31 ], "", "interface/making/making_folderbar_mid.ddj" ]
];
const LESSON = [
	[ "222", null, 0, [ 56, 77, 422, 505 ], "interface/frame/mframe_wnd_", "" ],
	[ "6", "222", 2, [ 72, 122, 384, 437 ], "interface/ifcommon/bg_tile/com_bg_tile_e.ddj", "" ],
	[ "7", "222", 5, [ 66, 114, 402, 458 ], "", "" ],
	[ "7/115", "7", 1, [ 68, 117, 399, 454 ], "interface/inventory/int_window_", "" ],
	[ "7/116", "7", 2, [ 75, 123, 381, 435 ], "interface/ifcommon/bg_tile/com_bg_tile_b.ddj", "" ],
	[ "7/122", "7", 3, [ 77, 153, 381, 362 ], "interface/ifcommon/com_blacksquare_", "" ],
	[ "7/123", "7", 2, [ 80, 156, 373, 356 ], "interface/ifcommon/bg_tile/com_bg_tile_e.ddj", "" ],
	[ "7/50", "7", 4, [ 149, 531, 112, 24 ], "", "interface/ifcommon/com_mid_button02.ddj" ],
	[ "7/51", "7", 4, [ 275, 531, 112, 24 ], "", "interface/ifcommon/com_mid_button02.ddj" ],
	[ "7/391", "7", 11, [ 91, 129, 16, 16 ], "", "interface/ifcommon/com_checkbutton_off.ddj" ],
	[ "7/392", "7", 5, [ 120, 129, 296, 18 ], "", "" ],
	[ "100", "222", 23, [ 82, 161, 355, 31 ], "", "interface/making/making_folderbar_mid.ddj" ]
];
const CRAFT = [
	[ "220", null, 0, [ 94, 74, 422, 505 ], "interface/frame/mframe_wnd_", "" ],
	[ "1", "220", 2, [ 105, 112, 400, 460 ], "interface/ifcommon/bg_tile/com_bg_tile_e.ddj", "" ],
	[ "100", "220", 5, [ 104, 111, 402, 458 ], "", "" ],
	[ "100/3", "100", 1, [ 106, 114, 399, 454 ], "interface/inventory/int_window_", "" ],
	[ "100/451", "100", 2, [ 115, 126, 378, 431 ], "interface/ifcommon/bg_tile/com_bg_tile_b.ddj", "" ],
	[ "100/9", "100", 3, [ 112, 191, 387, 324 ], "interface/ifcommon/com_blacksquare_", "" ],
	[ "100/7", "100", 2, [ 114, 195, 381, 317 ], "interface/ifcommon/bg_tile/com_bg_tile_e.ddj", "" ],
	[ "100/16", "100", 5, [ 204, 141, 260, 28 ], "", "interface/messagebox/msgbox_stall_title.ddj" ],
	[ "100/17", "100", 5, [ 208, 144, 247, 21 ], "", "" ],
	[ "100/18", "100", 5, [ 122, 204, 12, 12 ], "", "interface/making/making_titleicon.ddj" ],
	[ "100/19", "100", 5, [ 142, 202, 311, 19 ], "", "" ],
	[ "100/54", "100", 5, [ 122, 389, 12, 12 ], "", "interface/making/making_titleicon.ddj" ],
	[ "100/55", "100", 5, [ 142, 387, 109, 19 ], "", "" ],
	[ "100/56", "100", 5, [ 122, 410, 12, 12 ], "", "interface/making/making_titleicon.ddj" ],
	[ "100/57", "100", 5, [ 142, 408, 109, 19 ], "", "" ],
	[ "100/58", "100", 5, [ 256, 387, 232, 19 ], "", "" ],
	[ "100/59", "100", 5, [ 256, 408, 232, 19 ], "", "" ],
	[ "100/62", "100", 5, [ 132, 443, 345, 24 ], "", "interface/party/pt_progress_window.ddj" ],
	[ "100/21", "100", 5, [ 147, 220, 323, 19 ], "", "" ],
	[ "100/22", "100", 5, [ 147, 238, 323, 19 ], "", "" ],
	[ "100/23", "100", 5, [ 147, 254, 323, 19 ], "", "" ],
	[ "100/24", "100", 5, [ 147, 270, 323, 19 ], "", "" ],
	[ "100/25", "100", 5, [ 147, 287, 323, 19 ], "", "" ],
	[ "100/26", "100", 5, [ 147, 304, 323, 19 ], "", "" ],
	[ "100/31", "100", 5, [ 130, 327, 40, 40 ], "", "interface/making/making_solt.ddj" ],
	[ "100/32", "100", 5, [ 174, 327, 40, 40 ], "", "interface/making/making_solt.ddj" ],
	[ "100/33", "100", 5, [ 218, 327, 40, 40 ], "", "interface/making/making_solt.ddj" ],
	[ "100/37", "100", 5, [ 394, 327, 40, 40 ], "", "interface/making/making_solt.ddj" ],
	[ "100/38", "100", 5, [ 438, 327, 40, 40 ], "", "interface/making/making_solt.ddj" ],
	[ "100/36", "100", 5, [ 350, 327, 40, 40 ], "", "interface/making/making_solt.ddj" ],
	[ "100/35", "100", 5, [ 306, 327, 40, 40 ], "", "interface/making/making_solt.ddj" ],
	[ "100/34", "100", 5, [ 262, 327, 40, 40 ], "", "interface/making/making_solt.ddj" ],
	[ "100/10", "100", 15, [ 106, 189, 398, 8 ], "", "interface/making/making_cutbar_left.ddj" ],
	[ "100/15", "100", 15, [ 106, 431, 398, 8 ], "", "interface/making/making_cutbar_left.ddj" ],
	[ "100/66", "100", 1, [ 295, 479, 55, 25 ], "interface/frame/frame_msg_", "" ],
	[ "100/67", "100", 4, [ 365, 479, 112, 24 ], "", "interface/ifcommon/com_mid_button02.ddj" ],
	[ "100/68", "100", 4, [ 135, 479, 112, 24 ], "", "interface/ifcommon/com_mid_button02.ddj" ],
	[ "100/63", "100", 10, [ 139, 449, 330, 12 ], "", "interface/making/making_progress.ddj" ],
	[ "100/64", "100", 5, [ 220, 448, 172, 17 ], "", "" ],
	[ "100/14", "100", 15, [ 106, 377, 398, 8 ], "", "interface/making/making_cutbar_left.ddj" ],
	[ "100/5", "100", 5, [ 143, 130, 48, 48 ], "", "interface/messagebox/msgbox_itemwindow.ddj" ],
	[ "100/8", "100", 18, [ 149, 136, 32, 32 ], "", "" ],
	[ "100/42", "100", 18, [ 177, 330, 32, 32 ], "", "" ],
	[ "100/41", "100", 18, [ 133, 330, 32, 32 ], "", "" ],
	[ "100/48", "100", 18, [ 441, 330, 32, 32 ], "", "" ],
	[ "100/47", "100", 18, [ 397, 330, 32, 32 ], "", "" ],
	[ "100/46", "100", 18, [ 353, 330, 32, 32 ], "", "" ],
	[ "100/45", "100", 18, [ 309, 330, 32, 32 ], "", "" ],
	[ "100/44", "100", 18, [ 265, 330, 32, 32 ], "", "" ],
	[ "100/43", "100", 18, [ 221, 330, 32, 32 ], "", "" ],
	[ "100/69", "100", 4, [ 349, 479, 20, 12 ], "", "interface/underbar/ub_up_arrow.ddj" ],
	[ "100/70", "100", 4, [ 349, 491, 20, 12 ], "", "interface/underbar/ub_down_arrow.ddj" ],
	[ "100/72", "100", 4, [ 254, 528, 112, 24 ], "", "interface/ifcommon/com_mid_button02.ddj" ],
	[ "100/71", "100", 6, [ 297, 481, 50, 20 ], "", "" ]
];

/*
================
craftLayouts

The three layouts, by their published names.
================
*/
export function craftLayouts() {
	const layout = ( name, rows ) =>
		linkedLayout(
			name,
			rows[0][0],
			rows.map( ( [key, parent, type, rect, frame, texture] ) =>
				layoutControl( key, parent, type, rect, { frame, texture } )
			)
		);
	return {
		making_recipe_treeview: layout( "making_recipe_treeview", RECIPES ),
		making_npc_ui4_treeview: layout( "making_npc_ui4_treeview", LESSON ),
		making_item: layout( "making_item", CRAFT )
	};
}
