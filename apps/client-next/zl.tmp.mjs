import "./tests/helpers/native-source-loader.mjs";
import { decodePublishedEffect } from "./tests/helpers/effect-programs.mjs";
const S = "./src/engine/foundation/animation/";
const { createParticleGraphPlan } = await import( S + "particle-graph-plan.ts" );
const { createParticleGraph, SLOT_ALIVE } = await import( S + "particle-graph-slots.ts" );
const { advanceParticleGraph } = await import( S + "particle-graph.ts" );
const { particleRandomTable } = await import( S + "particle-program.ts" );
const root = process.argv[2], table = particleRandomTable(), maxTicks = Number( process.argv[3] );
for ( const path of process.argv.slice( 4 ) ) {
	const model = decodePublishedEffect( path, root ).model, graph = model.particleGraph;
	const plan = createParticleGraphPlan( graph, model.primitives ), h = createParticleGraph( graph, 0, plan );
	const m = new Float32Array( 16 ); m[0] = m[5] = m[10] = m[15] = 1;
	console.log( path.split( "/" ).pop(), `emitters=${graph.length} slots=${h.flags.length} horizon=${plan.horizon}` );
	let t = performance.now();
	for ( let tick = 0; tick <= Math.min( plan.horizon + 2, maxTicks ); tick++ ) {
		advanceParticleGraph( h, graph, tick / 20, m, table );
		if ( tick % 100 === 0 || tick === plan.horizon + 2 ) {
			let alive = 0; for ( let s = 1; s < h.flags.length; s++ ) if ( h.flags[s] & SLOT_ALIVE ) alive++;
			console.log( `  tick ${tick} alive=${alive} ${((performance.now() - t) / 100).toFixed( 2 )} ms/tick` ); t = performance.now();
		}
	}
}
