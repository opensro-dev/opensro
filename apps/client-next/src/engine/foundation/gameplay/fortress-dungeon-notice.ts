/*
===========================================================================

fortress-dungeon-notice.ts - the Cave of Discipline refusals v1.150 leaves silent

The cave's three doors (0x71E1 actions 0x1D query, 0x1E create, 0x1F
enter) answer a refusal as [action][2][low byte of the native 0x28xx
code] (apps/server game/action/fortress_dungeon.go). The v1.150 fortress
notice table (category 0x1E) routes only the codes up to 0x3C, so the
cave's own refusals printed nothing and the window stayed on its waiting
line (#6794). The cave window is the port's own (#5880), so its refusals
speak its port-only English (foundation/ui/fortress-copy.ts) like the
rest of the window.

===========================================================================
*/
import type { FortressServiceReply } from "@/engine/foundation/gameplay/fortress-services";
import {
	FORTRESS_DUNGEON_CREATE,
	FORTRESS_DUNGEON_ENTER,
	FORTRESS_DUNGEON_QUERY
} from "@/engine/foundation/gameplay/fortress-services";
import type { SystemNotice } from "@/engine/foundation/gameplay/system-notices";

// The cave's refusal codes, as the server's dungeon door constants name
// them (fortress_dungeon.go): the union and holder check, the creating
// role, the missing row or world, the day's creations, a cave already
// standing, a layer that would not open, an entry condition, a full
// layer, and the closed war window. 0x42 answers both "the world is not
// served" and "no cave stands" (fortress_dungeon.go), so its line says
// "right now" rather than naming a reason. Codes the v1.150 table
// already routes (0x06 not the holder, 0x0B no guild, 0x0E points
// short, 0x0F gold short, 0x02/0x03 unknown/invalid) are deliberately
// absent.
const REFUSAL_KEYS = {
	0x3d: "UIIT_PORT_FORTRESS_DUNGEON_ERR_ALLY",
	0x3e: "UIIT_PORT_FORTRESS_DUNGEON_ERR_ROLE",
	0x42: "UIIT_PORT_FORTRESS_DUNGEON_ERR_MISSING",
	0x43: "UIIT_PORT_FORTRESS_DUNGEON_ERR_DAILY",
	0x44: "UIIT_PORT_FORTRESS_DUNGEON_ERR_OPEN",
	0x45: "UIIT_PORT_FORTRESS_DUNGEON_ERR_FAILED",
	0x48: "UIIT_PORT_FORTRESS_DUNGEON_ERR_CONDITION",
	0x49: "UIIT_PORT_FORTRESS_DUNGEON_ERR_FULL",
	0x4b: "UIIT_PORT_FORTRESS_DUNGEON_ERR_WAR"
} as const;

/*
================
fortressDungeonNotice

The line a cave door's refusal shows, or null when the ordinary
fortress notices already cover it (a code the map does not name) or the
answer is another action's.
================
*/
export function fortressDungeonNotice( service: FortressServiceReply | undefined ): SystemNotice | null {
	if ( !service || service.result !== 2 ) return null;
	const caveDoor = service.action === FORTRESS_DUNGEON_QUERY || service.action === FORTRESS_DUNGEON_CREATE ||
		service.action === FORTRESS_DUNGEON_ENTER;
	if ( !caveDoor ) return null;
	const key = (REFUSAL_KEYS as Readonly<Record<number, string>>)[service.error ?? 0];
	return key ? { key, value: 0, nativeType: 0 } : null;
}
