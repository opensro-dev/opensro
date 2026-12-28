/*
===========================================================================

styria-copy.ts - the Styria Clash windows' words

Port-only, not native (#3648): the client has no text rows for the arena.
The wordings the later client's own tables evidence are carried as they
stand ("Styria Clash", "Join Styria Clash", "Cancel Registration",
"Registration completed.", "Styria Clash Results", "Styria Clash Rewards",
"Skill exp : %d"). The rest is the port's English for the manager's rules.

===========================================================================
*/
export const STYRIA_COPY = {
	UIIT_STT_ARENA_JOB_WAR: "Styria Clash",
	UIIT_PORT_STYRIA_APPLY: "Join Styria Clash",
	UIIT_PORT_STYRIA_CANCEL: "Cancel Registration",
	UIIT_PORT_STYRIA_PROMPT:
		"Hunters and Thieves fight over the treasure of Styria. The side holding more treasure when the clock ends wins.",
	UIIT_PORT_STYRIA_WAITING: "Waiting for the arena...",
	UIIT_PORT_STYRIA_DESC:
		"Earn points by opening treasure boxes and\ndefeating the opposing team. The side with\nmore points when the clock ends wins.",
	UIIT_PORT_STYRIA_OPENS_IN: "Registration opens in",
	UIIT_PORT_STYRIA_STARTS_IN: "Starts in",
	UIIT_PORT_STYRIA_APPLICANTS: "Applicants",
	UIIT_PORT_STYRIA_YOUR_SIDE: "Your side",
	UIIT_PORT_STYRIA_APPLIED: "Registration completed.",
	UIIT_PORT_STYRIA_SUIT_HINT: "Wear a job suit to fight for its side.",
	UIIT_PORT_STYRIA_TIME_LEFT: "Time left",
	UIIT_PORT_STYRIA_RESULT: "Styria Clash Results",
	UIIT_PORT_STYRIA_REWARDS: "Styria Clash Rewards",
	UIIT_PORT_STYRIA_SKILL_EXP: "Skill exp : %d",
	UIIT_PORT_STYRIA_JOB_EXP: "Job EXP : %d",
	UIIT_PORT_STYRIA_WIN: "Victory",
	UIIT_PORT_STYRIA_LOSE: "Defeat",
	UIIT_PORT_STYRIA_DRAW: "Draw",
	UIIT_PORT_STYRIA_CONFIRM: "Confirm"
} as const;
