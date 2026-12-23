/*
===========================================================================

enraged-auras.ts - the Enraged uniques wearing the Berserk aura this frame

Port-only, custom (Experimental "Enraged Berserk aura", on by default).
Owns the switch, one registration per wearer and each wearer's body tint.
The effects owner registers the attachments beside its native ones, and
reads the tint only where no status or flare colours the body, so a
freeze or a poison shows over it and the aura's tint comes back after.

Everything is derived each frame from the entity's reference and life
state: a player who arrives late sees the same aura, and it ends with the
entity, its death or the switch. The server is never asked anything.

The debuff area is the exception: the server says when a unique casts it and
how wide (blast), and it is drawn whatever the switch, being part of the
fight. It ends by itself, or with the unique.

===========================================================================
*/
import type { EffectCatalog } from "@/engine/contracts/effects";
import type { VitalState } from "@/engine/contracts/gameplay";
import type { EntityState } from "@/engine/contracts/world";
import type { AttachedEffect } from "@/engine/foundation/gameplay/attached-effects";
import { stepMaterial, type MaterialScript } from "@/engine/foundation/animation/effect-material";
import {
	enragedBerserk,
	enragedBlast,
	ENRAGED_BLAST_SECONDS,
	enragedBerserkRecordName,
	type EnragedBerserk
} from "@/engine/foundation/animation/enraged-berserk";

// The client-side token that keys an aura's attachment (server tokens are
// positive; -1 and -3 are the native state rows and the bandits' imbue).
const ENRAGED_AURA_TOKEN = -4;
// One token a cast below this one, so a new cast replaces the last.
const BLAST_TOKEN = -1000;
const BLAST_RECORD = "BLAST:";
// The life byte of a dead character (appearanceState's first).
const LIFE_DEAD = 2;

/*
================
EnragedAttachment

An aura's registration. enraged marks it: recordName is the wearer's
codename, its record this owner's derived one, and it ends at once, with no release tail.
================
*/
export type EnragedAttachment = AttachedEffect & { readonly recordName: string; readonly enraged: true; };

/*
================
Wearer
================
*/
interface Wearer {
	readonly attachment: EnragedAttachment;
	readonly script: MaterialScript | null;
	color: readonly [number, number, number] | undefined;
	elapsed: number;
	forward: boolean;
	previous: number;
}

/*
================
Blast

A cast area: asked for by the server, then drawn from its first frame.
================
*/
interface Blast {
	readonly radius: number;
	readonly token: number;
	attachment: EnragedAttachment | null;
	until: number;
}

/*
================
EnragedAuraFrame

One presentation frame: the world, its vitals by gid, the named records
(null until loaded) and the effects clock in milliseconds.
================
*/
export interface EnragedAuraFrame {
	readonly entities: readonly EntityState[];
	readonly vitals: ReadonlyMap<number, VitalState>;
	readonly records: EffectCatalog | null;
	readonly clock: number;
}

/*
================
dead

The server's word on a death, as actor-motion.ts reads it: the life byte,
or zero HP while the entity carries none.
================
*/
function dead( entity: EntityState, vitals: ReadonlyMap<number, VitalState> ): boolean {
	const life = entity.appearanceState?.[0];
	return life === undefined ? vitals.get( entity.gid )?.hp === 0 : life === LIFE_DEAD;
}

/*
================
createEnragedAuras
================
*/
export function createEnragedAuras() {
	let enabled = false;
	const wearers = new Map<number, Wearer>();
	// Each codename's record as that unique wears it, built on first use.
	const worn = new Map<string, EnragedBerserk>();
	const blasts = new Map<number, Blast>();
	const blastRecords = new Map<string, EffectCatalog[string]>();
	let casts = 0;
	// The wearers seen this step, refilled each frame.
	const present = new Set<number>();

	/*
	================
	wear

	The derived record of a codename; undefined while the catalog is loading
	or when the build does not carry it, which leaves the unique as it is.
	================
	*/
	function wear( codename: string, name: string, records: EffectCatalog | null ): EnragedBerserk | undefined {
		const held = worn.get( codename );
		if ( held ) return held;
		const native = records?.[name];
		if ( !native ) return undefined;
		const built = enragedBerserk( codename, native );
		worn.set( codename, built );
		return built;
	}

	/*
	================
	admit

	The wearer of a gid, made when the gid first wears this record.
	================
	*/
	function admit( gid: number, recordName: string, script: MaterialScript | null, clock: number ): Wearer {
		const held = wearers.get( gid );
		if ( held?.attachment.recordName === recordName ) return held;
		const wearer: Wearer = {
			attachment: {
				gid,
				recordName,
				enraged: true,
				skill: 0,
				token: ENRAGED_AURA_TOKEN,
				phase: 0,
				restored: true
			},
			script,
			color: script?.from,
			elapsed: 0,
			forward: true,
			previous: clock
		};
		wearers.set( gid, wearer );
		return wearer;
	}

	/*
	================
	stepTint

	The body tint's next sample, on the native material clock.
	================
	*/
	function stepTint( wearer: Wearer, clock: number ) {
		if ( !wearer.script ) return;
		Object.assign( wearer, stepMaterial( wearer.script, wearer, Math.max( 0, clock - wearer.previous ) ) );
		wearer.previous = clock;
	}

	/*
	================
	stepBlasts

	Starts the areas cast since the last frame, drops the played ones and
	those of a gone or dead unique.
	================
	*/
	function stepBlasts( frame: EnragedAuraFrame ) {
		for ( const [gid, blast] of blasts ) {
			const entity = frame.entities.find( e => e.gid === gid );
			if ( !entity?.codename || dead( entity, frame.vitals ) || blast.attachment && frame.clock >= blast.until ) {
				blasts.delete( gid );
				continue;
			}
			if ( blast.attachment ) continue;
			const recordName = `${BLAST_RECORD}${blast.radius}:${entity.codename}`;
			if ( !blastRecords.has( recordName ) ) {
				blastRecords.set( recordName, enragedBlast( entity.codename, blast.radius ) );
			}
			blast.attachment = { gid, recordName, enraged: true, skill: 0, token: blast.token, phase: 0 };
			blast.until = frame.clock + ENRAGED_BLAST_SECONDS * 1000;
		}
	}

	return {
		/*
		================
		blast

		The server's word: this unique casts its debuff area, that wide.
		================
		*/
		blast( gid: number, radius: number ) {
			blasts.set( gid, { radius, token: BLAST_TOKEN - ++casts, attachment: null, until: 0 } );
		},
		/*
		================
		enable
		================
		*/
		enable( value: boolean ) {
			enabled = value;
		},
		/*
		================
		wanted

		Whether the named records are needed: someone here would wear one.
		================
		*/
		wanted( entities: readonly EntityState[] ): boolean {
			return enabled && entities.some( entity => enragedBerserkRecordName( entity.codename ) !== undefined );
		},
		/*
		================
		step

		This frame's wearers: tints stepped, gone and dead ones dropped.
		================
		*/
		step( frame: EnragedAuraFrame ) {
			stepBlasts( frame );
			if ( !enabled ) {
				wearers.clear();
				return;
			}
			present.clear();
			for ( const entity of frame.entities ) {
				const name = enragedBerserkRecordName( entity.codename );
				if ( entity.codename === undefined || name === undefined || dead( entity, frame.vitals ) ) continue;
				const berserk = wear( entity.codename, name, frame.records );
				if ( !berserk ) continue;
				present.add( entity.gid );
				stepTint( admit( entity.gid, entity.codename, berserk.tint, frame.clock ), frame.clock );
			}
			for ( const gid of wearers.keys() ) if ( !present.has( gid ) ) wearers.delete( gid );
		},
		/*
		================
		register

		Appends every wearer's attachment to out.
		================
		*/
		register( out: AttachedEffect[] ) {
			for ( const wearer of wearers.values() ) out.push( wearer.attachment );
			for ( const blast of blasts.values() ) if ( blast.attachment ) out.push( blast.attachment );
		},
		/*
		================
		record

		The derived record an aura attachment plays.
		================
		*/
		record: ( name: string ) => worn.get( name )?.record ?? blastRecords.get( name ),
		/*
		================
		tint

		The body colour of a wearer, undefined for everyone else.
		================
		*/
		tint: ( gid: number ) => wearers.get( gid )?.color,
		/*
		================
		reset

		Forgets the wearers; the switch and the records stay.
		================
		*/
		reset() {
			wearers.clear();
			blasts.clear();
			present.clear();
		}
	};
}
