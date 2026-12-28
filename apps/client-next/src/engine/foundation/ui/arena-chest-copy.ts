/*
===========================================================================

arena-chest-copy.ts - the Survival Arena reward chest's text

Port-only, not native (SRO_SOOK_SURVIVAL_ARENA): v1.150 has no such window.
Previous and the page count are the words several windows share
(port-copy.ts); an error line is the server's own.

===========================================================================
*/

// Port key -> its English template. tooltipFormat fills the %s arguments
// in order.
export const ARENA_CHEST_COPY = {
	UIIT_PORT_ARENA_TITLE: "Survival Arena",
	UIIT_PORT_ARENA_BODY: "Survival rewards",
	UIIT_PORT_ARENA_STAGE: "Stage %s complete",
	UIIT_PORT_ARENA_KILLS: "Monsters defeated: %s",
	UIIT_PORT_ARENA_REWARDS: "%s rewards",
	UIIT_PORT_ARENA_GOLD: "Gold: %s",
	UIIT_PORT_ARENA_INVENTORY: "Inventory",
	UIIT_PORT_ARENA_NEXT: "Next page",
	UIIT_PORT_ARENA_TAKE: "Take all",
	UIIT_PORT_ARENA_TAKE_END: "Take all & end run",
	UIIT_PORT_ARENA_CONTINUE: "Next stage",
	UIIT_PORT_ARENA_DISCARD: "Discard rest",
	UIIT_PORT_ARENA_DISCARD_CONFIRM: "Confirm discard",
	UIIT_PORT_ARENA_CLOSE: "Close",
	// What to do with the chest now.
	UIIT_PORT_ARENA_HINT_DRAG: "Drag rewards into your inventory or take all.",
	UIIT_PORT_ARENA_HINT_NPC: "Speak to Event So-ok to collect or resume.",
	UIIT_PORT_ARENA_HINT_TIMER: "Automatic collection in %s:%s",
	// What happens to it next.
	UIIT_PORT_ARENA_NOTICE_DISCARD: "Discard the remaining items? You keep your gold.",
	UIIT_PORT_ARENA_NOTICE_SAVED: "Close to save any remaining items for later.",
	UIIT_PORT_ARENA_NOTICE_LAST: "All five stages cleared. Collect your rewards!",
	UIIT_PORT_ARENA_NOTICE_RISK: "Next clear replaces this chest. Death loses it."
} as const;
