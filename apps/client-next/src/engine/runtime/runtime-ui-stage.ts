/*
===========================================================================

runtime-ui-stage.ts - the interface's step and the loading screen

The interface steps at the native frame rate, or at once after an
interface event or a viewport, phase or visibility change
(native-cadence.ts). Its answer is presented, and it names whether the
loading screen shows and under what title. The loading screen also
covers a world entry the server has not admitted yet ("Connecting to
server"). A refused release protocol stops every request, so the scene
can never finish: the screen names the remedy instead of scene progress.

===========================================================================
*/
import type { AssetProgress } from "@/engine/contracts/assets";
import type { FrontendSnapshot } from "@/engine/contracts/frontend";
import type { UiSemantics } from "@/engine/contracts/ui";
import type { NativeCadence } from "@/engine/foundation/rendering/native-cadence";

// The loading screen's title until the interface names one.
const DEFAULT_LOADING_TITLE = "Preparing your journey";
// The title while the server has not admitted the entry yet.
const CONNECTING_TITLE = "Connecting to server";

/*
================
UiStagePorts

step runs the interface for this frame (the frontend's state, and whether
the world is presented) and answers what to present.
outdated names a refused release's remedy, undefined while none stands.
================
*/
export type UiStagePorts = {
	step( now: number, frontend: FrontendSnapshot, worldPresented: boolean ): UiSemantics | null;
	present( semantics: UiSemantics ): void;
	presentLoading( state: { visible: boolean; title: string; progress: AssetProgress | null; } ): void;
	progress(): AssetProgress | null;
	outdated(): string | undefined;
};

/*
================
createUiStage
================
*/
export function createUiStage( ports: UiStagePorts, cadence: NativeCadence ) {
	let stepKey = "", loadingVisible = false, loadingTitle = DEFAULT_LOADING_TITLE;

	return {
		/*
		================
		step

		key names what forces an immediate step when it changes (the phases,
		the viewport, a return to view). The frontend's entryPending is a
		world entry the server has not admitted yet.
		================
		*/
		step( now: number, key: string, frontend: FrontendSnapshot, worldPresented: boolean, busy = false ) {
			const entryPending = frontend.entryPending === true;
			if ( key !== stepKey ) cadence.reset();
			stepKey = key;
			const stepped = cadence.due( now, busy );
			const semantics = stepped ? ports.step( now, frontend, worldPresented ) : null;
			if ( semantics ) {
				ports.present( semantics );
				loadingVisible = semantics.loadingVisible === true;
				loadingTitle = semantics.loadingStatus ?? DEFAULT_LOADING_TITLE;
			}
			ports.presentLoading( {
				visible: loadingVisible || entryPending,
				title: ports.outdated() ?? (entryPending ? CONNECTING_TITLE : loadingTitle),
				progress: entryPending ? null : ports.progress()
			} );
			return stepped;
		},
		/*
		================
		loadingVisible

		The interface's loading screen is up, as of its last step: until the
		entry completes and for its Ready tail after (loading-presentation.ts),
		it holds the whole screen and takes the pointer (ui.blocks).
		================
		*/
		loadingVisible: () => loadingVisible
	};
}
