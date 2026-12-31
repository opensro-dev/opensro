/*
===========================================================================

overheads.ts - the marks and names over every character in view

First everything above the names, then the name boards: a character that
shows a line above its name shows its name with it.

===========================================================================
*/
import type { EntityState } from "@/engine/contracts/world";
import { riderBoardPosition } from "@/engine/foundation/ui/name-visibility";
import type { AuthoredArtPaint, UiAuthoredFrame } from "../frame/frame-contract";
import { drawNameplates } from "./nameplates";
import { drawOverheadLines } from "./overhead-lines";
import type { OverheadView } from "./overhead-parts";

/*
================
drawOverheads

Returns whether something runs over a head, which needs the next frame too.
================
*/
export function drawOverheads(
	frame: UiAuthoredFrame,
	draw: Pick<AuthoredArtPaint, "authoredImage">,
	view: OverheadView
): boolean {
	// Mounts carrying a rider: their ride link hides their name board.
	const ridden = new Set<number>(), rides = new Map<number, EntityState>();
	for ( const entity of view.entities ) if ( entity.mountedOn ) ridden.add( entity.mountedOn );
	for ( const entity of view.entities ) if ( ridden.has( entity.gid ) ) rides.set( entity.gid, entity );
	const boardAt = ( entity: EntityState ) =>
		riderBoardPosition( entity, entity.mountedOn ? rides.get( entity.mountedOn ) : undefined );
	const overlaid = drawOverheadLines( frame, draw, view, boardAt );
	return drawNameplates( frame, view, { overlaid, ridden, boardAt } );
}
