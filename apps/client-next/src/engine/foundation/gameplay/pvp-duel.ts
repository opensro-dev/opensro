/*
===========================================================================

pvp-duel.ts - the ranked duel's shared names (port-only, custom)

Server SRO_PVP_QUEUE. The panel names, control ids and the verdict
card's time that the duel's HUD owner (runtime/ui/hud/pvp-duel-hud.ts)
and its view (runtime/ui/hud/pvp-duel-view.ts) both read; ui.ts admits
the panels by these names.

===========================================================================
*/

// The panels' names (ui.ts's panel and windowOrigin keys).
export const PVP_QUEUE_PANEL = "PvP Queue";
export const PVP_KINGS_PANEL = "PvP Kings";

// The control ids: every one starts with PVP_DUEL_ID_PREFIX, which ui.ts
// routes to the HUD owner.
export const PVP_DUEL_ID_PREFIX = "pvp-duel-";
export const PVP_JOIN_ID = "pvp-duel-join:";
export const PVP_LEAVE_ID = "pvp-duel-leave";
// The queue pill's own Leave: the queue window's Leave stands on screen
// with it while the player waits, and the UI refuses two controls of one
// identity ("Duplicate UI control identity: pvp-duel-leave").
export const PVP_PILL_LEAVE_ID = "pvp-duel-pill-leave";
export const PVP_BOARD_MODE_ID = "pvp-duel-board-mode:";
export const PVP_BOARD_PREVIOUS_ID = "pvp-duel-board-previous";
export const PVP_BOARD_NEXT_ID = "pvp-duel-board-next";

// How long the verdict card stays after the result arrives.
export const PVP_VERDICT_MS = 6000;
