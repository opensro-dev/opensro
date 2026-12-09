/*
===========================================================================

model-animation.ts - a body's model animation: its installed modifier set
and the modifier keys this frame dispatched

A9ABE0/AB3DB0 install one primary modifier set; ADD670 dispatches keys
from every surviving animation, independently of that primary queue. A
presenter keeps one instance per body (createModelAnimation), as Unreal
keeps one montage instance and advances it in place:

- Its state (ModelAnimationState: the selected set and its revision) is
  one object while the selection holds, replaced only when the revision
  moves. That is what the renderer reads (the material selector, the
  modifier batch key) and what the slot ingest compares, so a steady body
  is clean and nothing is copied for it.
- Its notifies (ModelAnimationNotifies: the sets restarted and the key
  ranges dispatched this step) are the instance's own queue, reset by
  every step as Unreal's proxy resets its NotifyQueue each tick. They are
  events, not state: they never ride the state, the clock table or a
  record, which a later frame still reads (keepShown, carryClock, a
  fading copy). The presenter that stepped the instance hands the queue
  to the emission with its holder (AnimationHolder), and the emission
  consumes it that frame, as UAnimInstance::DispatchQueuedAnimEvents
  consumes the queue PostUpdate handed it.

===========================================================================
*/
import type { AnimationDispatch } from "./animation-dispatch";
import type { AnimationActivation } from "./animation-activation";

// The modifier record kind that names a set (kind-1 rows).
const MODIFIER_SET_KIND = 1;
// A binding's state id is a native 16-bit word.
const MAX_STATE_ID = 65535;
// firstBaseWord4 is a native 32-bit word.
const MAX_BASE_WORD = 0xffffffff;
// The fallback set a state resolves to when its own set is absent.
const DEFAULT_SET = "default";

export interface ModifierSelector {
	readonly set: string;
	readonly state: number;
	readonly override?: boolean;
}

/*
================
ModifierDispatch

One installation's key ranges this step, with the set they fire.
================
*/
export interface ModifierDispatch {
	readonly selector: ModifierSelector;
	readonly ranges: AnimationDispatch["ranges"];
}

/*
================
ModelAnimationNotifies

What one step fired: the sets restarted over themselves and each
installation's dispatched ranges. Valid until the instance steps again:
read only by the frame's emission (AnimationHolder).
================
*/
export interface ModelAnimationNotifies {
	readonly restarted: readonly ModifierSelector[];
	readonly dispatch: readonly ModifierDispatch[];
}

/*
================
ModelAnimationState

The installed set and its revision: one object per revision.
================
*/
export interface ModelAnimationState {
	readonly selected: ModifierSelector | null;
	readonly revision: number;
}

export interface ModelAnimationBinding extends ModifierSelector {
	readonly clip: string;
}

/*
================
modelModifierSets
================
*/
export function modelModifierSets( value: unknown ): readonly ModifierSelector[] {
	if ( value === undefined ) return [];
	if ( !Array.isArray( value ) ) throw Error( "Invalid modifier-set inventory" );
	return value.filter( row => row.kind === MODIFIER_SET_KIND ).map( modifierSet );
}

/*
================
modifierSet
================
*/
function modifierSet( row: {
	stateId: unknown;
	animationSetName: unknown;
	count: unknown;
	firstBaseWord4: unknown;
} ): ModifierSelector {
	if (
		!Number.isInteger( row.stateId ) || typeof row.animationSetName !== "string" ||
		!Number.isInteger( row.count ) || (row.count as number) < 0
	) throw Error( "Invalid modifier-set record" );
	const word = row.firstBaseWord4 as number;
	if ( !Number.isInteger( word ) || word < 0 || word > MAX_BASE_WORD ) {
		throw Error( "Invalid modifier set override" );
	}
	const selector = { set: row.animationSetName, state: row.stateId as number };
	return word ? { ...selector, override: true } : selector;
}

/*
================
modelAnimationBindings
================
*/
export function modelAnimationBindings( value: unknown ): readonly ModelAnimationBinding[] {
	if ( value === undefined ) return [];
	if ( !Array.isArray( value ) ) throw Error( "Invalid model animation bindings" );
	return value.flatMap( row => {
		if (
			!row || typeof row.set !== "string" || !Number.isInteger( row.stateId ) || row.stateId < 0 ||
			row.stateId > MAX_STATE_ID || row.clip !== null && typeof row.clip !== "string"
		) throw Error( "Invalid model animation binding" );
		return row.clip === null ? [] : [ { set: row.set, state: row.stateId, clip: row.clip } ];
	} );
}

/*
================
resolveSelector

The set a clip fires: its binding's set, else that state's default set.
================
*/
function resolveSelector(
	clip: string,
	bindings: readonly ModelAnimationBinding[],
	sets: readonly ModifierSelector[]
): ModifierSelector | null {
	let binding: ModelAnimationBinding | undefined;
	for ( let i = 0; i < bindings.length && !binding; i++ ) if ( bindings[i]!.clip === clip ) binding = bindings[i];
	if ( !binding ) return null;
	let fallback: ModifierSelector | null = null;
	for ( let i = 0; i < sets.length; i++ ) {
		const set = sets[i]!;
		if ( set.state !== binding.state ) continue;
		if ( set.set === binding.set ) return set;
		if ( set.set === DEFAULT_SET && !fallback ) fallback = set;
	}
	return fallback;
}

/*
================
installedFirst

The order new installations take at one step: by start, and at a common
start the event lane is installed over locomotion; outgoing layers
follow it.
================
*/
function installedFirst( a: AnimationDispatch, b: AnimationDispatch ): number {
	return a.activation.started - b.activation.started ||
		(a.layer.lane === b.layer.lane ? 0 : a.layer.lane === "timed" ? -1 : 1);
}

/*
================
createModelAnimation

One body's model animation instance. step allocates nothing while the
selection holds: its sets, queue arrays and dispatch rows are reused.
================
*/
export function createModelAnimation() {
	let bound: readonly ModelAnimationBinding[] | undefined;
	// The installations the last step saw, and the step's own, in turn.
	let known = new Set<AnimationActivation>(), seen = new Set<AnimationActivation>();
	let current: AnimationActivation | undefined;
	const added: AnimationDispatch[] = [];
	const restarted: ModifierSelector[] = [];
	const dispatch: { selector: ModifierSelector; ranges: AnimationDispatch["ranges"]; }[] = [];
	const notifies: ModelAnimationNotifies = { restarted, dispatch };
	let state: ModelAnimationState = { selected: null, revision: 0 };
	/*
	================
	select

	A new revision installing selected.
	================
	*/
	function select( selected: ModifierSelector | null ) {
		state = { selected, revision: state.revision + 1 };
	}
	/*
	================
	install

	The step's new installations, in install order: each replaces the
	primary set, and one replacing its own set restarts it.
	================
	*/
	function install(
		rows: readonly AnimationDispatch[],
		bindings: readonly ModelAnimationBinding[],
		sets: readonly ModifierSelector[]
	) {
		added.length = 0;
		for ( let i = 0; i < rows.length; i++ ) if ( !known.has( rows[i]!.activation ) ) added.push( rows[i]! );
		added.sort( installedFirst );
		if ( !added.length && current && !seen.has( current ) ) {
			current = undefined;
			select( null );
		}
		for ( let i = 0; i < added.length; i++ ) {
			const row = added[i]!,
				replacement = resolveSelector( row.layer.clip, bindings, sets ),
				selected = state.selected;
			if ( selected && replacement && selected.set === replacement.set && selected.state === replacement.state ) {
				restarted.push( selected );
			}
			current = row.activation;
			select( replacement );
		}
		added.length = 0;
	}
	/*
	================
	queueDispatch

	Each installation's ranges with the set they fire, into the queue's
	reused rows.
	================
	*/
	function queueDispatch(
		rows: readonly AnimationDispatch[],
		bindings: readonly ModelAnimationBinding[],
		sets: readonly ModifierSelector[]
	) {
		let length = 0;
		for ( let i = 0; i < rows.length; i++ ) {
			const selector = resolveSelector( rows[i]!.layer.clip, bindings, sets );
			if ( !selector ) continue;
			const row = dispatch[length] ??= { selector, ranges: rows[i]!.ranges };
			row.selector = selector;
			row.ranges = rows[i]!.ranges;
			length++;
		}
		dispatch.length = length;
	}
	return {
		/*
		================
		step

		Advance the instance by this frame's dispatch rows and return its
		state (the same object while the selection holds); notifies holds
		this step's events.
		================
		*/
		step(
			rows: readonly AnimationDispatch[],
			bindings: readonly ModelAnimationBinding[],
			sets: readonly ModifierSelector[]
		): ModelAnimationState {
			if ( bound !== bindings ) {
				known.clear();
				current = undefined;
				select( null );
				bound = bindings;
			}
			restarted.length = 0;
			seen.clear();
			for ( let i = 0; i < rows.length; i++ ) seen.add( rows[i]!.activation );
			install( rows, bindings, sets );
			queueDispatch( rows, bindings, sets );
			const last = known;
			known = seen;
			seen = last;
			return state;
		},
		/*
		================
		reset
		================
		*/
		reset() {
			bound = undefined;
			known.clear();
			current = undefined;
			restarted.length = 0;
			dispatch.length = 0;
			state = { selected: null, revision: 0 };
		},
		// The step's events, the instance's own queue (ModelAnimationNotifies).
		notifies
	};
}
