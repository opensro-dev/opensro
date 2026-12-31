/*
===========================================================================

companion-potions.ts - the T dialog's companion recovery preferences

Port-only, not native. The existing transport auto-potion opt-in gates both
companions. Settings are browser-local per server and character; the native
player auto-potion packet remains unchanged. One shared item binding per
recovery kind serves both companions through ordinary validated item use.

===========================================================================
*/
import {
	autoPotionDraft,
	autoPotionDraftChoice,
	autoPotionEntry,
	autoPotionWord,
	defaultAutoPotion
} from "@/engine/foundation/gameplay/auto-potion";
import {
	companionAutoPotion,
	playerVigorAutoPotion,
	transportPotionBlocked,
	TRANSPORT_POTION_RETRY_MS
} from "@/engine/foundation/gameplay/transport-auto-potion";
import type { UiView } from "@/engine/contracts/ui";
import type { CosReference } from "@/engine/foundation/ui/cos-command";
import { petReference } from "@/engine/foundation/ui/pet-training";
import type { AutoPotionDraft } from "@/engine/foundation/gameplay/auto-potion";

export type CompanionPotionChannel = "transport" | "attack" | "vigorHp" | "vigorMp";
export interface CompanionPotionSettings {
	readonly transport: number;
	readonly attack: number;
	readonly vigorHp: number;
	readonly vigorMp: number;
	readonly bindings: AutoPotionDraft;
}

// T and legacy recovery share the transport retry timer. The worker owns
// character and attack-pet recovery while inventory bindings are active.
export function companionRecovery(
	next: UiView,
	references: ReadonlyMap<number, CosReference> | undefined,
	state: ReturnType<ReturnType<typeof createCompanionPotions>["state"]>,
	busy: boolean,
	unified: boolean
) {
	const game = next.gameplay, clock = next.simulationTimeMs ?? 0;
	if ( !game || (unified && !game.sroMacro?.potionOn) ) return null;
	const potionState = state, potionSettings = potionState.saved;
	const potionBlocked = transportPotionBlocked( game ) || busy;
	const potionRetrying = potionState.lastSentMs !== undefined && clock >= potionState.lastSentMs &&
		clock - potionState.lastSentMs < TRANSPORT_POTION_RETRY_MS;
	let use: { readonly slot: number; readonly companionGid?: number; } | null = null;
	if ( !potionBlocked && !potionRetrying ) {
		if (
			!unified && (autoPotionEntry( potionSettings.vigorHp ).enabled ||
				autoPotionEntry( potionSettings.vigorMp ).enabled)
		) {
			use = playerVigorAutoPotion( {
				items: game.inventory,
				quickSlots: game.quickSlots ?? [],
				cooldowns: game.itemCooldowns ?? [],
				settings: potionSettings,
				now: clock,
				lastSentMs: potionState.lastSentMs,
				blocked: potionBlocked,
				vital: game.vitals.find( v => v.gid === game.localGid )
			} );
		}
		if (
			!use && (game.cosRecords?.length ?? 0) > 0 && game.inventory.length > 0 &&
			(unified || (game.quickSlots?.length ?? 0) > 0)
		) {
			use = companionAutoPotion( {
				records: game.cosRecords ?? [],
				potion: unified ? game.sroMacro?.potion : undefined,
				// The worker owns unified attack recovery. Only a living
				// combat pet can have a Resolve effect on its world actor.
				maxima: (game.cosRecords ?? []).map( record => {
					const ref = references?.get( record.refObjId );
					if ( record.band !== 3 || unified || !ref || record.dead || record.hp <= 0 ) {
						return { gid: record.gid, maxHp: ref?.maxHp ?? 0 };
					}
					return {
						gid: record.gid,
						maxHp: petReference(
							ref,
							game.petTraining?.gid === record.gid ? game.petTraining : undefined,
							next.entities.find( e => e.gid === record.gid )?.petResolve,
							clock,
							record.level
						)?.maxHp ?? 0
					};
				} ),
				vitals: game.vitals,
				items: game.inventory,
				quickSlots: game.quickSlots ?? [],
				cooldowns: game.itemCooldowns ?? [],
				settings: potionSettings,
				now: clock,
				lastSentMs: potionState.lastSentMs,
				blocked: potionBlocked
			} );
		}
	}
	return use;
}

const STORAGE_PREFIX = "sro.companion-potions.v1:";
/*
================
defaultCompanionPotions
================
*/
export function defaultCompanionPotions(): CompanionPotionSettings {
	return {
		vigorHp: autoPotionWord( { enabled: false, percent: 50, slot: 1 } ),
		vigorMp: autoPotionWord( { enabled: false, percent: 50, slot: 1 } ),
		transport: autoPotionWord( { enabled: true, percent: 50, slot: 0 } ),
		attack: autoPotionWord( { enabled: true, percent: 50, slot: 0 } ),
		bindings: autoPotionDraft( { ...defaultAutoPotion(), hp: 0, cure: 0 } )
	};
}
/*
================
createCompanionPotions

Drafts are committed only by OK; character changes and reconnects clear the
retry clock so one session's timestamp cannot suppress another's recovery.
================
*/
export function createCompanionPotions( storage: Pick<Storage, "getItem" | "setItem"> | null ) {
	let unifiedDraft = false;
	let scope = "", saved = defaultCompanionPotions(), draft = saved;
	let lastSentMs: number | undefined;
	let tab: "character" | "companion" = "character";
	return {
		/*
 ================
 sync
 ================
 */
		sync( nextScope: string ) {
			if ( scope === nextScope ) return;
			scope = nextScope;
			saved = defaultCompanionPotions();
			lastSentMs = undefined;
			try {
				const raw = scope ? storage?.getItem( STORAGE_PREFIX + scope ) : null;
				if ( raw ) {
					const value = JSON.parse( raw );
					const transport = autoPotionEntry( value.transport ), attack = autoPotionEntry( value.attack );
					if (
						transport.percent > 100 || attack.percent < 1 || attack.percent > 100
					) throw Error( "Invalid companion HP threshold" );
					const bindings = autoPotionDraft( value.bindings );
					// Validate the complete packed binding rather than trusting stored JSON.
					autoPotionEntry( bindings.hp );
					autoPotionEntry( bindings.cure );
					const defaults = defaultCompanionPotions();
					const vigorHp = value.vigorHp ?? defaults.vigorHp, vigorMp = value.vigorMp ?? defaults.vigorMp;
					for ( const word of [ vigorHp, vigorMp ] ) {
						const entry = autoPotionEntry( word );
						if ( entry.percent < 1 || entry.percent > 100 || entry.slot < 1 ) {
							throw Error( "Invalid vigor preference" );
						}
					}
					saved = {
						transport: transport.percent === 0 ?
							autoPotionWord( { ...transport, percent: 1 } ) :
							value.transport,
						attack: value.attack,
						vigorHp,
						vigorMp,
						bindings
					};
				}
			} catch {
				saved = defaultCompanionPotions();
			}
			draft = saved;
		},
		/*
 ================
 begin
 ================
 */
		begin( unified = false ) {
			unifiedDraft = unified;
			draft = saved;
			const entry = autoPotionEntry( saved.transport );
			if ( unified && entry.percent === 100 ) {
				draft = { ...saved, transport: autoPotionWord( { ...entry, percent: 99 } ) };
			}
			tab = "character";
		},
		/*
 ================
 state
 ================
 */
		state() {
			return { saved, draft, lastSentMs, tab };
		},
		/*
 ================
 selectTab
 ================
 */
		selectTab( next: "character" | "companion" ) {
			tab = next;
		},
		/*
 ================
 toggle
 ================
 */
		toggle( key: CompanionPotionChannel | "cure" ) {
			if ( key === "cure" ) {
				const entry = autoPotionEntry( draft.bindings.cure );
				draft = {
					...draft,
					bindings: { ...draft.bindings, cure: autoPotionWord( { ...entry, enabled: !entry.enabled } ) }
				};
			} else {
				const entry = autoPotionEntry( draft[key] );
				draft = { ...draft, [key]: autoPotionWord( { ...entry, enabled: !entry.enabled } ) };
			}
		},
		/*
 ================
 percent
 ================
 */
		step( key: "transport" | "attack", delta: number ) {
			this.percent( key, autoPotionEntry( draft[key] ).percent + delta * (unifiedDraft ? 5 : 1) );
		},
		percent( key: CompanionPotionChannel, value: number ) {
			if ( unifiedDraft && key === "transport" ) value = Math.max( 1, Math.min( 99, value ) );
			const entry = autoPotionEntry( draft[key] );
			if ( !entry.enabled || !Number.isInteger( value ) || value < 1 || value > 100 ) return;
			draft = { ...draft, [key]: autoPotionWord( { ...entry, percent: value } ) };
		},
		/*
 ================
 choice
 ================
 */
		choice( key: "hp" | "cure" | "vigorHp" | "vigorMp", part: "page" | "key", value: number ) {
			if (
				!Number.isInteger( value ) || value < (part === "page" ? 0 : 1) || value > (part === "page" ? 3 : 10)
			) return;
			if ( key === "vigorHp" || key === "vigorMp" ) {
				draft = {
					...draft,
					[key]: autoPotionDraftChoice( { ...draft.bindings, hp: draft[key] }, "hp", part, value ).hp
				};
			} else {
				draft = { ...draft, bindings: autoPotionDraftChoice( draft.bindings, key, part, value ) };
			}
		},
		/*
 ================
 save
 ================
 */
		save() {
			saved = draft;
			try {
				if ( scope ) storage?.setItem( STORAGE_PREFIX + scope, JSON.stringify( saved ) );
			} catch { /* Browser storage can be unavailable; this session still works. */ }
		},
		/*
 ================
 sent
 ================
 */
		sent( now: number ) {
			lastSentMs = now;
		}
	};
}
