/*
===========================================================================

animation-emission.ts - particle emitters keyed to a model's animation events

A BSR's animation modifier sets fire .efp programs at authored clip times.
This module selects those sets, starts an emitter when its trigger falls in
a dispatched range, and keeps a detached tail at its last world matrix when
the animation restarts, so particles already born finish where they were.

===========================================================================
*/
import { animationModelParticles, type ModelParticle } from "./model-particles";
import { modelParticleAttachment } from "./model-emission";
import { radians } from "@/engine/foundation/math/angles";
import type { ModelAnimationNotifies, ModifierSelector } from "./model-animation";
import type { CharacterActor } from "@/engine/contracts/character";
import { actorClock, createTimeEntries, type FrameClocks } from "./actor-clock";
import { effectProgramModel } from "@/engine/foundation/assets/effect-programs";
/*
================
AnimationHolder

An actor whose model animation fires particle sets this frame, with the
events its instance's step queued (model-animation.ts notifies): the
presenter that stepped the instance hands them over, and the emission
consumes them in the same frame. An actor whose instance did not step
holds no notifies.
================
*/
export interface AnimationHolder {
	// The frame's published actor (finalize points it at the last copy).
	actor: CharacterActor;
	readonly sets: readonly AnimationParticleSet[];
	readonly notifies?: ModelAnimationNotifies;
}

export interface AnimationParticleSet extends ModifierSelector {
	readonly particles: readonly ModelParticle[];
	readonly override: boolean;
	readonly flags: number;
}
/*
================
modelAnimationParticles

The animation-keyed modifier sets of one model resource.
================
*/
export function modelAnimationParticles( value: unknown ): readonly AnimationParticleSet[] {
	if ( value === undefined ) return [];
	if ( !Array.isArray( value ) ) throw Error( "Invalid animation particle sets" );
	return value.filter( row => row.kind === 1 ).map( row => {
		if (
			typeof row.animationSetName !== "string" || !Number.isInteger( row.stateId ) ||
			!Array.isArray( row.baseWords ) || row.baseWords.length !== 6
		) throw Error( "Invalid animation particle selector" );
		return {
			set: row.animationSetName,
			state: row.stateId,
			override: row.baseWords[4] !== 0,
			flags: row.baseWords[2],
			particles: animationModelParticles( [ row ] )
		};
	} );
}
/*
================
matches
================
*/
function matches( a: ModifierSelector | null | undefined, b: ModifierSelector ): boolean {
	return !!a && a.set === b.set && a.state === b.state;
}
/*
================
createAnimationEmission

One wrapper per authored entry, shared by repeat installations of its BAN.
Keys use [from,to); inactive queues retain their wrappers and instances.
================
*/
export function createAnimationEmission( allocate: () => number ) {
	// Each republished actor's one time entry (actor-clock.ts createTimeEntries).
	const timeEntry = createTimeEntries();
	type Instance = {
		actor: CharacterActor;
		started: number;
		owner: number;
		ownerModel: string;
		born?: { matrix: Float32Array; regionId: number; } | null;
		// The actor last published for this instance, kept while the inputs
		// it was built from (holder pose, holder gid, deferred descriptor)
		// hold: it is pushed again and its time travels in the frame's
		// clock table instead.
		published?: {
			actor: CharacterActor;
			pose: CharacterActor["pose"];
			holder: number;
			deferred: NonNullable<CharacterActor["deferredParticle"]>;
		};
	};
	const tails = new Map<number, Instance>();
	const owners = new Map<
		number,
		{
			model: string;
			sets: readonly AnimationParticleSet[];
			keys: { set: AnimationParticleSet; particle: ModelParticle; }[];
			instances: Map<ModelParticle, Instance>;
		}
	>();
	return {
		/*
		================
		step
		================
		*/
		step(
			holders: readonly AnimationHolder[],
			seconds: number,
			ready: ( path: string ) => boolean,
			capacity: number,
			night: boolean,
			snapshot: ( gid: number, actor?: CharacterActor ) => { matrix: Float32Array; regionId: number; } | null,
			age: ( gid: number ) => number | undefined,
			duration: ( path: string ) => number,
			clocks?: FrameClocks
		): readonly CharacterActor[] {
			const keep = new Set<number>(), out: CharacterActor[] = [];
			/*
			================
			detach

			Keep a replaced emitter as a tail at its last world matrix; the
			matrix's basis is the exact world basis of the program.
			================
			*/
			function detach( instance: Instance ) {
				const captured = snapshot( instance.actor.gid ) ?? instance.born;
				if ( !captured ) return;
				const m = captured.matrix;
				const a = instance.actor;
				tails.set( a.gid, {
					started: instance.started,
					owner: instance.owner,
					ownerModel: instance.ownerModel,
					actor: {
						...a,
						attachment: undefined,
						pose: { regionId: captured.regionId, x: m[12]!, y: m[13]!, z: m[14]!, yaw: radians( 0 ) },
						effectBasis: [ m[0]!, m[1]!, m[2]!, m[4]!, m[5]!, m[6]!, m[8]!, m[9]!, m[10]! ],
						deferredParticle: { offset: 0 }
					}
				} );
			}
			for ( let rowIndex = 0, rowList = holders; rowIndex < rowList.length; rowIndex++ ) {
				const { actor, sets, notifies } = rowList[rowIndex]!;
				// The installed set is state, read from the frame's clock; the
				// events come with the holder.
				const id = actor.modifierId ?? actor.gid, animation = actorClock( actor, clocks ).modelAnimation;
				keep.add( id );
				let owner = owners.get( id );
				if ( !owner || owner.model !== actor.model || owner.sets !== sets ) {
					owner = {
						model: actor.model,
						sets,
						keys: sets.flatMap( set => set.particles.map( particle => ({ set, particle }) ) ).sort( (
							a,
							b
						) => a.particle.triggerMs! - b.particle.triggerMs! ),
						instances: new Map()
					};
					owners.set( id, owner );
				}
				for (
					let selectorIndex = 0, selectorList = notifies?.restarted ?? [];
					selectorIndex < selectorList.length;
					selectorIndex++
				) {
					const selector = selectorList[selectorIndex]!;
					for ( let setIndex2 = 0, setList2 = sets; setIndex2 < setList2.length; setIndex2++ ) {
						const set = setList2[setIndex2]!;
						if ( matches( selector, set ) ) {
							for (
								let particleIndex2 = 0, particleList2 = set.particles;
								particleIndex2 < particleList2.length;
								particleIndex2++
							) {
								const particle = particleList2[particleIndex2]!;
								const old = owner.instances.get( particle );
								if ( old ) {
									detach( old );
									owner.instances.delete( particle );
								}
							}
						}
					}
				}
				for (
					let dispatchIndex = 0, dispatchList = notifies?.dispatch ?? [];
					dispatchIndex < dispatchList.length;
					dispatchIndex++
				) {
					const dispatch = dispatchList[dispatchIndex]!;
					for ( let rowIndex2 = 0, rowList2 = dispatch.ranges; rowIndex2 < rowList2.length; rowIndex2++ ) {
						const [from, to] = rowList2[rowIndex2]!;
						for ( let rowIndex3 = 0, rowList3 = owner.keys; rowIndex3 < rowList3.length; rowIndex3++ ) {
							const { set, particle } = rowList3[rowIndex3]!;
							if (
								!matches( dispatch.selector, set ) || particle.triggerMs! < from ||
								particle.triggerMs! >= to
							) {
								continue;
							}
							const model = effectProgramModel( particle.effectPath );
							if (
								ready( model ) && (actor.animationLod?.fraction ?? 0) <= Math.fround( .9 ) &&
								(!particle.nightOnly || night)
							) {
								const old = owner.instances.get( particle );
								if ( old ) detach( old );
								owner.instances.set( particle, {
									started: seconds,
									owner: id,
									ownerModel: actor.model,
									actor: {
										gid: allocate(),
										dungeonBlock: actor.dungeonBlock,
										model,
										pose: actor.pose,
										clip: "effect",
										time: 0,
										loop: false,
										scale: 1,
										pickable: false,
										attachment: modelParticleAttachment( actor.gid, particle, actor.scale )
									}
								} );
								const created = owner.instances.get( particle )!;
								created.born = snapshot( created.actor.gid, created.actor );
							}
						}
					}
				}
				for ( let setIndex = 0, setList = sets; setIndex < setList.length; setIndex++ ) {
					const set = setList[setIndex]!;
					for (
						let particleIndex = 0, particleList = set.particles;
						particleIndex < particleList.length;
						particleIndex++
					) {
						const particle = particleList[particleIndex]!;
						const model = effectProgramModel( particle.effectPath ),
							loaded = ready( model );
						const instance = owner.instances.get( particle );
						if ( !instance || !loaded || out.length >= capacity ) continue;
						const deferred: NonNullable<CharacterActor["deferredParticle"]> = {
							offset: particle.deferred ?? 0,
							nightOnly: particle.nightOnly,
							lodHidden: !(set.flags & 32) || !matches( animation?.selected, set ) ||
								(actor.animationLod?.fraction ?? 0) > Math.fround( .9 )
						};
						let published = instance.published;
						if (
							!published || published.pose !== actor.pose || published.holder !== actor.gid ||
							published.deferred.offset !== deferred.offset ||
							published.deferred.nightOnly !== deferred.nightOnly ||
							published.deferred.lodHidden !== deferred.lodHidden
						) {
							published = instance.published = {
								pose: actor.pose,
								holder: actor.gid,
								deferred,
								actor: {
									...instance.actor,
									attachment: instance.actor.attachment ?
										{ ...instance.actor.attachment, gid: actor.gid } :
										undefined,
									pose: actor.pose,
									time: 0,
									deferredParticle: deferred
								}
							};
						}
						if ( clocks ) {
							clocks.set(
								published.actor,
								timeEntry( published.actor, seconds - instance.started, seconds )
							);
							out.push( published.actor );
						} else out.push( { ...published.actor, time: seconds - instance.started } );
					}
				}
			}
			for ( const id of owners.keys() ) if ( !keep.has( id ) ) owners.delete( id );
			for ( const [gid, tail] of tails ) {
				if (
					!keep.has( tail.owner ) || owners.get( tail.owner )?.model !== tail.ownerModel ||
					(age( gid ) ?? 0) >= duration( tail.actor.model )
				) {
					tails.delete( gid );
					continue;
				}
				if ( out.length < capacity && ready( tail.actor.model ) ) {
					if ( clocks ) {
						clocks.set( tail.actor, timeEntry( tail.actor, seconds - tail.started, seconds ) );
						out.push( tail.actor );
					} else out.push( { ...tail.actor, time: seconds - tail.started } );
				}
			}
			return out;
		},
		/*
		================
		reset
		================
		*/
		reset() {
			owners.clear();
			tails.clear();
		}
	};
}
