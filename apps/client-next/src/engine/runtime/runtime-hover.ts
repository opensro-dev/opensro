/*
===========================================================================

runtime-hover.ts - what the pointer hovers in the world, and its cursor

The platform reports the pointer as a fraction of the canvas. In the
world, the entity under it is picked at the native 60 Hz, not every frame
(native-cadence.ts), and the cursor shows what a press there would do
(world-cursor.ts) unless the interface shows its own.

Nothing is hovered while the pointer is over the interface, outside the
world, or while the camera orbits: 67CCA0's camera-drag press clears the
hover window and resets the cursor mode (case WM_RBUTTONDOWN,
SetCursorMode -1), and the orbit pins the cursor (SetCursorPos to the
press point); no hover target is shown until the button is released, so
an orbit picks nothing (#4692).

===========================================================================
*/
import type { EntityState } from "@/engine/contracts/world";
import { createNativeCadence } from "@/engine/foundation/rendering/native-cadence";
import { worldCursor, type WorldCursor } from "@/engine/foundation/ui/world-cursor";

/*
================
HoverPorts

enabled is the diagnostics' hover-picking switch. uiBlocks asks whether
the interface takes a point, in logical interface pixels.
================
*/
export type HoverPorts = {
	enabled(): boolean;
	localGid(): number | undefined;
	orbiting(): boolean;
	viewport(): { readonly width: number; readonly height: number; };
	uiBlocks( x: number, y: number ): boolean;
	pick( x: number, y: number, local: number ): number | null;
	read( gid: number ): EntityState | undefined;
	uiCursor(): WorldCursor | null;
	altHeld(): boolean;
	flowerArmed(): boolean;
	presentCursor( cursor: WorldCursor ): void;
	pointerMoved( point: readonly [number, number] | null ): void;
};

/*
================
createHover
================
*/
export function createHover( ports: HoverPorts ) {
	const cadence = createNativeCadence();
	let pointer: readonly [number, number] | null = null, hovered: number | null = null;

	/*
	================
	allowed

	Whether this frame may pick under the pointer.
	================
	*/
	function allowed( visible: boolean, phase: string, local: number | undefined ): boolean {
		if ( !visible || !ports.enabled() || !pointer || phase !== "world" || !local || ports.orbiting() ) return false;
		const viewport = ports.viewport();
		return !ports.uiBlocks( pointer[0] * viewport.width, pointer[1] * viewport.height );
	}

	return {
		/*
		================
		pointer

		The pointer moved (or left: null); the frontend follows it too.
		================
		*/
		pointer( point: readonly [number, number] | null ) {
			pointer = point;
			ports.pointerMoved( point );
		},
		pointerAt: () => pointer,
		hovered: () => hovered,
		/*
		================
		step
		================
		*/
		step( now: number, visible: boolean, phase: string ) {
			const local = ports.localGid();
			if ( !allowed( visible, phase, local ) ) {
				cadence.reset();
				hovered = null;
			} else if ( cadence.due( now ) ) {
				hovered = ports.pick( pointer![0], pointer![1], local! );
			}
			const entity = hovered === null ? undefined : ports.read( hovered );
			ports.presentCursor(
				ports.uiCursor() ??
					worldCursor(
						entity,
						local ? ports.read( local ) : undefined,
						false,
						ports.altHeld(),
						ports.flowerArmed()
					)
			);
		}
	};
}
