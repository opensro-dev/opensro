/*
===========================================================================

memoryBudget.test.mjs - the check's memory budget and weighted admission

The budget comes from the cgroup cap when one is set (the machine a
check runs on may be capped far below the host's RAM, #4998), else
the machine's memory, with SRO_CHECK_MEMORY_MB as the explicit
override. The scheduler admits work only while the running weights
fit the budget, so a capped run serializes the heavy gates instead
of letting the kernel kill them.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";

import { cgroupMemoryLimitMB, memoryBudgetMB, scheduleWeighted } from "../../lib/memoryBudget.mjs";

/*
================
cgroup v2: a numeric limit is the cap, "max" is none
================
*/
test("cgroup v2: a numeric limit is the cap, 'max' is none", () => {
	const read = text => path => {
		if ( path.endsWith( "memory.max" ) ) return text;
		throw new Error( "absent" );
	};
	assert.equal( cgroupMemoryLimitMB( read( String( 14 * 1024 ** 3 ) ) ), 14 * 1024 );
	assert.equal( cgroupMemoryLimitMB( read( "max" ) ), null );
});

/*
================
cgroup v1: the unlimited sentinel is no cap
================
*/
test("cgroup v1: the unlimited sentinel is no cap", () => {
	const read = text => path => {
		if ( path.endsWith( "memory.limit_in_bytes" ) ) return text;
		throw new Error( "absent" );
	};
	assert.equal( cgroupMemoryLimitMB( read( String( 8 * 1024 ** 3 ) ) ), 8 * 1024 );
	assert.equal( cgroupMemoryLimitMB( read( "9223372036854771712" ) ), null );
});

/*
================
the budget prefers the override, then the cap, then the machine
================
*/
test("the budget prefers the override, then the cap, then the machine", () => {
	assert.equal( memoryBudgetMB( { SRO_CHECK_MEMORY_MB: "2048" }, { totalMB: 65536, cgroupMB: 14336 } ), 2048 );
	assert.equal( memoryBudgetMB( {}, { totalMB: 65536, cgroupMB: 14336 } ), 14336 );
	assert.equal( memoryBudgetMB( {}, { totalMB: 65536, cgroupMB: null } ), 65536 );
	// A cap above the machine's memory holds nothing.
	assert.equal( memoryBudgetMB( {}, { totalMB: 16384, cgroupMB: 65536 } ), 16384 );
	assert.throws(
		() => memoryBudgetMB( { SRO_CHECK_MEMORY_MB: "0" }, { totalMB: 1, cgroupMB: null } ),
		/positive integer/
	);
});

/*
================
deferred tasks

Tasks the test finishes by hand, recording the peak running weight.
================
*/
function deferredTasks( weights, peaks ) {
	let runningWeight = 0;
	return weights.map( ( weightMB, index ) => ({
		weightMB,
		start: () =>
			new Promise( resolve => {
				runningWeight += weightMB;
				peaks.push( runningWeight );
				setImmediate( () => {
					runningWeight -= weightMB;
					resolve( index );
				} );
			} )
	}) );
}

/*
================
the scheduler keeps the running weight within the budget
================
*/
test("the scheduler keeps the running weight within the budget", async () => {
	const peaks = [];
	const results = await scheduleWeighted( deferredTasks( [ 600, 600, 600 ], peaks ), {
		budgetMB: 1024,
		maxConcurrent: 8
	} );
	assert.deepEqual( results, [ 0, 1, 2 ] );
	assert.ok( Math.max( ...peaks ) <= 1024, peaks.join( "," ) );
});

/*
================
an item heavier than the budget runs alone, never stalls
================
*/
test("an item heavier than the budget runs alone, never stalls", async () => {
	const peaks = [];
	const results = await scheduleWeighted( deferredTasks( [ 5000, 100 ], peaks ), {
		budgetMB: 1024,
		maxConcurrent: 8
	} );
	assert.deepEqual( results, [ 0, 1 ] );
	// The peak is the heavy item alone: the light one waited for it.
	assert.equal( Math.max( ...peaks ), 5000 );
});

/*
================
the job count caps admission even when the budget has room
================
*/
test("the job count caps admission even when the budget has room", async () => {
	let inFlight = 0, peak = 0;
	const tasks = Array.from( { length: 5 }, ( _, index ) => ({
		weightMB: 1,
		start: () =>
			new Promise( resolve => {
				inFlight += 1;
				peak = Math.max( peak, inFlight );
				setImmediate( () => {
					inFlight -= 1;
					resolve( index );
				} );
			} )
	}) );
	const results = await scheduleWeighted( tasks, { budgetMB: 1 << 20, maxConcurrent: 2 } );
	assert.deepEqual( results, [ 0, 1, 2, 3, 4 ] );
	assert.equal( peak, 2 );
});
