/*
===========================================================================

particle-draws.ts - a batch's particle primitives

One draw per emitted primitive, holding every row's particle stream
(particle-streams.ts). A graph primitive's stream is retained: the GPU
simulates it (particle-graph), and a row is written only when its history
or opacity changes. Any other emitted primitive writes each row's state
every frame it is built, ticked on the GPU when its program fits the pass
and on the CPU otherwise.

The draw itself is made once, at the stream's first frame, through the
mesh owner's upload (mesh-draws.ts), so particles share its material
policy.

===========================================================================
*/
import {
	beginParticleFrame,
	createParticleRow,
	endParticleFrame,
	gpuParticlePrimitive,
	hideRetiredRows,
	hideRow,
	NO_GPU_ROW,
	retainedRowChanged,
	setTickMode,
	writeParticleRow,
	writeRetainedRow,
	type ParticleStream,
	type RetainedLook
} from "./particle-streams";
import { particleTintWord } from "@/engine/foundation/animation/particle-records";
import type { GeometryDraw } from "../internal/gpu-contract";
import type { CharacterEmitters } from "./character-emitters";
import type { CharacterModifiers } from "./character-modifiers";
import type { CharacterPoses } from "./character-poses";
import type { GroupFrame, PrepareFrame } from "./character-types";
import type { GpuSockets } from "./gpu-sockets";
import type { RenderHooks } from "./render-hooks";
import type { MeshDraws } from "./mesh-draws";

// An instance matrix's floats: a particle stream's draw holds one per slot.
const MATRIX_FLOATS = 16;
// An unfaded row's opacity.
const OPAQUE = 1;

/*
================
ParticleDrawPorts

The owners a particle draw reads: the rows' poses and emitter histories,
the GPU sockets that follow attached rows, and the mesh owner's upload for the draw itself.
================
*/
export type ParticleDrawPorts = {
	poses: CharacterPoses;
	emitters: CharacterEmitters;
	sockets: GpuSockets;
	hooks: RenderHooks;
	modifiers: CharacterModifiers;
	mesh: MeshDraws;
};

/*
================
createParticleDraws
================
*/
export function createParticleDraws( ports: ParticleDrawPorts ) {
	const { poses, emitters, sockets, hooks, modifiers, mesh } = ports;
	// One actor's inputs to its particle streams, refilled per actor.
	const particleRow = createParticleRow();
	// A retained row's opacity and tint, refilled per row.
	const retainedLook: RetainedLook = { opacity: OPAQUE, tint: 0 };

	/*
	================
	countStream

	The frame probe's particle counts for a presented stream of rows.
	================
	*/
	function countStream( particles: ParticleStream, rows: number ) {
		const probe = hooks.probe();
		probe?.characterCount( "particles", particles.live );
		if ( particles.gpuTicks ) probe?.characterCount( "particles-gpu-ticks", particles.live );
		if ( particles.overflow ) probe?.characterCount( "particle-overflow", particles.overflow * rows );
	}

	/*
	================
	presentParticleStream

	The primitive's draw, made at its first frame, presented with its
	stream this frame, and the frame probe's counts.
	================
	*/
	function presentParticleStream( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
		const { rows, batch } = group, particles = batch.particles[p]!;
		let draw = batch.draws[p];
		if ( !draw ) {
			const instances = new Float32Array( particles.rows * particles.slots * MATRIX_FLOATS );
			draw = batch.draws[p] = mesh.upload( frame, group, p, instances );
		} else if ( frame.preview ) frame.geometry.updateTransform( draw, frame.view! );
		frame.geometry.presentParticles( draw, particles );
		endParticleFrame( particles );
		countStream( particles, rows.length );
		modifiers.updateModifiers( frame.geometry, group, draw, p, true );
		return draw;
	}

	/*
	================
	drawRetainedParticles

	A graph primitive's retained stream (particle-streams.ts
	writeRetainedRow): a row is written only when another history takes it
	or its opacity moves. Its graph's time, tick fraction and holder
	follow reach the pass through the graph frame the simulation publishes
	(character-emitters.ts advanceGraphEmitter), so a steady frame writes
	no row and the device uploads none.
	================
	*/
	function drawRetainedParticles( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
		const { rows, batch } = group, particles = batch.particles[p]!;
		hideRetiredRows( particles, rows.length );
		for ( let i = 0; i < rows.length; i++ ) {
			const actor = rows[i]!, history = emitters.history( actor.gid )!;
			retainedLook.opacity = group.fading ? frame.opacity( actor ) : OPAQUE;
			retainedLook.tint = particleTintWord( actor.particleTint );
			// No graph instance (the device runs no particle graphs): the
			// row has nothing to draw, and no CPU graph stands in.
			if ( !history.graph ) {
				hideRow( particles, i );
				continue;
			}
			if ( retainedRowChanged( particles, i, history, retainedLook ) ) {
				writeRetainedRow( particles, i, history, retainedLook );
			}
		}
		particles.live = rows.length * particles.slots;
		const draw = presentParticleStream( frame, group, p );
		particles.rowsChanged = false;
		return draw;
	}

	/*
	================
	drawEmittedParticles

	An emitted primitive's particle stream for every row. Ticks stay native
	(20 Hz) and the GPU pass draws them at the display rate
	(particle-streams.ts).
	================
	*/
	function drawEmittedParticles( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
		const { rows, batch } = group, particles = batch.particles[p]!;
		const ticks = gpuParticlePrimitive( group.model, group.model.primitives[p]! );
		setTickMode( particles, ticks && !!frame.geometry.particleTicks?.() );
		beginParticleFrame( particles, frame.view, rows.length );
		particleRow.origin = frame.origin;
		// This frame's GPU transforms: an attached actor's composed world is its
		// follow, the GPU skin palette its emitter bone (ParticleGpuRows).
		const gpuRows = particles.gpuRows!, paletteStreams = batch.streams;
		gpuRows.channel = sockets.channel();
		gpuRows.palette = paletteStreams?.streams[p]?.data ?? null;
		for ( let i = 0; i < rows.length; i++ ) {
			const actor = rows[i]!, pose = poses.current( actor.gid )!.pose;
			const history = emitters.history( actor.gid )!;
			particleRow.transform = frame.transforms.get( actor.gid );
			particleRow.actor = actor;
			particleRow.history = history;
			particleRow.pose = pose;
			particleRow.follow = gpuRows.channel ? sockets.jobOf( actor, frame.transforms ) : NO_GPU_ROW;
			particleRow.gpuPalette = paletteStreams ? paletteStreams.gpuMatrix( p, pose ) : NO_GPU_ROW;
			particleRow.opacity = group.fading ? frame.opacity( actor ) : OPAQUE;
			writeParticleRow( particles, i, particleRow, emitters.random );
		}
		return presentParticleStream( frame, group, p );
	}

	return {
		/*
		================
		reuseGroup

		Every primitive in a pure graph batch is built from the same
		ordered set of (history, instance, opacity) rows. Compare once,
		then keep all streams live. If any stream has left the device,
		the full path can present the others again in the same frame.
		================
		*/
		reuseGroup( frame: PrepareFrame, group: GroupFrame ): boolean {
			const { rows, batch } = group, retain = frame.geometry.retainParticleDraw;
			if ( !retain || frame.preview || batch.draws.length !== batch.particles.length ) return false;
			const first = batch.particles[0]!;
			if ( first.live !== rows.length * first.slots ) return false;
			for ( let i = 0; i < rows.length; i++ ) {
				const actor = rows[i]!, history = emitters.history( actor.gid );
				retainedLook.opacity = group.fading ? frame.opacity( actor ) : OPAQUE;
				retainedLook.tint = particleTintWord( actor.particleTint );
				if ( !history?.graph || retainedRowChanged( first, i, history, retainedLook ) ) return false;
			}
			for ( let p = 0; p < batch.draws.length; p++ ) {
				if ( !retain( batch.draws[p]! ) ) return false;
			}
			const probe = hooks.probe();
			probe?.characterCount( "graph-draws-retained", batch.draws.length );
			for ( let p = 0; p < batch.draws.length; p++ ) {
				const draw = batch.draws[p]!;
				if ( probe ) countStream( batch.particles[p]!, rows.length );
				modifiers.updateModifiers( frame.geometry, group, draw, p, true );
				frame.output.push( draw );
			}
			return true;
		},
		/*
		================
		drawParticles

		Primitive p's particle draw: the retained graph stream or the
		emitted one.
		================
		*/
		drawParticles( frame: PrepareFrame, group: GroupFrame, p: number ): GeometryDraw {
			if ( group.batch.particles[p]!.retained ) return drawRetainedParticles( frame, group, p );
			return drawEmittedParticles( frame, group, p );
		}
	};
}

export type ParticleDraws = ReturnType<typeof createParticleDraws>;
