/*
===========================================================================

graph-clocks.mjs - a ParticleGraphs fake that records each instance's clock

Particle graphs tick on the GPU (device/particle-graphs.ts): the renderer
steps each instance and publishes its graph time once a frame, and a
retained stream's rows name the instances they draw. A test reads what a
drawn row would show from the clock its instance published: for a graph
whose particle moves one unit a tick, its position is its clock in ticks.

===========================================================================
*/

// The native particle tick rate (particle-streams.ts PARTICLE_TICKS_PER_SECOND).
const TICKS_PER_SECOND = 20;
// A retained row naming no instance (particle-records.ts NO_GPU_ROW).
const NO_INSTANCE = -1;

/*
================
createGraphClocks

graphs is the device's ParticleGraphs; ticks( stream ) is, for every row
of a retained stream that names a live instance, that instance's last
published clock in ticks (graph time and tick fraction together); steps
is every step taken, { id, last, target }, and created and released count
the instances made and let go.
================
*/
export function createGraphClocks() {
	const times = new Map(), steps = [];
	let next = 0, views = 0, released = 0;
	const graphs = {
		create() {
			return next++;
		},
		step( id, step ) {
			steps.push( { id, last: step.last, target: step.target } );
		},
		release( id ) {
			released++;
			times.delete( id );
		},
		publish( id, time ) {
			times.set( id, time );
		},
		claimView() {
			return views++;
		},
		releaseView() {},
		view() {},
		slot( id ) {
			return id;
		},
		generation() {
			return 0;
		},
		ribbon() {}
	};
	return {
		graphs,
		steps,
		created: () => next,
		released: () => released,
		/*
		================
		ticks
		================
		*/
		ticks( stream ) {
			const clocks = [];
			for ( const id of stream.graphRows?.instances ?? [] ) {
				if ( id === NO_INSTANCE || !times.has( id ) ) continue;
				clocks.push( times.get( id ) * TICKS_PER_SECOND );
			}
			return clocks;
		}
	};
}
