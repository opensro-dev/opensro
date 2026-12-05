/*
===========================================================================

attachment-descriptors.ts - an attached actor's GPU socket job, kept
while what it was built from holds

A held weapon, shield, imbue glow or Seal of Sun effect changes its
composition only when its equipment, effect or holder changes, not every
frame. gpu-sockets.ts keeps each attached actor's last valid socket job
(its record: socket node, right factors, flags, delta, basis and post
factors) with the inputs it was built from, and the world the GPU last
composed for it. While those inputs are the same objects and values, a
frame replays the record instead of resolving the holder's socket and
the attachment's steps on the CPU (actor-transforms.ts), and the CPU's
placement of the actor is that read-back world.

The inputs compared are the ones the composition reads: the actor's
attachment, mount, effect basis and rotation, scale and model; its
owner's gid, scale and mount; its holder's gid and model; and whether
the holder is itself a job. A producer that publishes a new attachment
or effect object builds the job again.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";
import {
	SOCKET_JOB_FLOATS,
	SOCKET_JOB_LEFT,
	SOCKET_JOB_LEVEL,
	SOCKET_JOB_PARENT,
	SOCKET_JOB_RIGHT
} from "@/engine/foundation/rendering/socket-jobs";

// A 4x4 matrix's floats.
const MATRIX_FLOATS = 16;

/*
================
AttachmentDescriptor
================
*/
export type AttachmentDescriptor = {
	// The first ticket queued with this record, and the frame it was last
	// queued in.
	ticket: number;
	frame: number;
	attachment: CharacterActor["attachment"];
	mountedOn: number | undefined;
	effectBasis: CharacterActor["effectBasis"];
	effectRotation: CharacterActor["effectRotation"];
	absolute: boolean;
	scale: number;
	model: string;
	owner: number;
	ownerScale: number;
	ownerMount: number | undefined;
	holder: number;
	holderModel: string;
	parented: boolean;
	// The node the job reads, or -1.
	node: number;
	record: Float32Array;
	// The world the GPU composed from this record, once one landed.
	world: Float32Array;
	landed: boolean;
};

/*
================
DescriptorSite

The actors a job composes: the attached actor, the owner it follows and
the holder whose bone it reads, and whether the holder is itself a job.
================
*/
export type DescriptorSite = {
	actor: CharacterActor;
	owner: CharacterActor;
	holder: CharacterActor;
	parented: boolean;
};

/*
================
createDescriptor
================
*/
export function createDescriptor(): AttachmentDescriptor {
	return {
		ticket: 0,
		frame: 0,
		attachment: undefined,
		mountedOn: undefined,
		effectBasis: undefined,
		effectRotation: undefined,
		absolute: false,
		scale: 1,
		model: "",
		owner: 0,
		ownerScale: 1,
		ownerMount: undefined,
		holder: 0,
		holderModel: "",
		parented: false,
		node: -1,
		record: new Float32Array( SOCKET_JOB_FLOATS ),
		world: new Float32Array( MATRIX_FLOATS ),
		landed: false
	};
}

/*
================
siteMatches

Whether site is the one desc was built from.
================
*/
export function siteMatches( desc: AttachmentDescriptor, site: DescriptorSite ): boolean {
	const { actor, owner, holder } = site;
	if ( desc.attachment !== actor.attachment || desc.mountedOn !== actor.mountedOn ) return false;
	if ( desc.effectBasis !== actor.effectBasis || desc.effectRotation !== actor.effectRotation ) return false;
	if ( desc.absolute !== !!actor.absoluteEffectScale || desc.scale !== actor.scale ) return false;
	if ( desc.model !== actor.model || desc.parented !== site.parented ) return false;
	if ( desc.owner !== owner.gid || desc.ownerScale !== owner.scale ) return false;
	if ( desc.ownerMount !== owner.mountedOn ) return false;
	return desc.holder === holder.gid && desc.holderModel === holder.model;
}

/*
================
captureSite

desc's inputs become site's.
================
*/
export function captureSite( desc: AttachmentDescriptor, site: DescriptorSite ) {
	const { actor, owner, holder } = site;
	desc.attachment = actor.attachment;
	desc.mountedOn = actor.mountedOn;
	desc.effectBasis = actor.effectBasis;
	desc.effectRotation = actor.effectRotation;
	desc.absolute = !!actor.absoluteEffectScale;
	desc.scale = actor.scale;
	desc.model = actor.model;
	desc.owner = owner.gid;
	desc.ownerScale = owner.scale;
	desc.ownerMount = owner.mountedOn;
	desc.holder = holder.gid;
	desc.holderModel = holder.model;
	desc.parented = site.parented;
}

/*
================
frameWord

Whether record word n changes from frame to frame whatever the inputs:
the parent's job index, the level and the holder's own matrix (left).
================
*/
function frameWord( n: number ): boolean {
	return n === SOCKET_JOB_PARENT || n === SOCKET_JOB_LEVEL || (n >= SOCKET_JOB_LEFT && n < SOCKET_JOB_RIGHT);
}

/*
================
sameRecord

Whether records' job at at holds desc's record, the frame words aside.
================
*/
export function sameRecord( desc: AttachmentDescriptor, records: Float32Array, at: number ): boolean {
	for ( let n = 0; n < SOCKET_JOB_FLOATS; n++ ) {
		if ( !frameWord( n ) && desc.record[n] !== records[at + n] ) return false;
	}
	return true;
}

/*
================
copyRecord

desc's record into records' job at at, the frame words left as they are.
================
*/
export function copyRecord( desc: AttachmentDescriptor, records: Float32Array, at: number ) {
	for ( let n = 0; n < SOCKET_JOB_FLOATS; n++ ) {
		if ( !frameWord( n ) ) records[at + n] = desc.record[n]!;
	}
}
