/*
===========================================================================

flow-solver.mjs - the execution graph's value-flow fixed point

Inclusion-based value flow over the facts every file contributes
(facts.mjs): each slot holds the set of values that may reach it, and a
constraint from -> to says every value of from is a value of to.
Function values, returned objects, aliases and parent-issued callbacks
propagate to a fixed point. It is conservative: branches are unioned,
never assumed unreachable to make a gate pass.

Every rule is a monotone set union, so a worklist that propagates only
the slots whose values grew reaches the same least fixed point as
re-merging every constraint each pass (which this replaced: it spent most
of the analysis re-merging unchanged sets). Three rules fire on a value
reaching a slot, once per value and slot:

- an object reaching a property read or write's object slot links the
  property's value with the object's property slot;
- a Map reaching a get or set's receiver links the call with the Map's
  values slot;
- a function reaching a call's callee binds the call: its arguments flow
  into the function's parameters and its return into the call.

flow.mjs assembles the program from the facts and reads the solution.

===========================================================================
*/

// The value prefixes facts.mjs writes: a function, an object, a property
// slot and a function's return slot.
export const FUNCTION_VALUE = "F:";
const OBJECT_VALUE = "O:";
const PROPERTY_SLOT = "P:";
const RETURN_SLOT = "R:";
// The property slot holding every value a Map's set stored.
const MAP_VALUES = "[[MapValues]]";
// The worklist drops its processed head past this many keys, once they
// are more than half of it.
const QUEUE_COMPACT_AFTER = 4096;
// The Map members whose calls link a Map's values.
const MAP_SET = "set";
const MAP_GET = "get";
// A Map set's value argument.
const MAP_SET_VALUE = 1;

const EMPTY = new Set();

/*
================
propertyKey

The slot of property name on the object objectKey.
================
*/
function propertyKey( objectKey, name ) {
	return `${PROPERTY_SLOT}${objectKey}#${name}`;
}

/*
================
indexRow

row appended to table's rows under key.
================
*/
function indexRow( table, key, row ) {
	const rows = table.get( key );
	if ( rows ) rows.push( row );
	else table.set( key, [ row ] );
}

/*
================
addAll

source's values added to target; whether target grew.
================
*/
function addAll( source, target ) {
	let grew = false;
	for ( const value of source ) {
		if ( target.has( value ) ) continue;
		target.add( value );
		grew = true;
	}
	return grew;
}

/*
================
createSolver

A solver over program (flow.mjs loadProgram): its object and Map
allocation keys, each function's parameter slots, and its property
accesses and calls, which the rules index by the slot they watch.
================
*/
export function createSolver( program ) {
	const { objects, maps, parameters } = program;
	// Each slot's values, each slot's constraint successors, and the values
	// whose rules have fired at each slot.
	const values = new Map(), successors = new Map(), handled = new Map();
	const queue = [], queued = new Set();
	// The rules' watch lists: property accesses by object slot, Map calls by
	// receiver slot, calls by callee slot.
	const reads = new Map(), mapCalls = new Map(), callees = new Map();
	for ( const p of program.properties ) indexRow( reads, p.object, p );
	for ( const c of program.calls ) {
		if ( c.receiver ) indexRow( mapCalls, c.receiver, c );
		indexRow( callees, c.expr, c );
	}

	/*
	================
	slot

	key's value set, made empty when it has none.
	================
	*/
	function slot( key ) {
		let set = values.get( key );
		if ( !set ) values.set( key, set = new Set() );
		return set;
	}

	/*
	================
	enqueue
	================
	*/
	function enqueue( key ) {
		if ( queued.has( key ) ) return;
		queued.add( key );
		queue.push( key );
	}

	/*
	================
	flow

	The constraint from -> to: from's values now, and every value it gains
	later (propagate).
	================
	*/
	function flow( from, to ) {
		const source = slot( from ), target = slot( to );
		let next = successors.get( from );
		if ( !next ) successors.set( from, next = new Set() );
		if ( next.has( to ) ) return;
		next.add( to );
		if ( addAll( source, target ) ) enqueue( to );
	}

	/*
	================
	linkProperties

	object reached the object slot key: its accesses there link with the
	object's property slots.
	================
	*/
	function linkProperties( key, object ) {
		for ( const p of reads.get( key ) ?? [] ) {
			if ( p.write ) flow( p.value, propertyKey( object, p.name ) );
			else flow( propertyKey( object, p.name ), p.value );
		}
	}

	/*
	================
	linkMapCall

	A Map call c whose receiver slot key holds the Map object: a set stores
	its value in the Map's values and returns the Map, a get returns them.
	================
	*/
	function linkMapCall( key, object, c ) {
		const stored = propertyKey( object, MAP_VALUES );
		if ( c.member === MAP_SET && c.args[MAP_SET_VALUE] ) {
			flow( c.args[MAP_SET_VALUE], stored );
			flow( key, c.node );
		}
		if ( c.member === MAP_GET ) flow( stored, c.node );
	}

	/*
	================
	reachObject

	The object allocation object reached slot key.
	================
	*/
	function reachObject( key, object ) {
		if ( objects.has( object ) ) linkProperties( key, object );
		if ( !maps.has( object ) ) return;
		for ( const c of mapCalls.get( key ) ?? [] ) linkMapCall( key, object, c );
	}

	/*
	================
	bindCall

	Call c may call function id: its return flows into the call, its
	arguments into id's parameters.
	================
	*/
	function bindCall( c, id, params ) {
		c.targets.add( id );
		flow( `${RETURN_SLOT}${id}`, c.node );
		for ( let i = 0; i < c.args.length; i++ ) {
			if ( params[i] ) flow( c.args[i], params[i] );
		}
	}

	/*
	================
	reachFunction

	The function id reached slot key: every call through key binds it.
	================
	*/
	function reachFunction( key, id ) {
		const params = parameters.get( id );
		if ( !params ) return;
		for ( const c of callees.get( key ) ?? [] ) bindCall( c, id, params );
	}

	/*
	================
	reach

	value reached slot key for the first time: the rule its kind names.
	================
	*/
	function reach( key, value ) {
		if ( value.startsWith( OBJECT_VALUE ) ) reachObject( key, value.slice( OBJECT_VALUE.length ) );
		if ( value.startsWith( FUNCTION_VALUE ) ) reachFunction( key, value.slice( FUNCTION_VALUE.length ) );
	}

	/*
	================
	propagate

	key's values grew: its successors take them, and its new values fire
	their rules. A rule may add to key's own values while they are walked;
	the walk reaches those too.
	================
	*/
	function propagate( key ) {
		const current = values.get( key );
		for ( const to of successors.get( key ) ?? EMPTY ) {
			if ( addAll( current, values.get( to ) ) ) enqueue( to );
		}
		let done = handled.get( key );
		if ( !done ) handled.set( key, done = new Set() );
		for ( const value of current ) {
			if ( done.has( value ) ) continue;
			done.add( value );
			reach( key, value );
		}
	}

	return {
		/*
		================
		put

		value is a value of slot key from the start.
		================
		*/
		put( key, value ) {
			slot( key ).add( value );
		},
		/*
		================
		solve

		constraints laid, then the worklist run until no slot grows.
		================
		*/
		solve( constraints ) {
			for ( const [from, to] of constraints ) flow( from, to );
			for ( const [key, set] of values ) {
				if ( set.size ) enqueue( key );
			}
			let head = 0;
			while ( head < queue.length ) {
				const key = queue[head++];
				queued.delete( key );
				propagate( key );
				if ( head <= QUEUE_COMPACT_AFTER || head * 2 <= queue.length ) continue;
				queue.splice( 0, head );
				head = 0;
			}
		},
		valuesOf: key => values.get( key ) ?? EMPTY
	};
}
