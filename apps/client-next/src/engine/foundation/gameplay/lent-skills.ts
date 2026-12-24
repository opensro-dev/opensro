/*
===========================================================================

lent-skills.ts - the skills a character may cast without having learned them

Port-only, not native to v1.150. Two things lend a skill: a worn Devil's
Spirit (spirit-skills.ts, a list the server sends) and a socket stone in a
worn, unbroken item (#3911). Every place that asks whether a skill may be
cast, bound or dragged asks here, so they cannot disagree. The server owns
the rule (domain/item_sockets.go InventoryRow.lends) and checks each cast.

===========================================================================
*/
import type { GameplayState, InventoryItem } from "@/engine/contracts/gameplay";
import { EQUIPMENT_SLOT_COUNT } from "./item-activation";

type SkillHolder = Partial<Pick<GameplayState, "skills" | "spiritSkills" | "inventory">>;

/*
================
itemLendsSocketSkill

The HUD asks for any skill, the hotbar for a specific one. A saved stone
can outlive the shard setting. Only the published table supplies a skill.
================
*/
export function itemLendsSocketSkill( item: InventoryItem, id?: number ): boolean {
	if ( item.slot < 0 || item.slot >= EQUIPMENT_SLOT_COUNT || item.durability === 0 ) return false;
	return !!item.sockets?.some( socket => !!socket.skill && (id === undefined || socket.skill === id) );
}

/*
================
socketSkillLent

Whether a stone in worn, unbroken equipment lends the skill. Rows are the
presented ones: a socket names its skill only on a shard with the setting.
================
*/
export function socketSkillLent( inventory: Iterable<InventoryItem>, id: number ): boolean {
	for ( const item of inventory ) {
		if ( itemLendsSocketSkill( item, id ) ) return true;
	}
	return false;
}

/*
================
castableSkill

Learned, or lent by the worn Spirit or a worn stone.
================
*/
export function castableSkill( holder: SkillHolder, id: number ): boolean {
	return !!holder.skills?.includes( id ) || !!holder.spiritSkills?.includes( id ) ||
		socketSkillLent( holder.inventory ?? [], id );
}
