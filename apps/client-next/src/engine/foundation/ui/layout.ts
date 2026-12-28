/*
===========================================================================

layout.ts - fitting a control group into the screen

Authored panels and HUD groups share one fitting transform. On a smaller
window the artwork, text, hit targets and optional blocking rectangles move
and shrink together; screen-wide modal coverage remains on the screen.

===========================================================================
*/
import type { UiControl, UiQuad, UiRect, UiTextLayout } from "@/engine/contracts/ui";
import { scaleTextRun } from "@/engine/foundation/rendering/text-run";

// The original's smallest screen mode: below it the native HUD degrades
// (the UI runtime scales it in) and the touch layout takes over for a
// coarse pointer. One definition for every fitting decision.
export const DESKTOP_WIDTH = 800;
export const DESKTOP_HEIGHT = 600;

/*
================
FitUiGroupOptions

Block indices use the same append-only group boundary as quads and controls.
Disable dragging when the caller cannot invert fitted pointer coordinates.
================
*/
export interface FitUiGroupOptions {
	// Visible frame and controls; clipped content outside it must not choose the scale.
	readonly sourceBounds?: UiRect;
	readonly blocks?: UiRect[];
	readonly firstBlock?: number;
	readonly disableDrag?: boolean | (( control: UiControl ) => boolean);
	// Skip the transform - and the drag disabling - when the group already
	// fits the bounds: the caller places fitted groups itself, and a window
	// the player dragged must not snap back to the bounds' center.
	readonly leaveWhenFits?: boolean;
	// Keep the group at the left of the bounds instead of centred on its old place.
	readonly alignLeft?: boolean;
}

/*
================
fittedText

What a text control's editor needs to keep its letters under the drawn ones:
the size they are drawn at and its insets in the same space.
================
*/
function fittedText( control: UiControl, scale: number ): Partial<UiControl> {
	if ( control.kind !== "text" && control.kind !== "password" ) return {};
	const textScale = (control.textScale ?? 1) * scale;
	if ( !control.textInsets ) return { textScale };
	const [left, top, right, bottom] = control.textInsets;
	return { textScale, textInsets: [ left * scale, top * scale, right * scale, bottom * scale ] };
}

/*
================
fitUiGroup

Fit an entire control group with one similarity transform. Text, clips and
semantic hit targets must undergo the same transform as their artwork; a
text run's glyphs scale with its rect (scaleTextRun). Optional blocks start
at firstBlock (default zero). sourceBounds overrides the measured artwork
extent without cropping its content. disableDrag applies even to an already-
fitting group, unless leaveWhenFits leaves that group wholly untouched; a
predicate can preserve gameplay carries and binding drags.
================
*/
export function fitUiGroup(
	quads: UiQuad[],
	controls: UiControl[],
	firstQuad: number,
	firstControl: number,
	bounds: UiRect,
	screen: UiRect,
	options: FitUiGroupOptions = {}
): void {
	const group = quads.slice( firstQuad ),
		source = options.sourceBounds,
		hasExtent = group.length > 0 || !!source;
	// The extent is measured first only so leaveWhenFits can skip the drag
	// disabling for a group that already fits. Every other path disables
	// drag before the empty-group return, exactly as it did before
	// leaveWhenFits existed: a caller with no quads and no sourceBounds
	// still has its controls' drag taken away.
	const left = source ? source[0] : hasExtent ? Math.min( ...group.map( q => q.rect[0] ) ) : 0,
		top = source ? source[1] : hasExtent ? Math.min( ...group.map( q => q.rect[1] ) ) : 0,
		right = source ? source[0] + source[2] : hasExtent ? Math.max( ...group.map( q => q.rect[0] + q.rect[2] ) ) : 0,
		bottom = source ?
			source[1] + source[3] :
			hasExtent ?
			Math.max( ...group.map( q => q.rect[1] + q.rect[3] ) ) :
			0;
	if ( options.leaveWhenFits && hasExtent && right - left <= bounds[2] && bottom - top <= bounds[3] ) return;
	if ( options.disableDrag ) {
		for ( let i = firstControl; i < controls.length; i++ ) {
			const control = controls[i]!;
			if ( control.draggable && (options.disableDrag === true || options.disableDrag( control )) ) {
				controls[i] = { ...control, draggable: false };
			}
		}
	}
	if ( !hasExtent ) return;
	// Insets can exceed a transient viewport. Keep a positive fitting area so
	// the shared transform cannot invert artwork, glyphs or semantic hit targets.
	const scale = Math.min(
		1,
		Math.max( 1, bounds[2] ) / Math.max( 1, right - left ),
		Math.max( 1, bounds[3] ) / Math.max( 1, bottom - top )
	);
	const x = Math.max(
		bounds[0],
		options.alignLeft ?
			bounds[0] :
			Math.min( (left + right) / 2 - (right - left) * scale / 2, bounds[0] + bounds[2] - (right - left) * scale )
	);
	const y = Math.max(
		bounds[1],
		Math.min( (top + bottom) / 2 - (bottom - top) * scale / 2, bounds[1] + bounds[3] - (bottom - top) * scale )
	);
	if ( scale === 1 && x === left && y === top ) return;
	/*
	================
	transform
	================
	*/
	const transform = ( r: UiRect ): UiRect => [
		x + (r[0] - left) * scale,
		y + (r[1] - top) * scale,
		r[2] * scale,
		r[3] * scale
	];
	const layouts = new Map<UiTextLayout, UiTextLayout>();
	/*
	================
	transformQuad

	Overlap resolution runs after fitting. Its replacement runs and shared
	boxes must stay in the same space as the visible glyphs.
	================
	*/
	function transformQuad( q: UiQuad ): UiQuad {
		let textLayout = q.textLayout && layouts.get( q.textLayout );
		if ( q.textLayout && !textLayout ) {
			textLayout = {
				...q.textLayout,
				box: transform( q.textLayout.box ),
				...(q.textLayout.fitted ? { fitted: transformQuad( q.textLayout.fitted ) } : {})
			};
			layouts.set( q.textLayout, textLayout );
		}
		return {
			...q,
			rect: transform( q.rect ),
			// The text owner freezes a copy of its clip; viewport identity is geometric.
			clip: q.clip.every( ( value, axis ) => value === screen[axis] ) ? screen : transform( q.clip ),
			...(q.run ? { run: scaleTextRun( q.run, scale ) } : {}),
			// Glyphs stay nearest when shrunk: the ui-quads shader area-averages a
			// nearest quad at any ratio but a whole one, so no stroke drops and
			// none blurs to a weak linear smear.
			...(q.mask ? { mask: { ...q.mask, rect: transform( q.mask.rect ) } } : {}),
			...(textLayout ? { textLayout } : {})
		};
	}
	for ( let i = firstQuad; i < quads.length; i++ ) {
		quads[i] = transformQuad( quads[i]! );
	}
	for ( let i = firstControl; i < controls.length; i++ ) {
		const c = controls[i]!;
		// The hit area is in the same space as the rect, so it fits with it.
		controls[i] = {
			...c,
			rect: transform( c.rect ),
			...(c.hitRect ? { hitRect: transform( c.hitRect ) } : {}),
			...fittedText( c, scale )
		};
	}
	const blocks = options.blocks;
	if ( blocks ) {
		for ( let i = options.firstBlock ?? 0; i < blocks.length; i++ ) {
			const block = blocks[i]!;
			// Modal coverage belongs to the screen, not the fitted window.
			if ( block.every( ( value, axis ) => value === screen[axis] ) ) continue;
			blocks[i] = transform( block );
		}
	}
}
