import "./tests/helpers/native-source-loader.mjs";
import { decodePublishedEffect } from "./tests/helpers/effect-programs.mjs";
const S = "./src/engine/foundation/animation/";
const { createParticleGraphPlan } = await import( S + "particle-graph-plan.ts" );
const { createParticleGraph, SLOT_ALIVE, SLOT_OCCUPIED } = await import( S + "particle-graph-slots.ts" );
const { advanceParticleGraph } = await import( S + "particle-graph.ts" );
const { particleRandomTable } = await import( S + "particle-program.ts" );
const root = process.argv[2], table = particleRandomTable();
for ( const path of process.argv.slice( 3 ) ) {
	const model = decodePublishedEffect( path, root ).model, graph = model.particleGraph;
	const plan = createParticleGraphPlan( graph, model.primitives ), h = createParticleGraph( graph, 0, plan );
	const m = new Float32Array( 16 ); m[0] = m[5] = m[10] = m[15] = 1;
	let peak = 0, last = -1, aliveAtEnd = 0;
	const t0 = performance.now();
	for ( let tick = 0; tick <= plan.horizon + 2; tick++ ) {
		advanceParticleGraph( h, graph, tick / 20, m, table );
		let alive = 0;
		for ( let s = 1; s < h.flags.length; s++ ) if ( h.flags[s] & SLOT_ALIVE ) alive++;
		peak = Math.max( peak, alive ); if ( alive ) last = tick; aliveAtEnd = alive;
	}
	console.log( path.split( "/" ).pop(), `emitters=${graph.length} slots=${h.flags.length} horizon=${plan.horizon} ticks (${plan.horizon / 20} s) peakAlive=${peak} lastAliveTick=${last} aliveAfterHorizon=${aliveAtEnd} ${(performance.now() - t0).toFixed( 0 )} ms` );
}
