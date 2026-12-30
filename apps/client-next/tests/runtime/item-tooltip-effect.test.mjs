/*
===========================================================================

item-tooltip-effect.test.mjs - tests for item-tooltip-effect.ts

The four alchemy speed potions share one description without a number;
each names its own speed and duration under it. A scroll whose text already
names them does not say them twice. Reads the published skill catalogue.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";
const { itemTooltip } = await import( "../../src/engine/foundation/ui/item-tooltip.ts" );
const { decodeTooltipSkills } = await import( "../../src/engine/foundation/ui/skill-tooltip-catalog.ts" );

const SCROLL_FLAGS = 0x6c | 13 << 7 | 1 << 11;
const POTION_TEXT = "SN_ITEM_ETC_ARCHEMY_POTION_SPEED_TT_DESC";
const NUMBERED_TEXT = "SN_ITEM_ETC_E051123_SPEED_UP_SCROLL_TT_DESC";
const DRUG_OF_WIND = 3975;
const DRUG_OF_GALES = 3976;
const WORDS = /** @type {Record<string, string>} */ ({
	PARAM_HSTE: "Moving speed",
	PARAM_DURA: "Duration",
	PARAM_SECOND: "second"
});

const skills = decodeTooltipSkills( readPublishedAssetJsonSync( "/assets/data/skillData.json" ) );

/*
================
rows

The tooltip of a scroll with this description that casts this skill.
================
*/
/**
 * @param {string} descriptionSymbol
 * @param {number} associatedSkillId
 * @param {{ skills?: typeof skills }} viewer
 */
const rows = ( descriptionSymbol, associatedSkillId, viewer ) =>
	itemTooltip(
		/** @type {import("../../src/engine/contracts/gameplay.ts").InventoryItem} */ (/** @type {unknown} */ ({
			name: "item",
			typeFlags: SCROLL_FLAGS,
			plus: 0,
			magic: [],
			variance: "0",
			durability: 0,
			quantity: 1,
			tooltip: { fields: { maxStack: 50, associatedSkillId }, descriptionSymbol }
		})),
		{ masteries: [] },
		key => WORDS[key] ?? key,
		viewer
	).map( row => row.value );

test("each speed potion names its own speed and duration, after the shared description", () => {
	const wind = rows( POTION_TEXT, DRUG_OF_WIND, { skills } );
	const at = wind.indexOf( POTION_TEXT );
	const effect = wind.slice( at + 1 ).join( "\n" );
	assert.ok( at >= 0 );
	assert.match( effect, /\b50\b/ );
	assert.match( effect, /1800 second/ );
	assert.match( rows( POTION_TEXT, DRUG_OF_GALES, { skills } ).join( "\n" ), /\b75\b/ );
});

test("a scroll whose text names its numbers does not repeat them", () => {
	assert.doesNotMatch( rows( NUMBERED_TEXT, DRUG_OF_WIND, { skills } ).join( "\n" ), /1800 second/ );
});

test("before the skill catalogue is loaded the potion keeps its shipped text", () => {
	assert.deepEqual( rows( POTION_TEXT, DRUG_OF_WIND, {} ).filter( row => /second/.test( row ) ), [] );
});
