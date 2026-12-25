/*
===========================================================================

decor-of.ts - which character wears what

Port-only, custom (contracts/decor.ts). The name line, the chat and the
characters all look a player up by name. The roster holds only those who are
online and wear something, so reading through it costs less than an index.

===========================================================================
*/
import type { CharacterDecor, DecorLights, DecorPictures, DecorRoster } from "@/engine/contracts/decor";
import type { EntityState } from "@/engine/contracts/world";

/*
================
decorOf

What a player wears; nothing for anything else.
================
*/
export function decorOf(
	entity: Pick<EntityState, "kind" | "name">,
	roster: DecorRoster | undefined
): CharacterDecor | undefined {
	if ( !roster?.worn.length || !entity.name || entity.kind !== "player" && entity.kind !== "local-player" ) {
		return undefined;
	}
	return roster.worn.find( worn => worn.name === entity.name );
}

/*
================
weaponLightsOf

The lights of a player's weapon, as far as their sheets are known.
================
*/
export function weaponLightsOf(
	entity: Pick<EntityState, "kind" | "name">,
	roster: DecorRoster | undefined,
	pictures: DecorPictures | undefined
): DecorLights | undefined {
	const worn = decorOf( entity, roster )?.weapon;
	return worn && pictures?.lights( worn.sheet );
}
