/*
===========================================================================

actor-snapshots.ts - the renderer's own copies of published character actors

Producers may reuse and mutate their actor records after publishing them, so
the renderer admits each frame into snapshots it owns: one row per gid,
updated in place, holding the model references that drive residency. Every
optional field is copied explicitly, so a field a producer drops is dropped
here too instead of surviving from an older frame.

A producer that freezes its actor promises more: neither it nor anything it
references changes after publication (the character presentation's actors,
actor-advance.ts). A producer that republishes the row's last source object
hands its clocks in an ActorClocks entry (actor-clock.ts): that actor's
clocks are copied from the entry, and nothing else is compared or copied.
An entry whose base is the row's last source is the same promise for an
actor moved since (a steady walker): its clocks and its pose are copied.
Every other actor is copied in full: which fields changed is the
producer's to know, never this owner's to infer (#4751).

===========================================================================
*/
import {
	type ActorClock,
	type ActorClocks,
	type CharacterActor,
	type CharacterLayer,
	type CharacterSlot,
	type CharacterSlots,
	SLOT_BORN,
	SLOT_CLOCK,
	SLOT_RECORD
} from "@/engine/contracts/character";
import type { Degradation } from "@/engine/contracts/network";
import { RENDERED_ACTORS } from "@/engine/foundation/animation/character-budget";
import { lineSampleTime, lineWeight } from "@/engine/foundation/animation/actor-clock";
type Mutable<T> = { -readonly [K in keyof T]: T[K]; };
type Actor = Mutable<CharacterActor>;
// The held-clock report queue's bound, the world owner's degradation
// bound (entities.ts MAX_PENDING_DEGRADATIONS): an undrained owner
// cannot grow it, and the session reporter caps codes per session.
const MAX_HELD_TIME_REPORTS = 64;
/*
================
copyVector

Copy a three-vector into an owned target, allocating only when there is none.
================
*/
function copyVector(
	target: readonly [number, number, number] | undefined,
	source: readonly [number, number, number] | undefined
): readonly [number, number, number] | undefined {
	if ( !source ) return undefined;
	if ( !target ) return [ source[0], source[1], source[2] ];
	const owned = target as [number, number, number];
	owned[0] = source[0];
	owned[1] = source[1];
	owned[2] = source[2];
	return target;
}
/*
================
createActorSnapshots

Renderer-owned snapshots. Producers may reuse/mutate their records after admission.
================
*/
export function createActorSnapshots() {
	const index = new Map<number, Actor>(), rows: Actor[] = [];
	// The gids of the publication being read. A new set for each pass, never
	// one cleared and refilled: V8 keeps a long-lived set's next table in
	// the old generation, so every frame's table became garbage only a full
	// collection frees (the largest single source of it in a crowded town).
	let seen = new Set<number>();
	// The source each row was last brought up to, by gid: the same object
	// again, with a clock entry, is a republication (see the banner).
	const sources = new Map<number, CharacterActor>();
	// The gid each slot index holds on the slot path (updateSlots),
	// mirroring the producer's table: filled at SLOT_BORN, cleared by the
	// freed list. The renderer owns no slot field but this mirror.
	const slotGids: (number | undefined)[] = [];
	// The gids one updateSlots validated as born (identity within the
	// publication): scratch only, cleared per call and never returned.
	const bornGids = new Set<number>();
	// What the last ingest changed, by gid, in SLOT_* bits, and the gids
	// it retired: the renderer's own dirty record (the slot bits are
	// cleared at ingest, so consumers inside the frame read change here,
	// never by comparing rows). Rebuilt by every update/updateSlots.
	const ingestChanges = new Map<number, number>(), ingestFreed: number[] = [];
	let copies = 0, clockCopies = 0;
	// Snapshot admission owns model references. Pose/order updates cannot change
	// residency; only first/last references advance its invalidation revision.
	const modelReferences = new Map<string, number>();
	let created = 0, modelRevision = 0;
	// Clocks a publication asked this owner to hold (#2407): the pending
	// first-substitution reports (takeDegradations), the fields already
	// reported per gid, and the substitution count stats() exposes.
	let degradations: Degradation[] = [], heldSubstitutions = 0;
	const reportedHolds = new Map<number, Set<string>>();
	/*
	================
	reference

	Count one model reference up or down; first and last references bump
	the revision.
	================
	*/
	function reference( model: string, delta: number ) {
		const count = (modelReferences.get( model ) ?? 0) + delta;
		if ( count === 0 ) {
			modelReferences.delete( model );
			modelRevision++;
		} else {
			modelReferences.set( model, count );
			if ( count === 1 && delta === 1 ) modelRevision++;
		}
	}
	/*
	================
	validClock

	Whether a published clock may reach pose evaluation: finite and not
	negative. Pose evaluation and the particle graph reject both fatally,
	and a session must not end on one stale publication (#2407).
	================
	*/
	function validClock( value: number ) {
		return Number.isFinite( value ) && value >= 0;
	}
	/*
	================
	validWeight

	Whether a published layer weight may reach pose evaluation: the
	0..1 range pose evaluation enforces.
	================
	*/
	function validWeight( value: number ) {
		return Number.isFinite( value ) && value >= 0 && value <= 1;
	}
	/*
	================
	noteHeldTime

	Record one held clock. The count always advances (stats), the report
	only on a gid's first substitution for that field, so one stale
	producer cannot report per frame. The message names the actor and
	the bad value, so the producer is findable from the report alone.
	================
	*/
	function noteHeldTime( source: CharacterActor, key: string, field: string, bad: number, held: number ) {
		heldSubstitutions++;
		let reported = reportedHolds.get( source.gid );
		if ( !reported ) {
			reported = new Set();
			reportedHolds.set( source.gid, reported );
		}
		if ( reported.has( key ) ) return;
		reported.add( key );
		if ( degradations.length >= MAX_HELD_TIME_REPORTS ) return;
		degradations.push( {
			code: "character-time-held",
			message: `gid=${source.gid} model=${source.model} clip=${source.clip} ${field}=${
				String( bad )
			} held=${held}`
		} );
	}
	/*
	================
	copyModelAnimation

	The clock's model animation state, kept by reference: a state is one
	object per revision and never written after (model-animation.ts), as a
	render proxy keeps what the game thread sent. Its notify queue is the
	presentation's and is never read here.
	================
	*/
	function copyModelAnimation( target: Actor, clock: ActorClock ) {
		target.modelAnimation = clock.modelAnimation;
	}
	/*
	================
	copyTime

	An invalid clock holds the row's last valid value (#2407): the row is
	the only clock poses, picking and particles ever read.
	================
	*/
	function copyTime( target: Actor, source: CharacterActor, clock: ActorClock ) {
		if ( validClock( clock.time ) ) target.time = clock.time;
		else noteHeldTime( source, "time", "time", clock.time, target.time );
		target.clock = clock.clock;
	}
	/*
	================
	copyLayers

	The row's own layers, each slot updated in place; an invalid clock or
	weight holds as copyTime does.
	================
	*/
	function copyLayers( target: Actor, source: CharacterActor, clock: ActorClock ) {
		if ( clock.layers ) {
			const layers = (target.layers ?? []) as Mutable<CharacterLayer>[];
			for ( let i = 0; i < clock.layers.length; i++ ) {
				const layer = clock.layers[i]!;
				const owned = layers[i];
				if ( owned ) {
					owned.clip = layer.clip;
					if ( validClock( layer.time ) ) owned.time = layer.time;
					else noteHeldTime( source, `layer${i}time`, `layers[${i}].time`, layer.time, owned.time );
					owned.loop = layer.loop;
					if ( validWeight( layer.weight ) ) owned.weight = layer.weight;
					else noteHeldTime( source, `layer${i}weight`, `layers[${i}].weight`, layer.weight, owned.weight );
					owned.lane = layer.lane;
					owned.activation = layer.activation;
					owned.rate = layer.rate;
					owned.clock = layer.clock;
				} else {
					// A slot first admitted with an invalid clock holds at
					// rest (full weight), the values a layer starts from.
					const fresh = { ...layer };
					if ( !validClock( fresh.time ) ) {
						noteHeldTime( source, `layer${i}time`, `layers[${i}].time`, fresh.time, 0 );
						fresh.time = 0;
					}
					if ( !validWeight( fresh.weight ) ) {
						noteHeldTime( source, `layer${i}weight`, `layers[${i}].weight`, fresh.weight, 1 );
						fresh.weight = 1;
					}
					layers[i] = fresh;
				}
			}
			layers.length = clock.layers.length;
			target.layers = layers;
		} else target.layers = undefined;
	}
	/*
	================
	advanceClean

	A clean slot's values at seconds, derived in place: the producer
	counts a slot clean only while its line objects stand and every
	published time and weight sits on its line (character-slots.ts
	clockChanged), so the row replays the one formula both sides use
	(lineSampleTime, lineWeight) from the lines its last copy retained -
	Unreal's update-rate optimization advancing a montage instance
	between ticks. An invalid derived value holds the row's last valid
	one (#2407), as a copy holds. A move along the line is not a change
	(frameChanges): the GPU skeleton pass evaluates the same line, and
	every CPU reader of a row's time reads it each frame.
	================
	*/
	function advanceClean( row: Actor, slot: CharacterSlot, seconds: number ): void {
		const line = slot.clock?.clock;
		if ( line ) {
			const time = lineSampleTime( line, seconds );
			if ( !validClock( time ) ) noteHeldTime( slot.actor, "time", "time", time, row.time );
			else row.time = time;
		}
		const layers = row.layers as Mutable<CharacterLayer>[] | undefined;
		if ( !layers ) return;
		for ( let i = 0; i < layers.length; i++ ) {
			const owned = layers[i]!, layerLine = owned.clock;
			if ( !layerLine ) continue;
			const time = lineSampleTime( layerLine, seconds );
			if ( !validClock( time ) ) {
				noteHeldTime( slot.actor, `layer${i}time`, `layers[${i}].time`, time, owned.time );
			} else owned.time = time;
			const weight = lineWeight( layerLine, seconds );
			if ( !validWeight( weight ) ) {
				noteHeldTime( slot.actor, `layer${i}weight`, `layers[${i}].weight`, weight, owned.weight );
			} else owned.weight = weight;
		}
	}
	/*
	================
	copyPose
	================
	*/
	function copyPose( target: Actor, source: CharacterActor ) {
		const pose = target.pose as Mutable<CharacterActor["pose"]>;
		pose.regionId = source.pose.regionId;
		pose.x = source.pose.x;
		pose.y = source.pose.y;
		pose.z = source.pose.z;
		pose.yaw = source.pose.yaw;
	}
	/*
	================
	republication

	Whether an actor is its row's last source again, or a copy of it that
	moved (the entry's base): its fields were validated with that source,
	and only its clocks and pose are read.
	================
	*/
	function republication( actor: CharacterActor, entries: ActorClocks | undefined ) {
		const entry = entries?.get( actor ), last = sources.get( actor.gid );
		if ( !entry || last === undefined ) return false;
		return last === actor || last === entry.base;
	}
	/*
	================
	copy

	Bring one owned snapshot up to its source actor, reusing nested storage.
	================
	*/
	function copy( target: Actor, source: CharacterActor, clock: ActorClock ) {
		copyModelAnimation( target, clock );
		target.animationLod = source.animationLod ? { ...source.animationLod } : undefined;
		target.deferredParticle = source.deferredParticle ? { ...source.deferredParticle } : undefined;
		target.holderVisible = source.holderVisible;
		target.modifierId = source.modifierId;
		target.groundItem = source.groundItem;
		target.dungeonBlock = source.dungeonBlock;
		target.previewClip = source.previewClip;
		target.gid = source.gid;
		target.model = source.model;
		target.clip = source.clip;
		copyTime( target, source, clock );
		target.loop = source.loop;
		target.scale = source.scale;
		target.shadowSize = source.shadowSize;
		target.shadowAttachment = source.shadowAttachment;
		target.blindable = source.blindable;
		target.blindableCompanion = source.blindableCompanion;
		target.drawGeometry = source.drawGeometry;
		target.height = source.height;
		target.pickable = source.pickable;
		target.pickWhenFiltered = source.pickWhenFiltered;
		target.pickOwner = source.pickOwner;
		target.pickByMesh = source.pickByMesh;
		target.bodyVolume = source.bodyVolume ? { ...source.bodyVolume } : undefined;
		target.opacity = source.opacity;
		target.effectEntity = source.effectEntity;
		target.mountedOn = source.mountedOn;
		target.emissionEnd = source.emissionEnd;
		copyPose( target, source );
		copyLayers( target, source, clock );
		if ( source.attachment ) {
			const old = target.attachment,
				rotation = source.attachment.rotation ? (old?.rotation ?? new Float32Array( 16 )) : undefined,
				offset = old?.offset as [number, number, number] | undefined;
			if ( rotation ) rotation.set( source.attachment.rotation! );
			if ( old && offset ) {
				for ( let i = 0; i < 3; i++ ) offset[i] = source.attachment.offset[i]!;
				const owned = old as Mutable<NonNullable<CharacterActor["attachment"]>>;
				owned.gid = source.attachment.gid;
				owned.bone = source.attachment.bone;
				owned.basis = source.attachment.basis;
				owned.modelScale = source.attachment.modelScale;
				owned.root = source.attachment.root;
				owned.rootIfMissing = source.attachment.rootIfMissing;
				owned.keepRotation = source.attachment.keepRotation;
				owned.ground = source.attachment.ground;
				owned.facing = source.attachment.facing;
				owned.rotation = rotation;
			} else target.attachment = { ...source.attachment, rotation, offset: [ ...source.attachment.offset ] };
		} else target.attachment = undefined;
		if ( source.effectBasis ) {
			if ( target.effectBasis ) {
				const basis = target.effectBasis as Mutable<NonNullable<CharacterActor["effectBasis"]>>;
				for ( let i = 0; i < 9; i++ ) basis[i] = source.effectBasis[i]!;
			} else target.effectBasis = [ ...source.effectBasis ];
		} else target.effectBasis = undefined;
		if ( source.effectRotation ) {
			if ( target.effectRotation ) Object.assign( target.effectRotation, source.effectRotation );
			else target.effectRotation = { ...source.effectRotation };
		} else target.effectRotation = undefined;
		if ( source.pointLight ) {
			const value = source.pointLight,
				old = target.pointLight as Mutable<NonNullable<CharacterActor["pointLight"]>> | undefined;
			if ( old ) {
				Object.assign( old.pose, value.pose );
				copyVector( old.ambient, value.ambient );
				copyVector( old.diffuse, value.diffuse );
				old.attenuation = value.attenuation;
				old.attenuationConstant = value.attenuationConstant;
				old.attenuationQuadratic = value.attenuationQuadratic;
				old.range = value.range;
			} else {
				target.pointLight = {
					...value,
					pose: { ...value.pose },
					ambient: [ ...value.ambient ],
					diffuse: [ ...value.diffuse ]
				};
			}
		} else target.pointLight = undefined;
		if ( source.bloodEffects ) {
			if ( target.bloodEffects ) {
				const blood = target.bloodEffects as [string | null, string | null];
				blood[0] = source.bloodEffects[0];
				blood[1] = source.bloodEffects[1];
			} else target.bloodEffects = [ ...source.bloodEffects ];
		} else target.bloodEffects = undefined;
		target.materialTint = copyVector( target.materialTint, source.materialTint );
		target.particleTint = copyVector( target.particleTint, source.particleTint );
		target.heightFactor = source.heightFactor;
		target.effectBaseScale = source.effectBaseScale;
		target.absoluteEffectScale = source.absoluteEffectScale;
		if ( source.effectAnchor ) {
			const old = target.effectAnchor as Mutable<NonNullable<CharacterActor["effectAnchor"]>> | undefined;
			if ( old ) {
				old.bone = source.effectAnchor.bone;
				copyVector( old.offset, source.effectAnchor.offset );
			} else target.effectAnchor = { ...source.effectAnchor, offset: [ ...source.effectAnchor.offset ] };
		} else target.effectAnchor = undefined;
		// A spine aim (spine-aims.ts) arms, turns and releases long after the
		// row's first publication; poseFor reads only this copy.
		if ( source.boneRotation ) {
			const value = source.boneRotation.rotation,
				old = target.boneRotation as Mutable<NonNullable<CharacterActor["boneRotation"]>> | undefined;
			if ( old ) {
				const rotation = old.rotation as [number, number, number, number];
				old.bone = source.boneRotation.bone;
				for ( let i = 0; i < 4; i++ ) rotation[i] = value[i]!;
			} else {
				target.boneRotation = {
					bone: source.boneRotation.bone,
					rotation: [ value[0], value[1], value[2], value[3] ]
				};
			}
		} else target.boneRotation = undefined;
	}
	/*
	================
	finitePointLight

	The same finiteness test as spreading every value into one array, without
	building that array for each lit actor on every publication.
	================
	*/
	function finitePointLight( light: NonNullable<CharacterActor["pointLight"]> ) {
		if ( !Number.isFinite( light.attenuation ) || !Number.isFinite( light.range ) ) return false;
		if ( light.attenuationConstant !== undefined && !Number.isFinite( light.attenuationConstant ) ) {
			return false;
		}
		if ( light.attenuationQuadratic !== undefined && !Number.isFinite( light.attenuationQuadratic ) ) {
			return false;
		}
		for ( let valueIndex = 0, valueList = light.ambient; valueIndex < valueList.length; valueIndex++ ) {
			const value = valueList[valueIndex]!;
			if ( !Number.isFinite( value ) ) return false;
		}
		for ( let valueIndex2 = 0, valueList2 = light.diffuse; valueIndex2 < valueList2.length; valueIndex2++ ) {
			const value = valueList2[valueIndex2]!;
			if ( !Number.isFinite( value ) ) return false;
		}
		// Own properties only, as Object.values read them.
		for ( const key in light.pose ) {
			if ( !Object.hasOwn( light.pose, key ) ) continue;
			if ( !Number.isFinite( light.pose[key as keyof typeof light.pose] ) ) return false;
		}
		return true;
	}
	/*
	================
	validateActor

	The full validation of one published actor (update's per-actor checks,
	shared by the slot path's SLOT_BORN/SLOT_RECORD): fields a pose, a
	pick or a particle could trip on, rejected before any row moves.
	================
	*/
	function validateActor( actor: CharacterActor ) {
		if (
			actor.deferredParticle &&
			(!Number.isInteger( actor.deferredParticle.offset ) || actor.deferredParticle.offset < 0 ||
				actor.deferredParticle.offset > 255 ||
				actor.deferredParticle.nightOnly !== undefined &&
					typeof actor.deferredParticle.nightOnly !== "boolean" ||
				actor.deferredParticle.lodHidden !== undefined &&
					typeof actor.deferredParticle.lodHidden !== "boolean")
		) throw Error( "Invalid deferred particle descriptor" );
		if (
			actor.animationLod &&
			(!Number.isFinite( actor.animationLod.fraction ) || actor.animationLod.fraction < 0 ||
				actor.animationLod.fraction > 1 || typeof actor.animationLod.crowded !== "boolean")
		) throw Error( "Invalid animation LOD" );
		if ( actor.modifierId !== undefined && !Number.isSafeInteger( actor.modifierId ) ) {
			throw Error( "Invalid modifier owner" );
		}
		const rotation = actor.attachment?.rotation;
		if (
			rotation &&
			(!(rotation instanceof Float32Array) || rotation.length !== 16 ||
				!rotation.every( Number.isFinite ))
		) throw Error( "Invalid particle attachment rotation" );
		if ( actor.pointLight && !finitePointLight( actor.pointLight ) ) {
			throw Error( "Invalid character point light" );
		}
		if (
			actor.materialTint &&
			(actor.materialTint.length !== 3 ||
				actor.materialTint.some( v => !Number.isFinite( v ) || v < 0 || v > 1 ))
		) throw Error( "Invalid character material tint" );
		if (
			actor.particleTint &&
			(actor.particleTint.length !== 3 ||
				actor.particleTint.some( v => !Number.isFinite( v ) || v < 0 || v > 1 ))
		) throw Error( "Invalid effect particle tint" );
		if (
			actor.emissionEnd !== undefined && (!Number.isFinite( actor.emissionEnd ) || actor.emissionEnd < 0)
		) throw Error( "Invalid effect emission end" );
		if (
			actor.bodyVolume &&
			(!Number.isFinite( actor.bodyVolume.index ) || actor.bodyVolume.index < 0 ||
				actor.bodyVolume.index > 4 || typeof actor.bodyVolume.female !== "boolean")
		) throw Error( "Invalid character volume" );
		if (
			actor.opacity !== undefined &&
			(!Number.isFinite( actor.opacity ) || actor.opacity < 0 || actor.opacity > 1)
		) throw Error( "Invalid character opacity" );
	}
	return {
		index,
		/*
		================
		update

		Validate a whole publication, then admit it in order up to the budget.
		================
		*/
		update( value: readonly CharacterActor[], entries?: ActorClocks ) {
			ingestChanges.clear();
			ingestFreed.length = 0;
			seen = new Set();
			// Validate the entire publication before changing any admitted snapshot.
			// A clock copy is the row's last source object republished with
			// a clock entry, or that source moved (republication): its
			// fields were validated with it, and only its clocks and pose
			// are read. Every other actor is validated in full.
			const clocks: boolean[] = [];
			for ( let actorIndex = 0, actorList = value; actorIndex < actorList.length; actorIndex++ ) {
				const actor = actorList[actorIndex]!;
				clocks.push( republication( actor, entries ) );
			}
			for ( let i = 0; i < value.length; i++ ) {
				const actor = value[i]!;
				if ( !clocks[i] ) validateActor( actor );
				if ( seen.has( actor.gid ) ) throw Error( "Character identity violation" );
				seen.add( actor.gid );
			}
			const count = Math.min( value.length, RENDERED_ACTORS );
			for ( let i = 0; i < count; i++ ) {
				const source = value[i]!;
				let row = index.get( source.gid );
				if ( !row ) {
					row = {
						...source,
						pose: { ...source.pose },
						layers: undefined,
						attachment: undefined,
						effectBasis: undefined,
						effectRotation: undefined,
						pointLight: undefined,
						bloodEffects: undefined,
						materialTint: undefined,
						particleTint: undefined,
						effectAnchor: undefined,
						boneRotation: undefined
					};
					// A first clock that is already invalid holds at rest:
					// copy keeps the row's value, so it must start valid.
					if ( !validClock( row.time ) ) row.time = 0;
					index.set( source.gid, row );
					created++;
					ingestChanges.set( source.gid, SLOT_BORN | SLOT_RECORD );
					reference( source.model, 1 );
				} else if ( row.model !== source.model ) {
					reference( row.model, -1 );
					reference( source.model, 1 );
				}
				const clock = entries?.get( source ) ?? source;
				if ( clocks[i] ) {
					copyModelAnimation( row, clock );
					copyTime( row, source, clock );
					copyLayers( row, source, clock );
					copyPose( row, source );
					clockCopies++;
					ingestChanges.set( source.gid, SLOT_CLOCK );
				} else {
					copy( row, source, clock );
					copies++;
					ingestChanges.set(
						source.gid,
						(ingestChanges.get( source.gid ) ?? 0) | SLOT_RECORD
					);
				}
				// A moved copy's base stays the row's source: the next copy
				// names the same base.
				sources.set( source.gid, entries?.get( source )?.base ?? source );
				rows[i] = row;
			}
			rows.length = count;
			// Every admitted gid has a row and the gids are distinct, so an
			// index no larger than the admission holds no leaver: the common
			// frame sweeps nothing. The validation above saw every gid; only a
			// publication past the cap needs the admitted ones apart.
			if ( index.size === count ) return rows;
			const kept = count === value.length ? seen : new Set( rows.map( row => row.gid ) );
			for ( const gid of index.keys() ) {
				if ( !kept.has( gid ) ) {
					reference( index.get( gid )!.model, -1 );
					index.delete( gid );
					sources.delete( gid );
					reportedHolds.delete( gid );
					ingestFreed.push( gid );
				}
			}
			return rows;
		},
		/*
		================
		updateSlots

		Admit one slot publication (contracts/character.ts CharacterSlots,
	character-slots.ts): the persistent-table ingest that replaces
	update() for a slot producer. A clean slot is no validate and no
	copy; its lined values are derived (advanceClean). Two passes over
		dirty: every born/record actor is validated before any snapshot
		moves, so a bad publication changes nothing. A changed bit is
		cleared only once its slot is ingested; a mid-apply failure leaves
		the rest set, and the producer re-offers them next frame. Rows come
		back in publication order (order), capped as update caps.
		================
		*/
		updateSlots( publication: CharacterSlots ) {
			const { slots, dirty, freed, order } = publication;
			ingestChanges.clear();
			ingestFreed.length = 0;
			bornGids.clear();
			for ( let d = 0; d < dirty.length; d++ ) {
				const at = dirty[d]!, slot = slots[at]!;
				if ( !(slot.changed & (SLOT_BORN | SLOT_RECORD)) ) continue;
				if ( slot.changed & SLOT_BORN ) {
					if ( bornGids.has( slot.gid ) ) throw Error( "Character identity violation" );
					bornGids.add( slot.gid );
					if ( slotGids[at] !== slot.gid && index.has( slot.gid ) ) {
						throw Error( "Character identity violation" );
					}
				} else if ( slotGids[at] !== slot.gid ) {
					throw Error( "Character identity violation" );
				}
				validateActor( slot.actor );
			}
			for ( let f = 0; f < freed.length; f++ ) {
				const at = freed[f]!, gid = slotGids[at];
				slotGids[at] = undefined;
				if ( gid === undefined ) continue;
				const row = index.get( gid );
				if ( row ) reference( row.model, -1 );
				index.delete( gid );
				sources.delete( gid );
				reportedHolds.delete( gid );
				ingestFreed.push( gid );
			}
			// A clean lined slot's values still move: they are derived from
			// its retained lines (advanceClean), never copied, and the move
			// is not a change (frameChanges).
			for ( let o = 0; o < order.length; o++ ) {
				const slot = slots[order[o]!];
				if ( !slot || slot.changed !== 0 ) continue;
				const row = index.get( slot.gid );
				if ( row ) advanceClean( row, slot, publication.seconds );
			}
			for ( let d = 0; d < dirty.length; d++ ) {
				const at = dirty[d]!, slot = slots[at]!, actor = slot.actor;
				const clock = slot.clock ?? actor;
				if ( slot.changed & SLOT_BORN ) {
					let row = index.get( slot.gid );
					if ( !row ) {
						row = {
							...actor,
							pose: { ...actor.pose },
							layers: undefined,
							attachment: undefined,
							effectBasis: undefined,
							effectRotation: undefined,
							pointLight: undefined,
							bloodEffects: undefined,
							materialTint: undefined,
							particleTint: undefined,
							effectAnchor: undefined,
							boneRotation: undefined
						};
						// A first clock that is already invalid holds at
						// rest, as a first admission in update does.
						if ( !validClock( row.time ) ) row.time = 0;
						index.set( slot.gid, row );
						created++;
						reference( actor.model, 1 );
					} else if ( row.model !== actor.model ) {
						reference( row.model, -1 );
						reference( actor.model, 1 );
					}
					slotGids[at] = slot.gid;
					copy( row, actor, clock );
					copies++;
					ingestChanges.set( slot.gid, slot.changed );
				} else if ( slot.changed & SLOT_RECORD ) {
					const row = index.get( slot.gid )!;
					if ( row.model !== actor.model ) {
						reference( row.model, -1 );
						reference( actor.model, 1 );
					}
					copy( row, actor, clock );
					copies++;
					ingestChanges.set( slot.gid, slot.changed );
				} else if ( slot.changed & SLOT_CLOCK ) {
					const row = index.get( slot.gid )!;
					copyModelAnimation( row, clock );
					copyTime( row, actor, clock );
					copyLayers( row, actor, clock );
					clockCopies++;
					ingestChanges.set( slot.gid, slot.changed );
				}
				slot.changed = 0;
			}
			let count = 0;
			for ( let o = 0; o < order.length && count < RENDERED_ACTORS; o++ ) {
				const slot = slots[order[o]!];
				if ( !slot ) continue;
				const row = index.get( slot.gid );
				if ( row ) rows[count++] = row;
			}
			rows.length = count;
			return rows;
		},
		/*
		================
		frameChanges / frameFreed

		The dirty record of the last ingest, read within the frame it was
		made (the frame fence: the next ingest rebuilds both): SLOT_* bits
		by gid for every row born, rewritten or clock-copied, and the gids
		that left. Consumers act on change from here; rows are never
		compared to learn it. A clean row advancing along its line
		(advanceClean) is not in it: a consumer that reads time reads it
		every frame.
		================
		*/
		frameChanges: (): ReadonlyMap<number, number> => ingestChanges,
		frameFreed: (): readonly number[] => ingestFreed,
		modelRevision: () => modelRevision,
		// copies: actors copied in full; clockCopies: only their clocks.
		stats: () => ({ created, heldTimes: heldSubstitutions, copies, clockCopies }),
		/*
		================
		takeDegradations

		The held-clock reports since the last take (contracts/network
		Degradation), drained by the renderer owner's reporter in the
		shape the world and asset owners hand theirs over.
		================
		*/
		takeDegradations(): Degradation[] {
			const taken = degradations;
			degradations = [];
			return taken;
		},
		/*
		================
		reset
		================
		*/
		reset() {
			modelReferences.clear();
			modelRevision++;
			index.clear();
			sources.clear();
			ingestChanges.clear();
			ingestFreed.length = 0;
			slotGids.length = 0;
			seen.clear();
			reportedHolds.clear();
			rows.length = 0;
		}
	};
}
