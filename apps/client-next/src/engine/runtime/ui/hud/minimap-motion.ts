/*
===========================================================================

minimap-motion.ts - patch the mobile pins of an otherwise unchanged HUD

The renderer projects world labels every frame. A peer walking inside the
same name range changes the minimap rectangles, but no other layout. Keep
the decision conservative. Any change to art, membership, a name's range,
a local pose or an unrecognised entity field takes the full paint path.

===========================================================================
*/
import type { EntityState } from "@/engine/contracts/world";
import type { UiQuad, UiRect, UiView } from "@/engine/contracts/ui";
import { nameInRange } from "@/engine/foundation/ui/name-visibility";
import { type MinimapMarker, minimapMarkers } from "@/engine/foundation/ui/minimap-markers";

const movement = new Set( [
	"x",
	"y",
	"z",
	"movementPath",
	"poseAtMs",
	"movementRevision",
	"moving",
	"heading",
	"movementMode",
	"seatedGait"
] );

/*
================
onlyMovement

Frozen entity records retain equal children. Check both additions and
removals, including transitions to an empty field.
================
*/
function onlyMovement( old: EntityState, next: EntityState ): boolean {
	if ( next.groundItem || next.kind !== "player" && next.kind !== "monster" && next.kind !== "cos" ) return false;
	for ( const key in next ) {
		const field = key as keyof EntityState;
		if ( next[field] !== old[field] && !movement.has( key ) ) return false;
	}
	for ( const key in old ) if ( !(key in next) && !movement.has( key ) ) return false;
	return true;
}

/*
================
peersMoved

Check in publication order. A spawn, despawn or replacement requires a
fresh pass through the name, status and speech board owners.
================
*/
export function peersMoved( before: UiView, after: UiView ): boolean {
	const rows = after.entities, last = before.entities, game = after.gameplay;
	if ( !game?.pose || game !== before.gameplay || last.length !== rows.length || game.huntingPoints?.length ) {
		return false;
	}
	const local = rows.find( e => e.gid === game.localGid );
	if ( !local ) return false;
	for ( let i = 0; i < rows.length; i++ ) {
		const row = rows[i]!, old = last[i]!;
		if ( old === row ) continue;
		if (
			row.gid !== old.gid || row === local || !onlyMovement( old, row ) ||
			nameInRange( row, local, game.pose ) !== nameInRange( old, local, game.pose )
		) return false;
	}
	return true;
}

/*
================
createMinimapMotion

Remember only the contiguous entity and roster sprites at the start of
the marker pass. Quest, hunting, job and character sprites follow them.
Controls, demand and text never change in the patch. Missing art, hidden
windows or a transformed layout must not leave a writable range behind.
================
*/
export function createMinimapMotion() {
	let first = -1, pending: UiQuad | undefined, paths: string[] = [];
	let inner: UiRect | undefined, zoom = 0;
	return {
		reset() {
			first = -1;
			pending = undefined;
			inner = undefined;
			paths.length = 0;
		},
		capture(
			quads: readonly UiQuad[],
			start: number,
			markers: readonly MinimapMarker[],
			count: number,
			clip: UiRect,
			scale: number
		) {
			if ( !count || quads.length - start !== markers.length ) return;
			inner = clip;
			zoom = scale;
			pending = quads[start];
			for ( let i = 0; i < count; i++ ) paths.push( markers[i]!.path );
		},
		// Text overlap resolution and label insertion can shift the range.
		// Resolve its final offset before retaining last frame's identities.
		seal( quads: readonly UiQuad[] ) {
			first = pending ? quads.indexOf( pending ) : -1;
			pending = undefined;
			for ( let i = 0; first >= 0 && i < paths.length; i++ ) {
				if ( quads[first + i]?.clip !== inner ) first = -1;
			}
		},
		patch( before: UiView, after: UiView, prior: readonly UiQuad[] ): readonly UiQuad[] | null {
			if ( first < 0 || !inner || !peersMoved( before, after ) ) return null;
			const cx = inner[0] + inner[2] / 2, cy = inner[1] + inner[3] / 2;
			const game = after.gameplay!;
			const markers = minimapMarkers( game.pose!, game, after.entities, zoom, inner[2] / 2 );
			if ( markers.length !== paths.length ) return null;
			let next: UiQuad[] | undefined;
			for ( let i = 0; i < markers.length; i++ ) {
				const pin = markers[i]!, index = first + i, old = prior[index];
				if ( !old || paths[i] !== pin.path ) return null;
				const x = cx + pin.x - pin.size / 2, y = cy + pin.y - pin.size / 2;
				if (
					old.rect[0] === x && old.rect[1] === y && old.rect[2] === pin.size && old.rotation === pin.rotation
				) continue;
				next ??= prior.slice();
				const rect: UiRect = [ x, y, pin.size, pin.size ];
				next[index] = Object.freeze( { ...old, rect: Object.freeze( rect ), rotation: pin.rotation } );
			}
			return next ?? prior;
		}
	};
}
