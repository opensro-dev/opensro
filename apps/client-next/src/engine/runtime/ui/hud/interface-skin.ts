/*
===========================================================================
interface-skin.ts - owner of the later interface choice and text

The one owner every v1.696 path asks for the interface choice and text. The
platform reads the preview URL query once at boot and saves it as an ordinary
Experimental option, so UI owners never read location. Revision is pull-based
so retained HUD keys can track changes without callbacks or extra UI state.
===========================================================================
*/
import { V1696_INTERFACE_ROW_VISIBLE, type ExperimentalOptions } from "@/engine/foundation/ui/experimental-options";
/*
================
InterfaceSkin
================
*/
export interface InterfaceSkin {
	v1696(): boolean;
	preview(): boolean;
	revision(): number;
	text( key: string, fallback: string ): string;
}
/*
================
createInterfaceSkin
================
*/
export function createInterfaceSkin(
	deps: {
		readonly experimental: { state(): { readonly saved: ExperimentalOptions; }; };
		readonly resources: { text( key: string ): string | null; };
	}
): InterfaceSkin {
	let last = deps.experimental.state().saved.v1696Interface, revision = 0;
	const v1696 = () => deps.experimental.state().saved.v1696Interface;
	return {
		v1696,
		// Port-only, not native (v1.696 interface, #5118): the hidden-row developer preview.
		preview: () => !V1696_INTERFACE_ROW_VISIBLE && v1696(),
		revision() {
			const current = v1696();
			if ( current !== last ) {
				last = current;
				revision++;
			}
			return revision;
		},
		text( key, fallback ) {
			return v1696() ? deps.resources.text( key ) ?? fallback : fallback;
		}
	};
}
