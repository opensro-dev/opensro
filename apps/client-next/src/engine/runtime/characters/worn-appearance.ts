/*
===========================================================================

worn-appearance.ts - what a character wears

The dress half of a character's resolve: a disguise's reference look, or
the worn equipment and avatars (a Devil's Spirit costume over them)
assembled into parts, the wearer's suit-socket candidates warmed, and a
character never drawn kept unseen while its parts load. It fills the
resolve's Dressed record; a dress that cannot be shown keeps the look last
displayed (keepPrevious).

===========================================================================
*/
import { nearestSeat } from "@/engine/foundation/gameplay/tavern-dining";
import {
	costumeArmsAway,
	spiritCostumeAvatars,
	visualChangeAvatars
} from "@/engine/foundation/animation/visual-changes";
import { berserkSuit, suitRow } from "@/engine/foundation/animation/berserk-suit";
import { castAnimating } from "@/engine/foundation/animation/auxiliary-motion";
import { defaultWearFrozen } from "@/engine/foundation/animation/default-wear-policy";
import { stallAttachments } from "@/engine/foundation/animation/emote";
import { assembleEquipmentAppearance, bodyPrefix } from "@/engine/foundation/animation/equipment-appearance";
import { fortressAppearance } from "@/engine/foundation/animation/fortress-appearance";
import { referenceAppearanceItems } from "@/engine/foundation/animation/reference-appearance";
import { readyThenWarm, suitBagKey, suitSocketParts } from "@/engine/foundation/animation/suit-socket";
import { dressedAvatars } from "@/engine/foundation/gameplay/avatar-socket";
import { STALL_TITLE_MODE } from "@/engine/foundation/gameplay/interaction-approach";
import type { ModelParticle } from "@/engine/foundation/animation/model-particles";
import type { EntityState } from "@/engine/contracts/world";
import type { Auxiliary } from "./internal/character-state";
import type { ActorAppearance, ActorFrame, ActorOwner, ActorPass } from "./internal/presentation-contract";
import type { AppearanceRetained } from "./internal/presentation-retention";

// How long a character that was never drawn waits, unseen, for its worn
// parts before it shows its bare body after all. The original loads a
// character's parts with the character (synchronously), so it never shows
// one undressed; this port loads them one at a time, and a crowd seen for
// the first time stood naked for seconds. Several clients logging in at
// once stretch every cold outfit's fetch the same way (#4472), so the
// wait lasts while each part can still arrive; a part gone for the page
// never arrives and ends it at once (outfitWait). A residency budget that
// never admits a part must not hide the wearer for good.
const OUTFIT_WAIT_SECONDS = 20;
// Waits of characters that left before they were drawn are dropped once the
// book holds this many, oldest first.
const MAX_OUTFIT_WAITS = 512;
// The worn visual slots are 0..8; the rest of the inventory draws nothing.
const VISUAL_SLOTS = 9;
// Appearance state words: the body visual and the title mode.
const APPEARANCE_BODY_VISUAL = 2;
const APPEARANCE_TITLE_MODE = 6;
// The body visual of a Chinese character in Hwan, which wears its Hwan hair.
const HWAN_BODY_VISUAL = 1;
const CHINESE_BODY_PREFIX = "CHAR_CH_";
// A male body's codename carries this mark (a disguise's look follows it).
const MALE_CODENAME_MARK = "_MAN_";
// The default-wear language when the dress manifest names none (0..5,
// presentation-catalog.ts); not Korean, so default wear never freezes.
const DEFAULT_WEAR_LANGUAGE = 4;
// A character dresses once the roster, npc and mission manifests are
// admitted (PRESENTATION_MANIFESTS order).
const WORN_MANIFESTS = 3;
// No arena team (fortress-appearance.ts), and no fortress clothes.
const NO_ARENA_TEAM = 255;
const NO_FORTRESS_INDEX = -1;

type Resource = ActorAppearance["resource"];
type AssemblyInput = Parameters<typeof assembleEquipmentAppearance>[0];

/*
================
Dressed

What a character's resolve shows, as its dress leaves it: the model and
its dependencies, the commits the actor phase applies (undefined keeps
the last displayed ones), whether the resolve can be retained (steady),
and the worn parts a steady resolve replays.
================
*/
export interface Dressed {
	model: string;
	dependencies: readonly string[];
	auxiliaryCommit: readonly Auxiliary[] | undefined;
	particleCommit: readonly ModelParticle[] | undefined;
	overrideCommit: readonly number[] | undefined;
	defaultWearCommit: readonly string[] | undefined;
	steady: boolean;
	wornModels: readonly string[] | undefined;
	wornAssembly: AppearanceRetained["assembly"];
}

/*
================
WornInputs

Every input the worn assembly and its signature read, read once.
================
*/
interface WornInputs {
	readonly equipment: ReturnType<ActorOwner["wornEquipment"]>;
	readonly avatars: AssemblyInput["avatars"];
	// What the local wearer may put on next: its Spirit's costume and its
	// Berserk look's suit.
	readonly warmCostumes: readonly (AssemblyInput["avatars"] | undefined)[];
	readonly arms: boolean;
	readonly hidden: boolean;
	readonly hwanHair: boolean;
	readonly mounted: boolean;
	readonly freezeWear: boolean;
	readonly player: boolean;
	readonly attachmentsHidden: boolean;
	readonly fortressIndex: number;
	readonly enchantSparks: boolean;
	readonly jobSuitHidesArmor: boolean;
	readonly moonlitThiefSuit: boolean;
}

/*
================
isPlayer
================
*/
function isPlayer( entity: EntityState ): boolean {
	return entity.kind === "player" || entity.kind === "local-player";
}

/*
================
wornSignature

The slot, item and plus of every worn visual slot, as the appearance
signature compares them. Built every frame, because an in-place edit of
the list must still change the signature, but with one string and no
intermediate arrays.
================
*/
function wornSignature( equipment: readonly { slot: number; refObjId: number; plus: number; }[] ): string {
	let text = "";
	for ( let itemIndex = 0; itemIndex < equipment.length; itemIndex++ ) {
		const item = equipment[itemIndex]!;
		// The original positive test: a NaN slot is not a visual slot.
		if ( !(item.slot >= 0 && item.slot < VISUAL_SLOTS) ) continue;
		text += (text ? ";" : "") + item.slot + "," + item.refObjId + "," + item.plus;
	}
	return text;
}

/*
================
avatarSignature

The avatar item ids, built like wornSignature.
================
*/
function avatarSignature( avatars: readonly { refObjId: number; }[] ): string {
	let text = "";
	for ( let index = 0; index < avatars.length; index++ ) {
		text += (index ? ";" : "") + avatars[index]!.refObjId;
	}
	return text;
}

/*
================
signatureOf

Everything a worn assembly is built from, as one string: a change in any
of it rebuilds the assembly. The local wearer's also carries its suit bag
and its Spirit's costume, which its warm list is built from.
================
*/
function signatureOf( inputs: WornInputs, local: boolean ): string {
	const flags = inputs.fortressIndex + ":" + Number( inputs.freezeWear ) + ":" + Number( inputs.enchantSparks ) +
		":" + Number( inputs.jobSuitHidesArmor ) + ":" + Number( inputs.moonlitThiefSuit ) + ":" +
		Number( inputs.mounted ) + ":" + Number( inputs.hwanHair ) + ":" + Number( inputs.hidden ) + ":" +
		Number( inputs.attachmentsHidden ) + ":";
	const worn = flags + wornSignature( inputs.equipment ) + "|" + avatarSignature( inputs.avatars );
	if ( !local ) return worn;
	const costume = inputs.warmCostumes.map( rows => rows?.map( row => row.refObjId ).join( "," ) ?? "" ).join( ";" );
	return worn + "|" + suitBagKey( inputs.equipment ) + "|" + costume;
}

/*
================
createWornAppearance
================
*/
export function createWornAppearance( owner: ActorOwner ) {
	// The local wearer's suit-socket candidates' parts (suitSocketParts),
	// rebuilt with its appearance and warmed every frame.
	let socketWarm: readonly string[] = [];
	// When each character still waiting for its first dressed frame began
	// to wait (outfitWait), by gid.
	const outfitWaits = new Map<number, number>();

	/*
	================
	outfitWait

	True while a character that has never been drawn should stay unseen
	until its worn parts are in: every part can still arrive (hopeless is
	false), and it has waited less than OUTFIT_WAIT_SECONDS. A failure
	that retries (resources.ts CHARACTER_RETRY_SECONDS) never ends the
	wait: at a multi-client login a part's first answer is routinely one
	transient error, and showing the bare body for it was #4472.
	================
	*/
	function outfitWait( gid: number, hopeless: boolean, seconds: number ): boolean {
		let since = outfitWaits.get( gid );
		if ( since === undefined && outfitWaits.size >= MAX_OUTFIT_WAITS ) {
			outfitWaits.delete( outfitWaits.keys().next().value! );
		}
		if ( since === undefined ) {
			since = seconds;
			outfitWaits.set( gid, since );
		}
		if ( seconds - since < OUTFIT_WAIT_SECONDS && !hopeless ) return true;
		outfitWaits.delete( gid );
		return false;
	}
	/*
	================
	tavernHandsBusy
	================
	*/
	function tavernHandsBusy( entity: EntityState, frame: ActorFrame ): boolean {
		const game = frame.gameplay;
		if ( !game ) return false;
		// Keep both players unarmed through each visit, including the final
		// impact. Only the participants on this board should change dress.
		if ( game.darts?.Game?.Players.some( p => p.GID === entity.gid ) ) return true;
		return entity.movementMode === 4 && game.boat === 1 &&
			nearestSeat( entity.gid === game.localGid && game.pose ? game.pose : entity ) >= 0;
	}
	// Both tavern actions and idle Devil's Spirit costumes put away hand items.
	function armsAway( entity: EntityState, frame: ActorFrame ): boolean {
		// Also used by appearanceStamp so the cache invalidates on entry and exit.
		if ( tavernHandsBusy( entity, frame ) ) return true;
		const costumed = visualChangeAvatars(
			entity.gid,
			frame.gameplay?.attachedEffects,
			owner.published.dress.visualChanges
		) !== undefined;
		const casting = castAnimating(
			frame.castByActor.get( entity.gid ),
			frame.actionLayersByActor.get( entity.gid )?.length ?? 0
		);
		return costumeArmsAway( costumed, casting );
	}
	/*
	================
	keepPrevious

	A dress that cannot be shown keeps the look last displayed, when its
	sources can still be planned, and its commits; else the bare body.
	================
	*/
	function keepPrevious( entity: EntityState, resource: Resource, dressed: Dressed ): void {
		const { displayedDependencies, output, resources } = owner;
		const previous = output.displayed.get( entity.gid ), paths = displayedDependencies.get( entity.gid );
		if ( !previous || !paths || !resources.plan( paths ) ) {
			dressed.model = resource.glb;
			return;
		}
		dressed.auxiliaryCommit = undefined;
		dressed.overrideCommit = undefined;
		dressed.particleCommit = undefined;
		dressed.defaultWearCommit = undefined;
		dressed.dependencies = paths;
		dressed.model = previous.model;
	}
	/*
	================
	dressDisguise

	CICharactor_EquipReferenceAppearance: the random look's items go
	through the ordinary slot visuals and compound refresh.
	================
	*/
	function dressDisguise(
		entity: EntityState,
		resource: Resource,
		frame: ActorFrame,
		disguise: NonNullable<ReturnType<ActorOwner["referenceAppearances"]["get"]>>,
		dressed: Dressed
	): void {
		const { published, renderer, resources } = owner, { nativeServerName } = frame;
		dressed.steady = false;
		const parts = assembleEquipmentAppearance( {
			resource,
			dress: published.dress,
			equipment: referenceAppearanceItems(
				disguise,
				resource.codename.includes( MALE_CODENAME_MARK ),
				published.itemIds
			),
			avatars: [],
			hwanHair: false,
			mounted: entity.mountedOn !== undefined,
			weaponHidden: false,
			shieldHidden: false,
			attachmentsHidden: false,
			fortressIndex: NO_FORTRESS_INDEX,
			player: isPlayer( entity ),
			ownerless: false,
			committedWear: [],
			freezeWear: nativeServerName !== undefined &&
				defaultWearFrozen( published.dress.defaultWearLanguage ?? DEFAULT_WEAR_LANGUAGE, nativeServerName )
		} ).parts;
		const paths = [ resource.glb, ...parts.map( part => part.model ) ];
		if ( !resources.plan( paths ) ) return keepPrevious( entity, resource, dressed );
		dressed.model = `assembly:disguise:${resource.glb}:${JSON.stringify( parts )}`;
		renderer.setCharacterAssembly( dressed.model, resource.glb, parts );
		dressed.dependencies = paths;
	}
	/*
	================
	fortressIndexOf

	The fortress clothes a player wears, decided against the local
	player's team and guild; none for anyone else.
	================
	*/
	function fortressIndexOf( entity: EntityState, frame: ActorFrame, pass: ActorPass, player: boolean ): number {
		const local = pass.localEntity, { gameplay } = frame;
		if ( !player || !local ) return NO_FORTRESS_INDEX;
		const guild = gameplay?.social?.guild?.id ?? 0;
		return fortressAppearance(
			owner.states.get( entity.gid )?.fortressIndex ?? NO_FORTRESS_INDEX,
			local.arenaTeam ?? NO_ARENA_TEAM,
			entity.arenaTeam ?? NO_ARENA_TEAM,
			frame.normalFortressClothes,
			gameplay?.fortress,
			guild,
			entity.gid === gameplay?.localGid ? guild : entity.guildId ?? 0,
			gameplay?.social?.alliances?.map( alliance => alliance.id ) ?? []
		);
	}
	/*
	================
	wornInputs

	Every input of a character's worn assembly, read in the order the
	resolve always read them.
	================
	*/
	function wornInputs(
		entity: EntityState,
		resource: Resource,
		frame: ActorFrame,
		pass: ActorPass,
		costumes: Pick<WornInputs, "avatars" | "warmCostumes">
	): WornInputs {
		const { effects, presentationState, published, renderer, states, wornEquipment } = owner, { gameplay } = frame;
		const equipment = wornEquipment( entity, gameplay );
		const arms = armsAway( entity, frame ), player = isPlayer( entity );
		const hidden = effects.appearance( entity.gid ).weaponHidden || arms;
		const hwanHair = entity.appearanceState?.[APPEARANCE_BODY_VISUAL] === HWAN_BODY_VISUAL &&
			resource.codename.startsWith( CHINESE_BODY_PREFIX ) &&
			!berserkSuit( entity, gameplay?.berserkLooks, published.dress.berserkLooks );
		const language = published.dress.defaultWearLanguage ?? DEFAULT_WEAR_LANGUAGE;
		// An emote or a stall keeper's greeting empties the hands (emote.ts).
		const attachmentsHidden = tavernHandsBusy( entity, frame ) ||
			!!presentationState.idleStates.get( entity.gid )?.attachmentsHidden ||
			stallAttachments(
				player,
				entity.appearanceState?.[APPEARANCE_TITLE_MODE] === STALL_TITLE_MODE,
				!!states.get( entity.gid )?.dead
			);
		return {
			...costumes,
			equipment,
			arms,
			hidden,
			hwanHair,
			mounted: entity.mountedOn !== undefined,
			freezeWear: defaultWearFrozen( language, frame.nativeServerName ),
			player,
			attachmentsHidden,
			fortressIndex: fortressIndexOf( entity, frame, pass, player ),
			enchantSparks: renderer.enchantSparks?.() === true,
			// Port-only, not native: the server's SRO_JOB_SUIT_HIDES_ARMOR.
			jobSuitHidesArmor: gameplay?.jobSuitHidesArmor === true,
			// Port-only, not native: the server's SRO_MOONLIT_THIEF_SUIT.
			moonlitThiefSuit: gameplay?.moonlitThiefSuit === true
		};
	}
	/*
	================
	assembleWorn

	The worn assembly of these inputs, over the given equipment and
	avatars (the worn ones, a suit candidate's, or the Spirit's costume).
	================
	*/
	function assembleWorn(
		resource: Resource,
		inputs: WornInputs,
		wear: Pick<AssemblyInput, "equipment" | "avatars" | "committedWear">
	) {
		return assembleEquipmentAppearance( {
			...wear,
			resource,
			dress: owner.published.dress,
			hwanHair: inputs.hwanHair,
			mounted: inputs.mounted,
			weaponHidden: inputs.hidden,
			shieldHidden: inputs.arms,
			attachmentsHidden: inputs.attachmentsHidden,
			fortressIndex: inputs.fortressIndex,
			player: inputs.player,
			ownerless: false,
			freezeWear: inputs.freezeWear,
			enchantSparks: inputs.enchantSparks,
			jobSuitHidesArmor: inputs.jobSuitHidesArmor,
			moonlitThiefSuit: inputs.moonlitThiefSuit
		} );
	}
	/*
	================
	warmSuitSocket

	The wearer's suit and cape candidates: the parts each would wear in the
	suit socket are warmed now, so a dress swaps the outfit the moment it
	lands instead of a load later. Only suits published for this body: the
	other race's or sex's suit in the bag can never be worn (suit-socket.ts).
	The worn Spirit's costume warms with them, so the skin swaps the moment
	its buff lands (#5820), and a running Berserk look's suit does.
	================
	*/
	function warmSuitSocket( resource: Resource, inputs: WornInputs ): void {
		const { dress } = owner.published, body = bodyPrefix( resource.codename );
		const fits = ( row: { readonly refObjId: number; } ) =>
			dress.equipment?.[String( row.refObjId )]?.bodies[body] !== undefined;
		socketWarm = suitSocketParts(
			inputs.equipment,
			fits,
			candidate =>
				assembleWorn( resource, inputs, { equipment: candidate, avatars: inputs.avatars, committedWear: [] } )
					.parts.map( part => part.model )
		);
		for ( const avatars of inputs.warmCostumes ) {
			if ( !avatars ) continue;
			const costume = { equipment: inputs.equipment, avatars, committedWear: [] };
			socketWarm = [
				...socketWarm,
				...assembleWorn( resource, inputs, costume ).parts.map( part => part.model )
			];
		}
	}
	/*
	================
	appearanceFor

	The character's worn appearance: kept while its resource, the
	published dress and items and its signature hold, else assembled
	again (and the resolve is no longer steady). The local wearer's parts
	own the next free load slot: a fresh equip must not wait behind
	unrelated character assets.
	================
	*/
	function appearanceFor(
		entity: EntityState,
		resource: Resource,
		inputs: WornInputs,
		local: boolean,
		dressed: Dressed
	) {
		const { appearances, published, resources, states } = owner, signature = signatureOf( inputs, local );
		const kept = appearances.get( entity.gid );
		const same = kept && kept.resource === resource && kept.dress === published.dress &&
			kept.items === published.items && kept.signature === signature;
		if ( same ) return kept;
		dressed.steady = false;
		const committed = states.get( entity.gid )?.defaultWear;
		const committedWear = committed?.resource === resource ? committed.keys : [];
		const assembly = assembleWorn( resource, inputs, {
			equipment: inputs.equipment,
			avatars: inputs.avatars,
			committedWear
		} );
		if ( local ) warmSuitSocket( resource, inputs );
		const { parts } = assembly;
		const particles: ModelParticle[] = [ ...(resource.ambientParticles ?? []), ...assembly.particles ];
		const appearance = {
			resource,
			dress: published.dress,
			items: published.items,
			signature,
			defaultWear: assembly.defaultWear,
			particles,
			parts,
			auxiliary: assembly.auxiliary,
			avatarIds: assembly.avatarIds,
			model: `assembly:${resource.glb}:${JSON.stringify( parts )}`,
			dependencies: [ resource.glb, ...parts.map( part => part.model ) ]
		};
		appearances.set( entity.gid, appearance );
		if ( local ) resources.prioritize( appearance.dependencies );
		return appearance;
	}
	/*
	================
	partsGone

	Whether a worn part can never arrive this page (resources.gone).
	================
	*/
	function partsGone( parts: readonly { readonly model: string; }[] ): boolean {
		const { resources } = owner;
		for ( let partIndex = 0; partIndex < parts.length; partIndex++ ) {
			if ( resources.gone( parts[partIndex]!.model ) ) return true;
		}
		return false;
	}
	/*
	================
	wearParts

	The worn parts first: the wearer's suit-socket candidates are warmed
	only once its own outfit is ready (suit-socket.ts). A character never
	drawn before waits unseen for its parts instead of showing its bare
	body (outfitWait: false hides it); one already drawn keeps its
	previous look. The wait ends early only when a part can never arrive.
	================
	*/
	function wearParts(
		entity: EntityState,
		appearance: ReturnType<typeof appearanceFor>,
		local: boolean,
		seconds: number,
		dressed: Dressed
	): boolean {
		const { output, renderer, resources } = owner, worn = appearance.parts, gid = entity.gid;
		dressed.wornModels = worn.map( part => part.model );
		const ready = readyThenWarm( resources, dressed.wornModels, local ? socketWarm : [] );
		const hopeless = partsGone( worn );
		if ( !ready && !output.displayed.has( gid ) && outfitWait( gid, hopeless, seconds ) ) return false;
		if ( !ready ) {
			dressed.steady = false;
			keepPrevious( entity, appearance.resource, dressed );
			return true;
		}
		outfitWaits.delete( gid );
		dressed.auxiliaryCommit = appearance.auxiliary;
		dressed.overrideCommit = appearance.avatarIds;
		dressed.particleCommit = appearance.particles;
		dressed.defaultWearCommit = appearance.defaultWear;
		if ( !worn.length ) return true;
		dressed.model = appearance.model;
		renderer.setCharacterAssembly( dressed.model, appearance.resource.glb, worn );
		dressed.wornAssembly = worn;
		dressed.dependencies = appearance.dependencies;
		return true;
	}
	/*
	================
	dressWorn

	A character's worn equipment and avatars, assembled and worn. The
	fortress clothes it wears are remembered on its state; a change of
	them is no steady resolve.
	================
	*/
	function dressWorn(
		entity: EntityState,
		resource: Resource,
		frame: ActorFrame,
		pass: ActorPass,
		dressed: Dressed,
		costumes: Pick<WornInputs, "avatars" | "warmCostumes">
	): boolean {
		const local = entity.gid === frame.gameplay?.localGid;
		const inputs = wornInputs( entity, resource, frame, pass, costumes );
		const state = owner.states.get( entity.gid );
		if ( state?.fortressIndex !== inputs.fortressIndex ) dressed.steady = false;
		if ( state ) state.fortressIndex = inputs.fortressIndex;
		const appearance = appearanceFor( entity, resource, inputs, local, dressed );
		return wearParts( entity, appearance, local, frame.seconds, dressed );
	}
	/*
	================
	dressBody

	Which dress the body takes. 85C060: a monster skin is its own body and
	the wearer's items are set aside; a disguise wears its reference look;
	anyone else wears its items once the dress is published. Port-only
	(SRO_NASRUN, #4384): a worn Devil's Spirit has no worn model to dress;
	it shows through its lent skills' effects, and while one of them is
	attached its costume replaces the worn avatars (#4407,
	visual-changes.ts). The costume the local wearer's Spirit can put on is
	known before its buff lands: its signature carries it, so wearing or
	removing the Spirit rebuilds the warm list with it (#5820). A Berserk
	look's suit (berserk-suit.ts) comes before both: the later tables put
	the Berserk body above every costume.
	================
	*/
	function dressBody(
		entity: EntityState,
		resource: Resource,
		frame: ActorFrame,
		pass: ActorPass,
		dressed: Dressed
	) {
		const { activeSkin, published, referenceAppearances } = owner, { gameplay } = frame;
		const local = entity.gid === gameplay?.localGid;
		const disguise = referenceAppearances.get( entity.gid );
		const costume = visualChangeAvatars( entity.gid, gameplay?.attachedEffects, published.dress.visualChanges );
		const spiritCostume = local ?
			spiritCostumeAvatars( gameplay?.spiritSkills, published.dress.visualChanges ) :
			undefined;
		const suits = published.dress.berserkLooks, suit = berserkSuit( entity, gameplay?.berserkLooks, suits );
		// Warmed as the Spirit's costume is: before the Berserk that wears it.
		const lookCostume = local ? suitRow( gameplay?.berserkLooks?.[entity.gid], suits ) : undefined;
		const skin = activeSkin( entity );
		if ( skin && !skin.player ) return true;
		if ( disguise ) {
			dressDisguise( entity, resource, frame, disguise, dressed );
			return true;
		}
		const avatars = skin ? [] : suit ?? costume ?? dressedAvatars( entity.avatars ?? [] );
		const wears = !!skin || local || !!entity.equipment || avatars.length > 0;
		if ( !wears || published.manifest < WORN_MANIFESTS ) return true;
		return dressWorn( entity, resource, frame, pass, dressed, {
			avatars,
			warmCostumes: [ spiritCostume, lookCostume ]
		} );
	}

	return {
		armsAway,
		/*
		================
		replayParts

		A steady resolve's worn parts, asked again: false when one is not
		ready, which runs the resolve in full.
		================
		*/
		replayParts( parts: readonly string[], gid: number ): boolean {
			const { resources } = owner;
			if ( !readyThenWarm( resources, parts, [] ) ) return false;
			outfitWaits.delete( gid );
			return true;
		},
		/*
		================
		dress

		Dress the body into dressed. False when a character never drawn
		should stay unseen this frame. A failure is reported and keeps the
		previous look.
		================
		*/
		dress(
			entity: EntityState,
			resource: Resource,
			frame: ActorFrame,
			pass: ActorPass,
			dressed: Dressed
		): boolean {
			try {
				return dressBody( entity, resource, frame, pass, dressed );
			} catch ( error ) {
				dressed.steady = false;
				owner.output.failure = String( error );
				owner.output.failureCause = error;
				keepPrevious( entity, resource, dressed );
				return true;
			}
		}
	};
}
