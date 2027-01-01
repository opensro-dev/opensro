/*
===========================================================================

pvp-duel-copy.ts - the ranked duel's windows and overlay text

Port-only, custom (server SRO_PVP_QUEUE; Experimental row "PvP queue").
The duel family invents its own windows, so the v1.150 catalogue has
rows only for Level, Name and Rank; every other word rides a
UIIT_PORT_PVP_DUEL_* key with its English here.

===========================================================================
*/

// Port key -> its English template. tooltipFormat fills the %s arguments
// in order.
export const PVP_DUEL_COPY = {
	// The two mode words, shared by the cards, the tabs and the pill.
	UIIT_PORT_PVP_DUEL_MODE_1: "1 vs 1",
	UIIT_PORT_PVP_DUEL_MODE_2: "2 vs 2",
	// The queue window.
	UIIT_PORT_PVP_DUEL_QUEUE_TITLE: "PvP Queue",
	UIIT_PORT_PVP_DUEL_ASKING: "Asking the shard...",
	UIIT_PORT_PVP_DUEL_LEADERS: "%s leaders",
	UIIT_PORT_PVP_DUEL_RATING: "Rating",
	UIIT_PORT_PVP_DUEL_NO_RANKED_CARD: "No ranked players yet",
	UIIT_PORT_PVP_DUEL_LOADING: "Loading rankings...",
	UIIT_PORT_PVP_DUEL_NEEDS_TWO: "Needs a party of exactly two.",
	UIIT_PORT_PVP_DUEL_LEADER_ONLY: "Only the party leader can queue.",
	UIIT_PORT_PVP_DUEL_RANK: "Rank #%s",
	UIIT_PORT_PVP_DUEL_UNRANKED: "Unranked",
	UIIT_PORT_PVP_DUEL_RATING_VALUE: "Rating %s",
	UIIT_PORT_PVP_DUEL_RECORD: "%s W  /  %s L  (%s)",
	UIIT_PORT_PVP_DUEL_NOBODY_QUEUING: "Nobody queuing",
	UIIT_PORT_PVP_DUEL_QUEUING_ONE: "%s player queuing",
	UIIT_PORT_PVP_DUEL_QUEUING_MANY: "%s players queuing",
	UIIT_PORT_PVP_DUEL_LEAVE_QUEUE: "Leave queue",
	UIIT_PORT_PVP_DUEL_FIND_MATCH: "Find match",
	UIIT_PORT_PVP_DUEL_SPECTATING: "You are spectating a match.",
	UIIT_PORT_PVP_DUEL_IN_MATCH: "You are in a match.",
	UIIT_PORT_PVP_DUEL_SEARCHING: "Searching %s  -  estimated %s",
	UIIT_PORT_PVP_DUEL_STAY_CENTER: "Stay within 50 m of center. You forfeit after 5 s outside during combat.",
	// The round rules card: its title and its six label/value rows.
	UIIT_PORT_PVP_DUEL_RULES: "Round rules",
	UIIT_PORT_PVP_DUEL_RULE_WIN: "Win the match",
	UIIT_PORT_PVP_DUEL_RULE_WIN_VALUE: "3 rounds",
	UIIT_PORT_PVP_DUEL_RULE_WARMUP: "Warmup",
	UIIT_PORT_PVP_DUEL_RULE_WARMUP_VALUE: "30 s or all ready",
	UIIT_PORT_PVP_DUEL_RULE_TIME: "Round time",
	UIIT_PORT_PVP_DUEL_RULE_TIME_VALUE: "120 s",
	UIIT_PORT_PVP_DUEL_RULE_TIMEOUT: "Timeout",
	UIIT_PORT_PVP_DUEL_RULE_TIMEOUT_VALUE: "HP %, then damage",
	UIIT_PORT_PVP_DUEL_RULE_RADIUS: "Arena radius",
	UIIT_PORT_PVP_DUEL_RULE_RADIUS_VALUE: "50 m",
	UIIT_PORT_PVP_DUEL_RULE_FORFEIT: "Forfeit outside",
	UIIT_PORT_PVP_DUEL_RULE_FORFEIT_VALUE: "5 s in combat",
	// The running matches column.
	UIIT_PORT_PVP_DUEL_LIVE: "Live matches",
	UIIT_PORT_PVP_DUEL_NO_LIVE: "No match is running.",
	UIIT_PORT_PVP_DUEL_LIVE_ROW: "%s vs %s   %s - %s",
	UIIT_PORT_PVP_DUEL_LIVE_PAGE: "Click a match to watch  -  %s / %s",
	// The PvP Kings window.
	UIIT_PORT_PVP_DUEL_KINGS_TITLE: "PvP Kings",
	UIIT_PORT_PVP_DUEL_WAITING_BOARD: "Waiting for the shard's answer.",
	UIIT_PORT_PVP_DUEL_PODIUM_KING: "PvP King",
	UIIT_PORT_PVP_DUEL_COL_RATING: "Rating",
	UIIT_PORT_PVP_DUEL_COL_RECORD: "W / L",
	UIIT_PORT_PVP_DUEL_COL_WIN_RATE: "Win %",
	UIIT_PORT_PVP_DUEL_RANK_HASH: "#%s",
	UIIT_PORT_PVP_DUEL_RECORD_SHORT: "%s / %s",
	UIIT_PORT_PVP_DUEL_NO_RANKED_BOARD: "No ranked players yet.",
	UIIT_PORT_PVP_DUEL_PLAY_RANKED: "Play a ranked match to appear here.",
	// The top-center overlay's phase lines.
	UIIT_PORT_PVP_DUEL_HELD: "Protected  |  Waiting for fighters  %s",
	UIIT_PORT_PVP_DUEL_WAITING_FIGHTERS: "Protected - waiting for both fighters to arrive",
	UIIT_PORT_PVP_DUEL_BUFF_UP: "Buff up %s  -  Stay within 50 m of center",
	UIIT_PORT_PVP_DUEL_OUTSIDE: "%s  |  Outside! Return to center",
	UIIT_PORT_PVP_DUEL_EDGE_WARNING: "%s  |  %s m to edge  -  Move inward",
	UIIT_PORT_PVP_DUEL_FIGHT_EDGE: "FIGHT!  %s left  |  %s m to edge",
	UIIT_PORT_PVP_DUEL_FIGHT: "FIGHT!  %s left  -  50 m arena radius",
	UIIT_PORT_PVP_DUEL_NEXT_WARMUP: "Next warmup in %s",
	UIIT_PORT_PVP_DUEL_OVER: "Match over - going home in %s",
	UIIT_PORT_PVP_DUEL_BACK_TO_CENTER: "Back to center! Forfeit in %s",
	// The score line and the meter.
	UIIT_PORT_PVP_DUEL_ROUND: "Round %s",
	UIIT_PORT_PVP_DUEL_FIRST_TO: "First to 3",
	UIIT_PORT_PVP_DUEL_HIT_DAMAGE: "Hit damage",
	UIIT_PORT_PVP_DUEL_TIMEOUT_HP: "Timeout HP",
	// The verdict card.
	UIIT_PORT_PVP_DUEL_CANCELLED: "Match cancelled",
	UIIT_PORT_PVP_DUEL_RATINGS_UNCHANGED: "Ratings unchanged",
	UIIT_PORT_PVP_DUEL_DRAW: "Draw - ratings unchanged",
	UIIT_PORT_PVP_DUEL_RATING_DELTA: "Rating %s  (%s)",
	// A fighter's ready button, before anyone pressed it and after.
	UIIT_PORT_PVP_DUEL_READY: "Ready",
	UIIT_PORT_PVP_DUEL_READY_COUNT: "Ready  %s / %s",
	// A fighter's surrender button, before and after its first press.
	UIIT_PORT_PVP_DUEL_SURRENDER: "Surrender",
	UIIT_PORT_PVP_DUEL_SURRENDER_CONFIRM: "Press again to give up",
	// The spectator's leave button, and the queue pill.
	UIIT_PORT_PVP_DUEL_STOP_WATCHING: "Stop watching",
	UIIT_PORT_PVP_DUEL_FINDING: "Finding %s match  %s",
	UIIT_PORT_PVP_DUEL_ESTIMATED_WAIT: "Estimated wait %s"
} as const;
