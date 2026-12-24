/*
===========================================================================

shard-help.ts - the H guide for rules offered by this shard

===========================================================================
*/
import { guideTokens } from "./guide-content";
import type { GuideArticle } from "./guide-catalog";

const CATEGORY = 15000;
const TOPICS = [
	[
		"prize",
		"Magic POP gear",
		"Check the race, level and weapon on the prize before you choose a character. Look for the one-sale mark on Star, Moon or Sun equipment.",
		"Sell it once on the Market OR deposit it in personal storage. Withdraw it on another character on this account into an empty bag slot. Check the name before confirming.",
		"Confirming uses the sale and binds the item permanently. The original owner can withdraw it without spending the sale. Tickets and cards cannot move this way."
	],
	[
		"sarin",
		"Ch'in Tomb floor 5",
		"Reach the Sarin Gate on floor 4. The gate opens for 20 minutes at 05:00, 11:00, 17:00 and 23:00 UTC.",
		"If you miss an opening, use the gate to see the next opening time."
	],
	[
		"survival",
		"Solo Survival",
		"Talk to Event So-ok. You have three entries per account per UTC day. Fight through five stages and claim rewards at the checkpoints.",
		"Waves give 5x EXP and skill EXP. Arena bosses have 5% of field HP. Their reward includes the wave bonus, giving 25% of field EXP and skill EXP."
	],
	[
		"outfits",
		"Outfits and Silk",
		"Choose outfits for their appearance. Old outfit options give no combat stats and the smith cannot add new ones.",
		"Open the Item Mall with F10. Check the currency beside the price before confirming. Premium and Expert cannot run together. Save the second ticket for later."
	],
	[
		"masteries",
		"Level 100 builds",
		"Chinese characters have 330 mastery levels in total. Three lines at 100 leave 30 levels for a fourth. If you have 300 spent, you can train the remaining 30 without a reset.",
		"European characters get twice their level. Check the training preview before confirming. Pause external training tools before changing your build.",
		"Body Deity and Soul Deity require a Cleric Rod. Switching weapons removes the self buff. Keep the rod equipped to keep the buff."
	],
	[
		"unique",
		"Seal of Sun",
		"Field Uniques at level 93 or above without their own Sun chance have a 5% roll per kill. A party shares the drop. Adding members does not add rolls."
	],
	[
		"smith",
		"Avatar blues",
		"Unequip an avatar hat, dress or attachment. Take it to a blacksmith and open Grant Magic Attribute. Place the item in the window and choose an option offered for that part.",
		"The smith charges no gold or materials. Each item has its own option limit. Equip it to activate its blues. Existing options work again. Flags use separate rules."
	],
	[
		"prize-choice",
		"Choose a prize",
		"At the Magic POP machine, pick China or Europe before selecting the equipment type and degree. Changing region clears the selection. You still need the right race and level to equip a prize."
	],
	[
		"direct",
		"Trade a prize",
		"Magic POP seal equipment marked One transfer remaining can change owners once. Open Exchange with another account. Offer it as a gift, for gold or in a swap. Check every item and the gold before locking.",
		"Both players choose Bind. This spends the same transfer as a Market sale or a claim by another character. The recipient can share the prize within their account but cannot sell or gift it again. Cards and vouchers stay bound."
	],
	[
		"skill-progress",
		"Skill Points",
		"Type /sp in All chat to check your hunting rate. Only you see the reply.",
		"The number on your bar is unspent SP. Every 400 Skill EXP earns 1 SP. Leftover Skill EXP carries over.",
		"Compare rates using the same 100 base Skill EXP. Your actual reward depends on the monster, your party share, bonuses and the gap between your level and your highest mastery."
	],
	[
		"sun-bound",
		"Seal of Sun prizes",
		"A Seal of Sun won from Magic POP is account-bound. Put it in personal storage and any character of your account can take it out.",
		"It cannot be traded, sold on the Market or given away. Star and Moon prizes, monster drops and Sun prizes won before this rule keep their own rules. The tooltip shows how an item is bound."
	]
] as const;

/*
================
shardHelpArticles

Parse once with the rest of the guide resources.
================
*/
export function shardHelpArticles(): readonly GuideArticle[] {
	return TOPICS.map( ( [, title, ...lines], index ) => ({
		id: CATEGORY + index + 1,
		title,
		tokens: guideTokens(
			"<sml2><strong>" + title + "</strong><br><br>" +
				lines.join( "<br><br>" ) + "</sml2>"
		),
		parent: CATEGORY,
		depth: 1
	}) );
}

/*
================
withShardHelp
================
*/
export function withShardHelp(
	articles: readonly GuideArticle[],
	general: readonly GuideArticle[],
	topics?: readonly string[]
) {
	if ( !topics?.length ) return general;
	const rows = articles.filter( ( _, i ) => topics.includes( TOPICS[i]![0] ) );
	if ( !rows.length ) return general;
	const heading: GuideArticle = { id: CATEGORY, title: "Shard rules", tokens: [], parent: rows.length, depth: 0 };
	return [ ...general, heading, ...rows ];
}
