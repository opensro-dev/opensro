/*
===========================================================================

runtime-selection.ts - where the selection ring stands this frame

The worker publishes the selection decal: a ground point, or a target it
follows. A followed ring belongs to the published body, so it goes with
the body: a target standing in a dungeon room this frame's room does not
draw shows no ring (port-only, not native: the former Experimental
"Dungeon character PVS"), and holding V hides the followed character
whole (2570), ring included.

===========================================================================
*/
import type { GameplayState, Pose } from "@/engine/contracts/gameplay";
import type { EntityState } from "@/engine/contracts/world";
import { blindableCharacter, blindableCompanion } from "@/engine/foundation/ui/name-visibility";

// The decal slot a ground point draws in.
const GROUND_SLOT = 0;

type TargetDecal = Extract<NonNullable<GameplayState["selectionDecal"]>, { kind: "target"; }>;

/*
================
SelectionDecal

The renderer's decal: where it stands and which slot it draws.
================
*/
export type SelectionDecal = { pose: Pose; slot: TargetDecal["slot"] | typeof GROUND_SLOT; } | null;

/*
================
SelectionPorts

roomHides answers whether this frame's room hides a dungeon room;
companionsBlind whether V hides companions too.
================
*/
export type SelectionPorts = {
	gameplay(): GameplayState | null | undefined;
	read( gid: number ): EntityState | undefined;
	roomHides( room: number, block: GameplayState["navigationBlock"] ): boolean;
	blindHeld(): boolean;
	companionsBlind(): boolean;
};

/*
================
createSelection
================
*/
export function createSelection( ports: SelectionPorts ) {
	/*
	================
	hidden

	The followed body is not drawn: its room is culled, or V hides it.
	================
	*/
	function hidden( followed: EntityState, game: GameplayState ): boolean {
		const mount = followed.mountedOn !== undefined ? ports.read( followed.mountedOn ) : undefined;
		const room = mount?.dungeonBlock ?? followed.dungeonBlock;
		if ( room !== undefined && ports.roomHides( room, game.navigationBlock ) ) return true;
		if ( !ports.blindHeld() ) return false;
		return blindableCharacter( followed, game.localGid ) ||
			ports.companionsBlind() && blindableCompanion( followed, game.localGid );
	}

	return {
		/*
		================
		decal

		The ring for this frame, or null; the world phase alone draws one.
		================
		*/
		decal( phase: string ): SelectionDecal {
			const game = ports.gameplay(), decal = game?.selectionDecal;
			if ( phase !== "world" || !game || !decal ) return null;
			if ( decal.kind === "ground" ) return { pose: decal.pose, slot: GROUND_SLOT };
			const followed = ports.read( decal.gid );
			if ( !followed || hidden( followed, game ) ) return null;
			return {
				pose: {
					regionId: followed.regionId,
					x: followed.x,
					y: followed.y,
					z: followed.z,
					angle: followed.heading
				},
				slot: decal.slot
			};
		}
	};
}
