/*
===========================================================================

option-step.ts - the later-skin Options window step

The later-skin Options window: its frame, origin, close button and the
view handed to the option window module.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { CloseControlId, UiAuthoredFrame } from "../frame/frame-contract";
import type { OptionWindowInput } from "./option-window-v1696";

export interface OptionStepPaint {
	beginWindow( frame: UiAuthoredFrame ): readonly [number, number, number, number];
	windowOrigin(
		frame: UiAuthoredFrame,
		spec: { name: string; initial: readonly [number, number, number, number]; id: string; }
	): UiRect;
	closeButton( frame: UiAuthoredFrame, x: number, y: number, id: CloseControlId ): void;
	endWindow( frame: UiAuthoredFrame, mark: readonly [number, number, number, number] ): void;
}

/*
================
OptionStepView

One frame of the later-skin Options window step.
================
*/
export interface OptionStepView {
	readonly frame: UiAuthoredFrame;
	readonly paint: OptionStepPaint;
	readonly window: { draw( frame: UiAuthoredFrame, input: OptionWindowInput ): void; };
	readonly width: number;
	readonly height: number;
	readonly layout: OptionWindowInput["layout"];
	readonly tab: number;
	readonly videoDraft: OptionWindowInput["video"];
	readonly videoCombo: OptionWindowInput["videoCombo"];
	readonly videoScroll: OptionWindowInput["videoScroll"];
	readonly videoRows: OptionWindowInput["videoRows"];
	readonly resolutions: OptionWindowInput["resolutionEntries"];
	readonly resolutionIndex: number;
	readonly brightnessEntries: OptionWindowInput["brightnessEntries"];
	readonly frameIndex: number;
	readonly input: OptionWindowInput["input"];
	readonly bindingLabels: OptionWindowInput["bindingLabels"];
	readonly bindingNames: OptionWindowInput["bindingNames"];
	readonly bindingSelected: number;
	readonly bindingScroll: number;
	readonly audio: OptionWindowInput["audio"];
	readonly audioPositions: OptionWindowInput["audioPositions"];
	readonly audioMax: number;
	readonly sight: OptionWindowInput["sight"];
	readonly gameDraft: OptionWindowInput["game"];
	readonly gameRows: OptionWindowInput["gameRows"];
	readonly beginner: OptionWindowInput["beginner"];
	readonly beginnerDisabled: boolean;
	readonly copy: ( key: string ) => string;
}

/*
================
drawOptionStep
================
*/
export function drawOptionStep( view: OptionStepView ) {
	const tab = view.tab === 2 ? 0 : view.tab;
	const admission = view.paint.beginWindow( view.frame );
	const [px, py] = view.paint.windowOrigin( view.frame, {
		name: "Option",
		initial: [
			Math.max( 0, Math.floor( (view.width - 700) / 2 ) ),
			Math.max( 0, Math.floor( (view.height - 500) / 2 ) ),
			700,
			500
		],
		id: "window-drag:Option"
	} );
	view.window.draw( view.frame, {
		layout: view.layout,
		x: px,
		y: py,
		tab,
		video: view.videoDraft,
		videoCombo: view.videoCombo,
		videoScroll: view.videoScroll,
		videoRows: view.videoRows,
		resolutionEntries: view.resolutions,
		resolutionIndex: view.resolutionIndex,
		brightnessEntries: view.brightnessEntries,
		frameIndex: view.frameIndex,
		input: view.input,
		bindingLabels: view.bindingLabels,
		bindingNames: view.bindingNames,
		bindingSelected: view.bindingSelected,
		bindingScroll: view.bindingScroll,
		audio: view.audio,
		audioPositions: view.audioPositions,
		audioMax: view.audioMax,
		sight: view.sight,
		game: view.gameDraft,
		gameRows: view.gameRows,
		beginner: view.beginner,
		beginnerDisabled: view.beginnerDisabled,
		copy: view.copy
	} );
	view.paint.closeButton( view.frame, px + 700 - 26, py + 10, panelCloseId( "Option" ) );
	view.paint.endWindow( view.frame, admission );
	return tab;
}
