/*
===========================================================================

portrait-source.ts - what a portrait or the doll borrows from the world

Builds a portrait's source from the same retained models and textures the
world actor uses: the character, its own model parts (compound
attachments: hair and equipment) and its worn items' glows. Native
portraits and the inventory doll own a separate CCObjCharacter built from
the appearance (CIFQuickPartySlot_SetPortraitModel 5B9DF0, +0x3E0), and its
RebuildCompositeModel (8EADC0, vtable slot 7 of CCObjCharacter,
CIFCharacterWnd and CPSCharacterSelect::SCharacterInfo) runs
RefreshVisualAttachments 8EAA90, whose ApplyWeaponGlow 8EA960 attaches a
rare item's itemrare.txt effects: the doll shows them. Skill and buff
effects are decorations of the world entity and never reach it.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";
import type { PortraitPart, PortraitSource } from "@/engine/contracts/portrait";
import { isEffectProgramModel } from "@/engine/foundation/assets/effect-programs";
import { characterBindBounds } from "@/engine/foundation/animation/character-pick-volume";
import type { PickBounds } from "@/engine/foundation/rendering/picking";
import type { ActorPublication } from "./actor-publication";
import type { CharacterModels } from "./character-models";

// An equipment socket's name (equipment-sockets.ts).
const EQUIPMENT_SOCKET_PREFIX = "equipment:";
// The clip the doll frames by when none is previewed.
const STAND_CLIP = "stand";

/*
================
createPortraitSources
================
*/
export function createPortraitSources( publication: ActorPublication, models: CharacterModels ) {
	/*
	================
	part

	A portrait part for actor from its resident model; undefined when the
	model is not resident.
	================
	*/
	function part( actor: CharacterActor ): PortraitPart | undefined {
		const resource = models.get( actor.model );
		return resource ? { actor, model: resource.model, images: resource.images } : undefined;
	}

	/*
	================
	compoundChild

	Whether child is a compound part of an actor in parents, not yet taken.
	================
	*/
	function compoundChild( child: CharacterActor, parents: ReadonlySet<number> ): boolean {
		if ( parents.has( child.gid ) || child.attachment?.basis !== "compound" ) return false;
		return parents.has( child.attachment.gid ) && models.has( child.model );
	}

	/*
	================
	compoundParts

	The nested private-skeleton attachments of gid, without borrowing
	unrelated actors; parents grows by each taken part.
	================
	*/
	function compoundParts( candidates: readonly CharacterActor[], parents: Set<number>, children: PortraitPart[] ) {
		for ( let previous = -1; previous !== parents.size; ) {
			previous = parents.size;
			for ( const child of candidates ) {
				if ( !compoundChild( child, parents ) ) continue;
				children.push( part( child )! );
				parents.add( child.gid );
			}
		}
	}

	/*
	================
	wornEffect

	Whether child is a worn item's effect: a rare weapon's itemrare rows
	and a garment's ambient set ride an equipment socket of the character,
	and an animated worn handle (an avatar's wings, a garment's own
	skeleton) carries its ambient set on its own bones, emitted onto the
	handle's actor. Port-only, not native: a later mall avatar's worn aura
	(equipment-appearance.ts avatarEffects, the Blue Soulknight's flames)
	rides the wearer's own bones; the emitter marks it worn, so it follows
	the doll as the item's glow does, where a skill or buff decoration on
	the same bone never does. v1.150 publishes no such aura.
	================
	*/
	function wornEffect( child: CharacterActor, gid: number, parents: ReadonlySet<number> ): boolean {
		if ( !child.attachment || !parents.has( child.attachment.gid ) || !isEffectProgramModel( child.model ) ) {
			return false;
		}
		const onWornHandle = child.attachment.gid !== gid;
		return onWornHandle || child.attachment.worn === true ||
			!!child.attachment.bone?.startsWith( EQUIPMENT_SOCKET_PREFIX );
	}

	/*
	================
	wornEffects

	The worn items' effects belong to the composite the native doll
	rebuilds (8EAA90), so they follow it; effects the world hung on the
	character itself (skill and buff decorations) are no part of the
	composite and stay out. The doll runs no occlusion query, so they draw
	without the world's deferred-particle gate.
	================
	*/
	function wornEffects(
		candidates: readonly CharacterActor[],
		gid: number,
		parents: ReadonlySet<number>,
		children: PortraitPart[]
	) {
		for ( const child of candidates ) {
			if ( !wornEffect( child, gid, parents ) ) continue;
			const resource = models.get( child.model );
			if ( !resource ) continue;
			const actor = { ...child, deferredParticle: undefined };
			children.push( { actor, model: resource.model, images: resource.images, effect: true } );
		}
	}

	return {
		/*
		================
		portraitSource

		The portrait of gid. A ride lives only among the world actors, never
		the portrait copies: the viewer's mounted doll reads the world.
		Port-only (the viewer's riding uniques): a linked ride is the one
		actor that picks as its rider (presentation-auxiliary.ts). Seated
		(mode 0) the ride is the root and the rider keeps mountedOn, so the
		preview seats it on the saddle as the world does; a fixed (1) or
		copying (2) ride draws beside it as a child.
		================
		*/
		portraitSource( gid: number, withRide = false ): PortraitSource | null {
			const portraits = publication.portraitSnapshots.index, actors = publication.actors();
			const portrait = !withRide && portraits.has( gid );
			const actor = (portrait ? portraits.get( gid ) : undefined) ?? actors.find( a => a.gid === gid );
			const self = actor && part( actor );
			if ( !actor || !self ) return null;
			const candidates = portrait ? [ ...portraits.values() ] : actors;
			const children: PortraitPart[] = [], parents = new Set( [ gid ] );
			compoundParts( candidates, parents, children );
			wornEffects( candidates, gid, parents, children );
			const ride = withRide ? candidates.find( a => a.pickOwner === gid && a.gid !== gid ) : undefined;
			const ridePart = ride && part( ride );
			if ( ridePart && actor.mountedOn === ride!.gid ) return { ...ridePart, children: [ self, ...children ] };
			if ( ridePart ) children.push( ridePart );
			return { ...self, children };
		},
		/*
		================
		bindBounds

		Port-only (the 3D viewer's framing): the actor model's bounds in the
		first frame of the clip the doll plays (portrait.ts: the preview
		clip, else "stand"), in model space and unscaled as the doll draws
		it; null before the model is resident. Evaluates a pose: call once.
		================
		*/
		bindBounds( gid: number ): PickBounds | null {
			const actor = publication.actors().find( a => a.gid === gid );
			const resource = actor && models.get( actor.model );
			if ( !actor || !resource ) return null;
			const stand = resource.model.clips.find( c => c.name === STAND_CLIP )?.name;
			return characterBindBounds( resource.model, actor.previewClip ?? stand ?? actor.clip ?? "" );
		}
	};
}

export type PortraitSources = ReturnType<typeof createPortraitSources>;
