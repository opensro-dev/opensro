/*
===========================================================================

world-labels.ts - world-anchored labels the GPU projects

Names, vitals and boards over characters, and the world's annotations,
are anchored quads (UiQuad.characterAnchor, worldAnchor). The CPU placed
every one on screen each frame (character-labels.ts), so a camera drag
made a new quad per glyph run and the UI device repacked and uploaded all
their records. Here each anchor holds a stable slot in one table of world
points (UiAnchors): a placed label is its source quad plus that slot, the
same object while its slot holds, and the UI vertex stage projects the
anchor through the view and adds the label's offset. A camera move alone
writes the view and, while actors move, their anchor rows; glyph layout
and label records stay resident.

Character boards keep their back-to-front order (the overlap policy of
character-labels.ts): their depth is computed here from the same view,
and only an order change moves records. Culling follows the CPU path: a
character's anchor outside the view volume and a world anchor outside the
depth range hide their labels, now in the vertex stage. Hit numbers retain their glyphs too. Each hit has one world
point and a second row with the current rise and opacity.

===========================================================================
*/
import type { UiAnchors, UiQuad, UiScene } from "@/engine/contracts/ui";
import { regionRelativeXZ } from "@/engine/foundation/world/world-space";
import type { DamageText } from "@/engine/contracts/damage-text";
import { DAMAGE_REFERENCE_HEIGHT, damageGlyphs, damageTextAlpha, damageTextRise } from "./damage-text";

// One anchor row: region-relative x, y, z, then its mode.
export const ANCHOR_FLOATS = 4;
const ANCHOR_MODE = 3;
// Modes (ui.ts vs): a released row; a character's board, culled to the view
// volume and snapped to whole pixels (character-queries.ts project,
// character-labels.ts projectCharacterAnchor); a world annotation, culled to
// the depth range and not snapped (projectWorldAnchor).
export const ANCHOR_HIDDEN = 0;
export const ANCHOR_CHARACTER = 1;
export const ANCHOR_WORLD = 2;
// Higher modes name a second slot containing the animation for this hit.
export const ANCHOR_DAMAGE = 3;
type HitLayout = { width: number; height: number; quads: readonly UiQuad[]; };
type AnchorKey = number | WorldAnchor | DamageText | HitLayout;
// A label point's floats.
const AXES = 3;
// Rows a projection starts with; tables double past them.
const INITIAL_SLOTS = 256;
// The view while no world is drawn (the preview screens).
const IDENTITY = [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] as const;
// The sort depth of an anchor behind the eye: drawn first, culled anyway.
const BEHIND_DEPTH = 2;
// View matrix words (column-major): depth row, w row.
const M_Z = [ 2, 6, 10, 14 ] as const;
const M_W = [ 3, 7, 11, 15 ] as const;

/*
================
LabelPoints

This frame's character label points: gid i's region-relative point is
xyz[i * 3 .. i * 3 + 2]. Written in place (characters.labelPoints).
================
*/
export type LabelPoints = { count: number; gids: number[]; xyz: Float32Array; };

/*
================
createLabelPoints
================
*/
export function createLabelPoints(): LabelPoints {
	return { count: 0, gids: [], xyz: new Float32Array( INITIAL_SLOTS * AXES ) };
}

/*
================
clearLabelPoints

No label points this frame (the preview screens, no anchored labels).
================
*/
export function clearLabelPoints( points: LabelPoints ): LabelPoints {
	points.count = 0;
	return points;
}

/*
================
pushLabelPoint
================
*/
export function pushLabelPoint( points: LabelPoints, gid: number, point: readonly [number, number, number] ) {
	const at = points.count * AXES;
	if ( at + AXES > points.xyz.length ) {
		const grown = new Float32Array( points.xyz.length * 2 );
		grown.set( points.xyz );
		points.xyz = grown;
	}
	points.gids[points.count++] = gid;
	points.xyz.set( point, at );
}

type SortRow = { depth: number; order: number; quad: UiQuad | null; };
type WorldAnchor = NonNullable<UiQuad["worldAnchor"]>;
type World = { origin: number; matrix: Float32Array; };

/*
================
createWorldLabelProjection

One renderer owns one projection. Slots are keyed by gid for characters
and by the anchor object for world quads (admission keeps an equal quad's
object, so its anchor's); a key absent from a frame frees its slot.
================
*/
export function createWorldLabelProjection() {
	const hits = new WeakMap<DamageText, HitLayout>();
	const slotOf = new Map<AnchorKey, number>(), free: number[] = [];
	const placements = new WeakMap<UiQuad, UiQuad>();
	const rows: SortRow[] = [], characterRows: SortRow[] = [];
	const identity = Float32Array.from( IDENTITY );
	const anchors: { table: Float32Array; count: number; matrix: Float32Array; } = {
		table: new Float32Array( INITIAL_SLOTS * ANCHOR_FLOATS ),
		count: 0,
		matrix: identity
	};
	let stamps = new Uint32Array( INITIAL_SLOTS ), depths = new Float64Array( INITIAL_SLOTS );
	let frame = 0, order = 0, anchorOrigin = NaN;
	let lastSource: UiScene | null = null, lastScene: UiScene | null = null, quads: UiQuad[] = [];

	/*
	================
	grow
	================
	*/
	function grow() {
		const table = new Float32Array( anchors.table.length * 2 ), nextStamps = new Uint32Array( stamps.length * 2 );
		const nextDepths = new Float64Array( depths.length * 2 );
		table.set( anchors.table );
		nextStamps.set( stamps );
		nextDepths.set( depths );
		anchors.table = table;
		stamps = nextStamps;
		depths = nextDepths;
	}

	/*
	================
	take

	A slot for key: its own, a freed one or a new row.
	================
	*/
	function take( key: AnchorKey ): number {
		let slot = slotOf.get( key );
		if ( slot === undefined ) {
			slot = free.pop() ?? anchors.count++;
			if ( slot >= stamps.length ) grow();
			slotOf.set( key, slot );
		}
		stamps[slot] = frame;
		return slot;
	}

	/*
	================
	write
	================
	*/
	function write( slot: number, point: ArrayLike<number>, at: number, mode: number ) {
		const row = slot * ANCHOR_FLOATS, table = anchors.table;
		table[row] = point[at]!;
		table[row + 1] = point[at + 1]!;
		table[row + 2] = point[at + 2]!;
		table[row + ANCHOR_MODE] = mode;
	}

	/*
	================
	sortDepth

	A row's depth through the view, as the CPU placement measured it.
	================
	*/
	function sortDepth( slot: number ): number {
		const t = anchors.table, row = slot * ANCHOR_FLOATS, m = anchors.matrix;
		const x = t[row]!, y = t[row + 1]!, z = t[row + 2]!;
		const w = m[M_W[0]]! * x + m[M_W[1]]! * y + m[M_W[2]]! * z + m[M_W[3]]!;
		if ( w <= 0 ) return BEHIND_DEPTH;
		return (m[M_Z[0]]! * x + m[M_Z[1]]! * y + m[M_Z[2]]! * z + m[M_Z[3]]!) / w;
	}

	/*
	================
	placeCharacters

	This frame's character points into their rows.
	================
	*/
	function placeCharacters( points: LabelPoints ) {
		for ( let i = 0; i < points.count; i++ ) {
			const slot = take( points.gids[i]! );
			write( slot, points.xyz, i * AXES, ANCHOR_CHARACTER );
			depths[slot] = sortDepth( slot );
		}
	}

	/*
	================
	worldSlot

	A world anchor's row; its point is written when the slot is new or the
	origin region moved.
	================
	*/
	function worldSlot( anchor: WorldAnchor, origin: number ): number {
		const held = slotOf.get( anchor ) !== undefined, slot = take( anchor );
		if ( held && origin === anchorOrigin ) return slot;
		const [x, z] = regionRelativeXZ( origin, anchor );
		write( slot, [ x, anchor.y, z ], 0, ANCHOR_WORLD );
		return slot;
	}

	/*
	================
	place

	q at slot: retained while its slot holds.
	================
	*/
	function place( q: UiQuad, slot: number ): UiQuad {
		const kept = placements.get( q );
		if ( kept && kept.anchorSlot === slot ) return kept;
		const { characterAnchor, worldAnchor, ...quad } = q;
		const placed: UiQuad = { ...quad, anchorSlot: slot };
		placements.set( q, placed );
		return placed;
	}

	/*
	================
	release

	A slot no anchor named this frame is hidden and free.
	================
	*/
	function release( slot: number, key: AnchorKey ) {
		if ( stamps[slot] === frame ) return;
		slotOf.delete( key );
		free.push( slot );
		anchors.table[slot * ANCHOR_FLOATS + ANCHOR_MODE] = ANCHOR_HIDDEN;
	}

	/*
	================
	flushCharacters

	The run of character boards so far, back to front, each character's
	quads in their order.
	================
	*/
	function flushCharacters() {
		if ( !characterRows.length ) return;
		characterRows.sort( ( a, b ) => b.depth - a.depth || a.order - b.order );
		for ( const row of characterRows ) {
			quads.push( row.quad! );
			row.quad = null;
		}
		characterRows.length = 0;
	}

	/*
	================
	addCharacter
	================
	*/
	function addCharacter( q: UiQuad ) {
		const slot = slotOf.get( q.characterAnchor! );
		if ( slot === undefined || stamps[slot] !== frame ) return;
		const row = rows[order] ??= { depth: 0, order: 0, quad: null };
		row.depth = depths[slot]!;
		row.order = order++;
		row.quad = place( q, slot );
		characterRows.push( row );
	}

	/*
	================
	addQuad

	A scene quad in place: a character's board joins the sorted run, a
	world quad takes its anchor's row, anything else stays as it is.
	================
	*/
	function addQuad( q: UiQuad, world: World | undefined ) {
		if ( q.characterAnchor !== undefined ) return addCharacter( q );
		flushCharacters();
		if ( !q.worldAnchor ) return void quads.push( q );
		if ( world ) quads.push( place( q, worldSlot( q.worldAnchor, world.origin ) ) );
	}

	/*
	================
	addHit

	The impact and its immutable layout own separate slots. Two hits
	can share a target or even its point while their fade clocks differ.
	Resolve both slots before writing since either may grow the table.
	================
	*/
	function addHit( hit: DamageText, now: number, scene: UiScene, origin: number ) {
		const alpha = damageTextAlpha( hit, now );
		if ( !alpha ) return;
		const { width, height } = scene;
		let layout = hits.get( hit );
		if ( !layout || layout.width !== width || layout.height !== height ) {
			layout = { width, height, quads: damageGlyphs( hit, width, height ) };
			hits.set( hit, layout );
		}
		const point = take( hit ), animation = take( layout );
		const [x, z] = regionRelativeXZ( origin, hit.anchor );
		const table = anchors.table, at = point * ANCHOR_FLOATS, motion = animation * ANCHOR_FLOATS;
		table[at] = x;
		table[at + 1] = hit.anchor.y;
		table[at + 2] = z;
		table[at + ANCHOR_MODE] = ANCHOR_DAMAGE + animation;
		table[motion] = damageTextRise( hit, now ) * height / DAMAGE_REFERENCE_HEIGHT;
		table[motion + 1] = alpha;
		table[motion + ANCHOR_MODE] = ANCHOR_HIDDEN;
		for ( let i = 0; i < layout.quads.length; i++ ) quads.push( place( layout.quads[i]!, point ) );
	}

	/*
	================
	sameScene

	Whether the frame's quads are the previous scene's, quad for quad.
	================
	*/
	function sameScene( scene: UiScene ): boolean {
		const previous = lastScene?.quads;
		if ( scene !== lastSource || !previous || previous.length !== quads.length ) return false;
		for ( let i = 0; i < quads.length; i++ ) if ( quads[i] !== previous[i] ) return false;
		return true;
	}

	return {
		/*
		================
		project

		The scene with its anchored quads bound to anchor rows. Damage
		follows the labels it covers. Without a world the hits and
		the scene's world-anchored quads are dropped.
		================
		*/
		project(
			scene: UiScene,
			points: LabelPoints,
			world: World | undefined,
			live: readonly DamageText[],
			now: number
		): UiScene {
			// A frame that threw part way leaves nothing behind.
			quads.length = 0;
			characterRows.length = 0;
			frame++;
			order = 0;
			anchors.matrix = world?.matrix ?? identity;
			placeCharacters( points );
			for ( const q of scene.quads ) addQuad( q, world );
			flushCharacters();
			if ( world ) { for ( const hit of live ) addHit( hit, now, scene, world.origin ); }
			slotOf.forEach( release );
			anchorOrigin = world?.origin ?? NaN;
			if ( sameScene( scene ) ) return lastScene!;
			lastSource = scene;
			lastScene = { ...scene, quads };
			quads = [];
			return lastScene;
		},
		/*
		================
		anchors

		The rows and view the last projection's labels name.
		================
		*/
		anchors: (): UiAnchors => anchors
	};
}
