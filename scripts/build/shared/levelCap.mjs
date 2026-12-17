/*
===========================================================================

levelCap.mjs - the shard's max level and the cap-110 expansion, as the bake sees them

The bake publishes what the shard admits (shardSwitch.mjs): an explicit
build env wins, else the deployed profile, else the registry default.
The max level is read with the server's own vocabulary
(progression.MaxLevelFromEnv), so build and server never disagree:
SRO_MAX_LEVEL names any whole level the installed curve carries,
SRO_LEVEL_CAP stays as its alias and speaks only when the numeric
setting does not, and junk in either spelling stops the build as it
stops the server's boot. The 100 stop (Degree10LevelCap) admits
degree-10 levels only and is not the expansion. The cap-110
expansion's game data follows the item switch and the max level
together (cap110_blue_berserk.py): SRO_CAP110_ITEMS on with the max
at the Alexandria steps' band (105 and up).

===========================================================================
*/

import { shardSwitchEnabled } from "./shardSwitch.mjs";
import { deployedWord } from "../../lib/buildSettings.mjs";

export const MAX_LEVEL_ENV = "SRO_MAX_LEVEL";
export const LEVEL_CAP_ENV = "SRO_LEVEL_CAP";
export const NATIVE_LEVEL_CAP = 90;
export const DEGREE10_LEVEL_CAP = 100;
export const EXPANSION_LEVEL_CAP = 110;
// The installed v1.150 curve's last row: the highest level either
// spelling may name (progression.MaxLevelMax).
export const MAX_LEVEL_MAX = 140;
// The Army Test opens before the Alexandria items (cap110_quest_monsters.py).
export const BLUE_BERSERK_FIRST_LEVEL = 95;
const ALEXANDRIA_FIRST_LEVEL = 105;
const QUESTS_ENV = "SRO_CAP110_QUESTS";
// Either spelling's off words name the native cap.
const OFF_WORDS = [ "0", "off", "false" ];
const CAP110_ITEMS_ENV = "SRO_CAP110_ITEMS";
// cap110_item_import.py's reader.
const CAP110_ITEMS_ON = [ "1", "on", "true" ];

/*
================
levelWordOpinion

One spelling's opinion of the max level: null when it does not speak,
the native cap for the off words, the number itself inside the
curve's range, and a stop for anything else.
================
*/
function levelWordOpinion( env, word ) {
	const trimmed = word.trim();
	if ( trimmed === "" ) return null;
	if ( OFF_WORDS.includes( trimmed.toLowerCase() ) ) return NATIVE_LEVEL_CAP;
	const level = /^[+-]?\d+$/.test( trimmed ) ? Number( trimmed ) : NaN;
	if ( !Number.isInteger( level ) || level < NATIVE_LEVEL_CAP || level > MAX_LEVEL_MAX ) {
		throw new Error(
			`${env} must be off or a whole level from ${NATIVE_LEVEL_CAP} to ${MAX_LEVEL_MAX}, not ${
				JSON.stringify( trimmed )
			}`
		);
	}
	return level;
}

/*
================
configuredLevelCap

The shard's max level, 90..140; a word the server refuses stops the
build, as it stops the server's boot. SRO_MAX_LEVEL wins when both
spellings speak.
================
*/
export function configuredLevelCap( env = process.env ) {
	const numeric = levelWordOpinion( MAX_LEVEL_ENV, deployedWord( MAX_LEVEL_ENV, env ) );
	const alias = levelWordOpinion( LEVEL_CAP_ENV, deployedWord( LEVEL_CAP_ENV, env ) );
	return numeric ?? alias ?? NATIVE_LEVEL_CAP;
}

/*
================
cap110ExpansionEnabled

Port-only, not native: whether the shard runs the cap-110 expansion's
game data (the Blue Berserk system and its records) - the item switch
on with the max at the Alexandria steps' band.
================
*/
export function cap110ExpansionEnabled() {
	return configuredLevelCap() >= ALEXANDRIA_FIRST_LEVEL && shardSwitchEnabled( CAP110_ITEMS_ENV, CAP110_ITEMS_ON );
}

/*
================
blueBerserkVisualsEnabled

The 95 and 100 quests place their own traps and award Blue Berserk.
Keep the later item-only build's visuals available independently.
================
*/
export function blueBerserkVisualsEnabled() {
	return (configuredLevelCap() >= BLUE_BERSERK_FIRST_LEVEL && shardSwitchEnabled( QUESTS_ENV, CAP110_ITEMS_ON )) ||
		cap110ExpansionEnabled();
}
