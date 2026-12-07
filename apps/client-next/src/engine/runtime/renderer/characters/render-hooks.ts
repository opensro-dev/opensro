/*
===========================================================================

render-hooks.ts - the character renderer's frame observers

Owns the two hooks its owner installs: the optional synchronous frame
probe (stage marks and counts, never changing the frame) and the frame
work budget optional poses spend. Every character owner reads them here.

===========================================================================
*/
import type { FrameWork, RenderFrameProbe } from "@/engine/contracts/runtime";

/*
================
createRenderHooks
================
*/
export function createRenderHooks() {
	let probe: RenderFrameProbe | undefined;
	let frameWork: FrameWork | undefined;
	return {
		probe: (): RenderFrameProbe | undefined => probe,
		frameWork: (): FrameWork | undefined => frameWork,
		/*
		================
		setProbe
		================
		*/
		setProbe( value: RenderFrameProbe | undefined ) {
			probe = value;
		},
		/*
		================
		setFrameWork
		================
		*/
		setFrameWork( value: FrameWork ) {
			frameWork = value;
		}
	};
}

export type RenderHooks = ReturnType<typeof createRenderHooks>;
