/*
===========================================================================

preparation.ts - sound dependencies for the admitted world

Owns catalogue loading and selects sound bytes from the same authored tables
as character presentation. Audio owns decoding and residency. The skill
stage sounds come from the effect catalogue the character effects owner
already holds (step's effects): loading it here too fetched, decoded and
cloned its 22 MiB a second time during world entry.

World entry waits for the player's own sounds alone: the known skills and
the own character's profile (required). The sounds of everyone else in
view follow them (paths): a crowded town held the loading screen for
sounds that only other characters make. Unrelated regions and unlearned
skills are never prepared.

===========================================================================
*/
import { receivedJson } from "@/engine/foundation/assets/received-file";
import type { AssetOwner } from "@/engine/contracts/assets";
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { EntityState } from "@/engine/contracts/world";
import {
	skillSoundRoots,
	PET_BOND_TRANSFER_SOUND,
	PET_BOND_REVIVE_SOUND,
	PET_EXECUTE_SOUND,
	PET_HOWL_SOUND,
	PET_HUNT_SOUND,
	PET_REND_SOUND,
	PET_SWEEP_SOUND,
	PET_ROAR_SOUND,
	PET_SHIELD_SOUND,
	PET_SHIELD_BURST_SOUND
} from "@/engine/foundation/animation/sound-selectors";

/*
================
SoundScene
Only sound dependency identities cross into this owner.
================
*/
export type SoundScene = Pick<GameplayState, "localGid" | "skills" | "casts" | "attachedEffects" | "petTraining">;
/*
================
SoundEntity
================
*/
export type SoundEntity = Pick<EntityState, "gid" | "refObjId" | "groundItem" | "transformSkin">;

const CATALOG_LIMIT = 16 << 20;
const CATALOG_PATHS = [
	"/assets/audio/effectsound.json",
	"/assets/char/roster.json",
	"/assets/npc/manifest.json",
	"/assets/anim/manifest.json",
	"/assets/data/skillAudioData.json"
] as const;
// The player's level-up system skill uses the same authored stage table.
const LEVEL_UP_SKILL = -2147483642;
// The sounds of the trained pet's own skills, by its profile family.
const BEAR_SOUNDS = [
	PET_ROAR_SOUND,
	PET_SHIELD_SOUND,
	PET_SHIELD_BURST_SOUND,
	PET_BOND_TRANSFER_SOUND,
	PET_BOND_REVIVE_SOUND
] as const;
const HUNTER_SOUNDS = [
	PET_HOWL_SOUND,
	PET_REND_SOUND,
	PET_EXECUTE_SOUND,
	PET_SWEEP_SOUND,
	PET_HUNT_SOUND,
	"/assets/audio/sfx/prim/snd/skill2/usk_wizard_cold_area_a.wav",
	"/assets/audio/sfx/prim/snd/skill2/usk_wizard_cold_hit_a.wav"
] as const;

/*
================
SoundRow
Only the selector and path are retained; presentation owns cue timing.
================
*/
interface SoundRow {
	object: string;
	skillId?: string;
	publicPath?: string;
}
/*
================
CharacterRow
================
*/
interface CharacterRow {
	refObjId: number;
	codename: string;
	soundProfileName?: string;
}
/*
================
EffectRow

The stage sounds of one record of the character effects owner's catalogue
(Basic_Original aliases already resolved by its decode, 917240).
================
*/
interface EffectRow {
	readonly stages?: readonly { readonly sound?: string | null; readonly soundEnd?: string | null; }[];
}

/*
================
SoundEffects
================
*/
export type SoundEffects = Readonly<Record<string, EffectRow>>;

/*
================
sameMembers
================
*/
function sameMembers<T>( a: ReadonlySet<T>, b: ReadonlySet<T> ): boolean {
	if ( a.size !== b.size ) return false;
	for ( const value of a ) if ( !b.has( value ) ) return false;
	return true;
}

/*
================
shownRef

The character an entity is drawn, and therefore heard, as.
================
*/
function shownRef( entity: SoundEntity ): number {
	return entity.transformSkin?.refObjId ?? entity.refObjId;
}

/*
================
petSounds
================
*/
function petSounds( wantedProfiles: ReadonlySet<string> ): readonly string[] {
	const names = [ ...wantedProfiles ];
	const bear = names.some( name => name === "COS_P_BEAR" || name === "COS_P_BEAR2" );
	const hunter = names.some( name => name.startsWith( "COS_P_WOLF" ) || name.startsWith( "COS_P_PENGUIN" ) );
	return [ ...(bear ? BEAR_SOUNDS : []), ...(hunter ? HUNTER_SOUNDS : []) ];
}

/*
================
stageSounds

The sounds one skill's effect stages play.
================
*/
function stageSounds( row: EffectRow | undefined ): readonly string[] {
	const sounds = (row?.stages ?? []).flatMap( stage => [ stage.sound, stage.soundEnd ] )
		.filter( ( path ): path is string => !!path );
	if ( sounds.some( path => !path.startsWith( "/assets/audio/" ) || path.includes( ".." ) ) ) {
		throw Error( "Invalid skill sound path" );
	}
	return sounds;
}

/*
================
createSoundPreparation
================
*/
export function createSoundPreparation( assets: AssetOwner, origin: string ) {
	let job: number | null = null;
	let cursor = 0;
	let failure: string | null = null;
	let disposed = false;
	let rules: readonly SoundRow[] = [];
	const characters = new Map<number, CharacterRow>();
	let profiles: Record<string, { soundProfileName?: string; }> = {};
	let skills: ReturnType<typeof skillSoundRoots> | null = null;
	let effects: SoundEffects | null = null;
	// The last selection's inputs. Runs every frame: equal inputs return
	// before any set is built, equal members before any path is chosen.
	const selection: {
		entities: readonly SoundEntity[] | null;
		petTraining: SoundScene["petTraining"];
		skills: SoundScene["skills"] | undefined;
		casts: SoundScene["casts"] | undefined;
		attachedEffects: SoundScene["attachedEffects"] | undefined;
		ids: Set<number> | null;
		refs: Set<number> | null;
		ownIds: Set<number>;
		ownRefs: Set<number>;
	} = {
		petTraining: undefined,
		entities: null,
		skills: undefined,
		casts: undefined,
		attachedEffects: undefined,
		ids: null,
		refs: null,
		ownIds: new Set(),
		ownRefs: new Set()
	};
	// The player's own sounds, and those followed by everyone else's.
	let required: readonly string[] = [];
	let paths: readonly string[] = [];
	let active = false;

	/*
	================
	admit
	Discard bulk geometry and animation metadata after retaining sound identity.
	================
	*/
	function admit( value: unknown ) {
		if ( !value || typeof value !== "object" ) throw Error( "Invalid sound preparation catalogue" );
		if ( cursor === 0 ) {
			const source = value as { rules: SoundRow[]; };
			if ( !Array.isArray( source.rules ) ) throw Error( "Missing effect sound rules" );
			rules = source.rules.map( row => {
				if (
					typeof row.object !== "string" || (row.publicPath !== undefined &&
						(typeof row.publicPath !== "string" || !row.publicPath.startsWith( "/assets/audio/" ) ||
							row.publicPath.includes( ".." )))
				) {
					throw Error( "Invalid effect sound path" );
				}
				return { object: row.object, skillId: row.skillId, publicPath: row.publicPath };
			} );
		} else if ( cursor === 1 || cursor === 2 ) {
			const source = value as { models: CharacterRow[] | Record<string, CharacterRow>; };
			if ( !source.models || typeof source.models !== "object" ) {
				throw Error( "Missing character sound profiles" );
			}
			for ( const row of Object.values( source.models ) ) {
				// Auxiliary BSR entries have no entity identity, as in character admission.
				if ( row.refObjId === undefined ) continue;
				if ( !Number.isSafeInteger( row.refObjId ) || typeof row.codename !== "string" ) {
					throw Error( "Invalid character sound identity" );
				}
				characters.set( row.refObjId, {
					refObjId: row.refObjId,
					codename: row.codename,
					soundProfileName: row.soundProfileName
				} );
			}
		} else if ( cursor === 3 ) {
			const source = value as { models: Record<string, { soundProfileName?: string; }>; };
			if ( !source.models ) throw Error( "Missing animation sound profiles" );
			profiles = Object.fromEntries(
				Object.entries( source.models ).map( (
					[name, row]
				) => [ name, { soundProfileName: row.soundProfileName } ] )
			);
		} else {
			// skillAudioData.json: the skill sound identity plane alone (buildSkillDataAsset.mjs).
			const source = value as { format?: unknown; skillAudioRows: string[]; };
			if ( source.format !== "sro-skill-audio" || !Array.isArray( source.skillAudioRows ) ) {
				throw Error( "Missing skill sound roots" );
			}
			skills = skillSoundRoots( source.skillAudioRows );
		}
	}

	/*
	================
	soundsOf

	Every sound the given skills and characters make. Preserve both root
	spellings because player and non-player dispatch use different ones.
	================
	*/
	function soundsOf( ids: ReadonlySet<number>, refs: ReadonlySet<number>, pets: boolean, catalog: SoundEffects ) {
		const wantedProfiles = new Set<string>();
		for ( const id of refs ) {
			const row = characters.get( id );
			if ( !row ) continue;
			wantedProfiles.add( row.soundProfileName ?? profiles[row.codename]?.soundProfileName ?? row.codename );
		}
		const groups = new Set<string>( [ "-", ...[ ...ids ].flatMap( id => skills?.get( id ) ?? [] ) ] );
		const wanted = new Set<string>( pets ? petSounds( wantedProfiles ) : [] );
		for ( const row of rules ) {
			const heard = row.object === "PLAYER" ? groups.has( row.skillId ?? "-" ) : wantedProfiles.has( row.object );
			if ( heard && row.publicPath ) wanted.add( row.publicPath );
		}
		for ( const id of [ ...ids, LEVEL_UP_SKILL ] ) {
			for ( const path of stageSounds( catalog[String( id )] ) ) wanted.add( path );
		}
		return wanted;
	}

	/*
	================
	select
	Known skills include the server-provisioned racial basic attacks. The
	player's own sounds come first: they alone hold world entry.
	================
	*/
	function select( gameplay: SoundScene, entities: readonly SoundEntity[], catalog: SoundEffects ) {
		if (
			selection.ids && selection.petTraining === gameplay.petTraining && selection.entities === entities &&
			selection.skills === gameplay.skills &&
			selection.casts === gameplay.casts && selection.attachedEffects === gameplay.attachedEffects
		) return;
		const expansionChanged = selection.petTraining !== gameplay.petTraining;
		selection.petTraining = gameplay.petTraining;
		selection.entities = entities;
		selection.skills = gameplay.skills;
		selection.casts = gameplay.casts;
		selection.attachedEffects = gameplay.attachedEffects;
		const ownIds = new Set( gameplay.skills ?? [] ), ids = new Set( ownIds );
		for ( const cast of gameplay.casts ?? [] ) ids.add( cast.skill );
		for ( const effect of gameplay.attachedEffects ?? [] ) ids.add( effect.skill );
		const heard = entities.filter( entity => !entity.groundItem );
		const refs = new Set( heard.map( shownRef ) );
		const ownRefs = new Set( heard.filter( entity => entity.gid === gameplay.localGid ).map( shownRef ) );
		// A stranger's cast changes ids alone: the own sounds are kept then.
		const ownChanged = !selection.ids || !sameMembers( selection.ownIds, ownIds ) ||
			!sameMembers( selection.ownRefs, ownRefs );
		if (
			!expansionChanged && !ownChanged && sameMembers( selection.ids!, ids ) &&
			sameMembers( selection.refs!, refs )
		) return;
		selection.ids = ids;
		selection.refs = refs;
		selection.ownIds = ownIds;
		selection.ownRefs = ownRefs;
		if ( ownChanged ) required = [ ...soundsOf( ownIds, ownRefs, false, catalog ) ].sort();
		const own = new Set( required );
		const all = soundsOf( ids, refs, !!gameplay.petTraining, catalog );
		paths = [ ...required, ...[ ...all ].filter( path => !own.has( path ) ).sort() ];
	}

	/*
	================
	collect

	The finished catalogue job admitted, and the cursor advanced past it.
	================
	*/
	function collect() {
		if ( job === null ) return;
		const result = assets.take( job );
		if ( !result ) return;
		job = null;
		if ( result.kind !== "bytes" ) {
			throw Error( result.kind === "error" ? result.error : "Invalid sound catalogue response" );
		}
		admit( receivedJson( result.buffer ) );
		cursor++;
	}

	return {
		/*
		================
		step
		Always collect owned work, including when the world is left mid-load.
		effects is the character effects owner's catalogue, null until it has
		one: selection waits for it.
		================
		*/
		step( gameplay: SoundScene | null, entities: readonly SoundEntity[], catalog: SoundEffects | null ) {
			if ( disposed ) return;
			active = !!gameplay?.localGid;
			if ( catalog ) effects = catalog;
			try {
				collect();
				if ( active && !failure && cursor < CATALOG_PATHS.length && job === null && assets.available() > 0 ) {
					job = assets.request( new URL( CATALOG_PATHS[cursor]!, origin ).href, CATALOG_LIMIT );
				}
				if ( active && cursor === CATALOG_PATHS.length && effects ) select( gameplay!, entities, effects );
			} catch ( error ) {
				failure = `Sound preparation ${CATALOG_PATHS[cursor] ?? "selection"}: ${String( error )}`;
			}
		},
		// What to load, the player's own sounds first.
		paths: () => active ? paths : [],
		// What world entry waits for.
		required: () => active ? required : [],
		ready: () => !active || (!failure && cursor === CATALOG_PATHS.length && effects !== null),
		error: () => failure,
		/*
		================
		dispose
		================
		*/
		dispose() {
			disposed = true;
			if ( job !== null ) assets.cancel( job );
			job = null;
			required = paths = [];
			characters.clear();
		}
	};
}
