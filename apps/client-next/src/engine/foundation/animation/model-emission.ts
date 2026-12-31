/*
===========================================================================

model-emission.ts - ambient particle emitters carried by a model resource

A BSR's ambient modifier set names .efp programs bound to its bones. This
module selects that set, owns each holder's emitter identities and clocks,
and is the one place that turns a model particle into a renderer
attachment, so every producer (equipment, drops, skill-stage meshes) draws
the same 'bsr' particle transform.

===========================================================================
*/
import { ambientModelParticles, type ModelParticle } from "./model-particles";
import type { CharacterActor } from "@/engine/contracts/character";
import { actorClock, createTimeEntries, type FrameClocks } from "./actor-clock";
import { effectProgramModel } from "@/engine/foundation/assets/effect-programs";

/*
================
modelAmbientParticles

Ambient is a native modifier-set selector, not a filter on effect filenames.
Named and animation sets remain in the manifest for their separate producers.
================
*/
export function modelAmbientParticles( value: unknown ): readonly ModelParticle[] {
	if ( value === undefined ) return [];
	if ( !Array.isArray( value ) ) throw Error( "Invalid model modifier sets" );
	for ( let rowIndex = 0, rowList = value; rowIndex < rowList.length; rowIndex++ ) {
		const row = rowList[rowIndex];
		if (
			!row || ![ 0, 1, 2 ].includes( row.kind ) || !Number.isInteger( row.stateId ) ||
			typeof row.animationSetName !== "string" || !Array.isArray( row.entries )
		) throw Error( "Invalid model modifier selector" );
	}
	return ambientModelParticles( value.filter( row => row.kind === 2 ) );
}

/*
================
modelParticleAttachment

The attachment of one model particle on its holder: the BSR particle
transform (bsrParticleAttachment) with the holder's model scale and the
particle's authored rotation override.
================
*/
export function modelParticleAttachment(
	holder: number,
	particle: ModelParticle,
	modelScale: number
): NonNullable<CharacterActor["attachment"]> {
	return {
		gid: holder,
		bone: particle.bone,
		root: particle.root,
		offset: particle.offset,
		basis: "bsr",
		modelScale,
		rotation: particle.rotation,
		worn: true
	};
}

/*
================
createModelEmission

The presentation owner supplies admitted holders. Each emitter identity
lives with that holder/resource, independently of its changing animation
clip. Each emitter's actor is frozen, and its attachment and deferred
descriptor are kept frozen on the row: while its holder's pose object,
dungeon block and level-of-detail test stay the same, its actor differs
from the frame before only in its clock, which is all the renderer then
copies (actor-snapshots.ts).
================
*/
export function createModelEmission( allocate: () => number ) {
	// Each republished actor's one time entry (actor-clock.ts createTimeEntries).
	const timeEntry = createTimeEntries();
	const rows = new Map<
		number,
		{
			model: string;
			scale: number;
			particles: readonly ModelParticle[];
			// Each particle's effect program path, made with the row: the
			// particles are the row's own, so the paths cannot change.
			programs: string[];
			ids: number[];
			started: (number | null)[];
			// Each particle's attachment to its holder, frozen, and the holder
			// it was made for (transfer hands a row to a fading copy).
			holder: number;
			attachments: NonNullable<CharacterActor["attachment"]>[];
			// Each particle's deferred descriptor last published, frozen.
			deferred: (NonNullable<CharacterActor["deferredParticle"]> | undefined)[];
			// Each particle's published actor, kept while the inputs it was
			// built from (holder pose, deferred descriptor, dungeon block)
			// hold: it is pushed again and its time travels in the frame's
			// clock table instead.
			published: ({
				actor: CharacterActor;
				pose: CharacterActor["pose"];
				deferred: NonNullable<CharacterActor["deferredParticle"]>;
				block: CharacterActor["dungeonBlock"];
				attachment: NonNullable<CharacterActor["attachment"]>;
			} | undefined)[];
		}
	>();
	return {
		/*
		================
		transfer
		================
		*/
		transfer( from: number, to: number ): readonly ModelParticle[] {
			const row = rows.get( from );
			if ( !row ) return [];
			rows.delete( from );
			rows.set( to, row );
			return row.particles;
		},
		/*
		================
		step
		================
		*/
		step(
			holders: readonly { actor: CharacterActor; particles: readonly ModelParticle[]; }[],
			seconds: number,
			ready: ( path: string ) => boolean,
			capacity: number,
			lod: ( gid: number ) => number = () => 0,
			clocks?: FrameClocks
		): readonly CharacterActor[] {
			const keep = new Set<number>(), out: CharacterActor[] = [];
			for ( let rowIndex2 = 0, rowList2 = holders; rowIndex2 < rowList2.length; rowIndex2++ ) {
				const { actor, particles } = rowList2[rowIndex2]!;
				if ( !particles.length ) continue;
				keep.add( actor.gid );
				let row = rows.get( actor.gid );
				if ( !row || row.model !== actor.model || row.particles !== particles ) {
					row = {
						model: actor.model,
						scale: actor.scale,
						particles,
						programs: particles.map( particle => effectProgramModel( particle.effectPath ) ),
						ids: particles.map( () => allocate() ),
						started: particles.map( () => null ),
						holder: -1,
						attachments: [],
						deferred: [],
						published: particles.map( () => undefined )
					};
					rows.set( actor.gid, row );
				}
				if ( row.holder !== actor.gid ) {
					const scale = row.scale;
					row.holder = actor.gid;
					row.attachments = particles.map( particle =>
						Object.freeze( modelParticleAttachment( actor.gid, particle, particle.scale ?? scale ) )
					);
				}
				for ( let i = 0; i < particles.length; i++ ) {
					const particle = particles[i]!,
						model = row.programs[i]!;
					if ( out.length >= capacity || !ready( model ) ) continue;
					if ( row.started[i] === null || seconds < row.started[i]! ) row.started[i] = seconds;
					const lodHidden = particle.source !== "equipment" &&
							!!actorClock( actor, clocks ).modelAnimation?.selected?.override ||
						lod( actor.gid ) > Math.fround( .9 );
					let deferred = row.deferred[i];
					if ( deferred?.lodHidden !== lodHidden ) {
						deferred = row.deferred[i] = Object.freeze( { offset: particle.deferred ?? 0, lodHidden } );
					}
					let published = row.published[i];
					if (
						!published || published.pose !== actor.pose || published.deferred !== deferred ||
						published.block !== actor.dungeonBlock || published.attachment !== row.attachments[i]
					) {
						published = row.published[i] = {
							pose: actor.pose,
							deferred,
							block: actor.dungeonBlock,
							attachment: row.attachments[i]!,
							actor: Object.freeze( {
								gid: row.ids[i]!,
								dungeonBlock: actor.dungeonBlock,
								deferredParticle: deferred,
								model,
								pose: actor.pose,
								clip: "effect",
								time: 0,
								loop: particle.loop ?? true,
								scale: 1,
								pickable: false,
								attachment: row.attachments[i]!
							} )
						};
					}
					if ( clocks ) {
						clocks.set( published.actor, timeEntry( published.actor, seconds - row.started[i]!, seconds ) );
						out.push( published.actor );
					} else out.push( { ...published.actor, time: seconds - row.started[i]! } );
				}
			}
			for ( const id of rows.keys() ) if ( !keep.has( id ) ) rows.delete( id );
			return out;
		},
		/*
		================
		reset
		================
		*/
		reset() {
			rows.clear();
		}
	};
}
