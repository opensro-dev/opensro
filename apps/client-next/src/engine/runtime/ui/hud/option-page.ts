/*
===========================================================================

option-page.ts - what the Options window's pages share

The drafts on show, a page's place in the window, and the scrollbar of its
lists.

===========================================================================
*/
import type { UiRect, UiQuad } from "@/engine/contracts/ui";
import type { AudioOptions } from "@/engine/foundation/audio/options";
import type { GameOptions } from "@/engine/foundation/gameplay/game-options";
import type { VideoOptions } from "@/engine/foundation/rendering/video-options";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import type { InputOptions } from "@/engine/foundation/ui/input-options";
import type { AuthoredFormPaint, UiAuthoredFrame } from "../frame/frame-contract";

// The distance between two lines of plates in every list.
export const OPTION_LINE_PITCH = 30;

// CGWndListHost::LayoutScrollbar 6F3620: content insets also govern the scrollbar.
const SCROLLBAR = 16;
const SCROLL_ARROWS = 48;

/*
================
OptionView

The drafts on show. origin is where the window opens before it is dragged,
the scrolls are fractions while a thumb is dragged, and videoCombo is the
slot of the open drop-down list.
================
*/
export interface OptionView {
	readonly origin: UiRect;
	readonly tab: number;
	readonly video: VideoOptions;
	readonly videoCombo: number;
	readonly videoScroll: number;
	readonly input: InputOptions;
	readonly bindingSelected: number;
	readonly bindingScroll: number;
	readonly audio: AudioOptions;
	readonly sight: number;
	readonly game: GameOptions;
	readonly gameScroll: readonly number[];
	readonly beginner: boolean;
	readonly beginnerDisabled: boolean;
}

/*
================
OptionPaint
================
*/
export interface OptionPaint extends AuthoredFormPaint {
	rect( frame: UiAuthoredFrame, spec: { r: UiRect; color: UiQuad["color"]; textureId?: string; } ): void;
	nativeTab(
		frame: UiAuthoredFrame,
		spec: {
			id: string;
			caption: string;
			r: UiRect;
			selected: boolean;
			style: { family: string; client?: UiRect; };
		}
	): void;
}

/*
================
OptionPage

One tab's page at its place, with what its painter needs.
================
*/
export interface OptionPage {
	readonly frame: UiAuthoredFrame;
	readonly draw: OptionPaint;
	readonly view: OptionView;
	readonly layout: AuthoredLayout;
	readonly ox: number;
	readonly oy: number;
}

/*
================
optionControl
================
*/
export function optionControl( layout: AuthoredLayout, id: number ): AuthoredControl {
	return Object.values( layout ).find( node => node.id === id )!;
}

/*
================
optionListTrack

The scrollbar's track in a list whose content starts at the insets.
================
*/
export function optionListTrack( r: UiRect, insetX: number, insetY: number ): UiRect {
	return [
		r[0] + r[2] - insetX - SCROLLBAR,
		r[1] + insetY + SCROLLBAR,
		SCROLLBAR,
		r[3] - insetY * 2 - SCROLL_ARROWS
	];
}

/*
================
drawOptionScrollbar

offset counts the lines left below the last one shown.
================
*/
export function drawOptionScrollbar(
	frame: UiAuthoredFrame,
	{ id, track, total, visible, offset }: {
		id: string;
		track: UiRect;
		total: number;
		visible: number;
		offset: number;
	}
) {
	const { size } = frame.resources;
	const scroll = chatScrollbar( id, track, total, visible, offset, size, frame.full, frame.hover, frame.pressed );
	frame.paths.push( ...scroll.paths );
	frame.quads.push( ...scroll.quads );
	frame.controls.push( ...scroll.controls );
}
