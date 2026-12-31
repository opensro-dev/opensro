/*
===========================================================================

list-scrollbar.ts - the scroll bar of a native row list

A list's CIFScrollManager lays its vertical scroll out in
CIFControlList_SetInsets (6F3620). With zero insets and no header it stands
at the list's right edge, 16 below the top and H - 48 tall: the up arrow
above it, the down arrow 16 below its thumb travel (544C10), so the thumb
travels the list's height less 48.

===========================================================================
*/
import type { UiControl, UiQuad, UiRect } from "@/engine/contracts/ui";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";

// The scroll's arrows and thumb are 16 pixels square (ifverticalscroll.txt).
export const LIST_SCROLL_ARROW = 16;
const LIST_SCROLL_INSET = 48;

/*
================
ListScrollFrame

The parts of a drawn frame the bar adds to.
================
*/
interface ListScrollFrame {
	readonly quads: UiQuad[];
	readonly paths: string[];
	readonly controls: UiControl[];
	readonly full: UiRect;
	readonly hover: string | null;
	readonly pressed: string | null;
	readonly resources: { size( path: string ): readonly [number, number] | undefined; };
}

/*
================
listScrollbar

chatScrollbar counts the rows below the thumb, a list its first shown row.
================
*/
export function listScrollbar(
	frame: ListScrollFrame,
	{ id, list, count, visible, top }: { id: string; list: UiRect; count: number; visible: number; top: number; }
) {
	const [left, y, width, height] = list;
	const track: UiRect = [
		left + width - LIST_SCROLL_ARROW,
		y + LIST_SCROLL_ARROW,
		LIST_SCROLL_ARROW,
		height - LIST_SCROLL_INSET
	];
	const scroll = chatScrollbar(
		id,
		track,
		Math.max( visible, count ),
		visible,
		Math.max( 0, count - visible ) - top,
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...scroll.paths );
	frame.quads.push( ...scroll.quads );
	frame.controls.push( ...scroll.controls );
}
