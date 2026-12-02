/*
===========================================================================

job-war-guide.ts - the Job War category of the general guide (H)

Port-only, not native: the Job War is the server's SRO_JOB_WAR event and the
native help index has no row for it. Its articles are written here in the
native article markup (SML2, strong, BR) and join the general guide's
articles only when the shard publishes the switch at world entry
(GameplayState.jobWarGuide). The amounts mirror the shipped
apps/server/config/jobwar/jobwar.json; change both together. The event
pays no honor points in this build, so the guide names none.

===========================================================================
*/
import { guideTokens } from "./guide-content";
import type { GuideArticle } from "./guide-catalog";

// One past the last native category (13000, the help index's last group).
export const JOB_WAR_GUIDE_CATEGORY = 14000;
const CATEGORY_TITLE = "Job War";

/*
================
JobWarArticle

An article's title and its lines; an empty line is a blank line and a
line in square brackets is a section heading, as the native articles
write them.
================
*/
interface JobWarArticle {
	readonly title: string;
	readonly lines: readonly string[];
}

const ARTICLES = [
	{
		title: "The caravan",
		lines: [
			"A merchant caravan crosses the Silk Road from Donwhang to Hotan, ferry included.",
			"Notices announce it 10, 5 and 1 minutes before it leaves, then at its departure, at the ferry and at its arrival.",
			"",
			"The caravan is a giant animal (Behemoth, Dark Lizard, White Elephant or Rhinoceros) carrying a huge load of trade goods.",
			"- Hunters escort it and protect it.",
			"- Thieves attack it, steal its goods and resell them.",
			"- Traders take no part in the Job War.",
			"",
			"The caravan does not fight back, cannot be stunned or knocked down, and only thieves can hurt it."
		]
	},
	{
		title: "Joining",
		lines: [
			"[Who can join]",
			"Any character in a hunter or thief suit, alive, in the open world.",
			"Join a job at the Hunter or Thief guild (level 20 and above), then wear the suit.",
			"",
			"[One character per account]",
			"Only one character of an account earns rewards in a run, in one role.",
			"Your other characters get nothing from that run.",
			"",
			"[Changing sides]",
			"While the Job War is on, a hunter or thief who leaves the guild may join again after 30 minutes.",
			"Your job level, experience and alias are kept for when you come back.",
			"Taking off your suit during a run ends your earnings for that run, but what you already earned stays.",
			"",
			"[Daily limit]",
			"A character is rewarded in at most 3 runs a day."
		]
	},
	{
		title: "Reaching the caravan",
		lines: [
			"While a run is on, a blue teleport sign follows the caravan on the world map (M) and on the minimap.",
			"",
			"Click the sign and confirm: you are teleported next to the caravan.",
			"- You must wear your hunter or thief suit.",
			"- Dismiss your pet, horse or transport first: the teleport is refused while one is summoned.",
			"- You can teleport once every 60 seconds.",
			"",
			"Thieves: teleport first, then summon your transport to pick up the goods."
		]
	},
	{
		title: "Hunters",
		lines: [
			"[Escort]",
			"Stay close to the caravan. Your time near it adds up over the whole run, even in several pieces.",
			"- After 11 minutes near the caravan you earn the escort reward.",
			"- After 14 minutes you earn the escort bonus.",
			"A notice tells you when each one is reached. You do not need to be there at the arrival.",
			"",
			"[Ferry]",
			"If you are near the caravan when it boards the ferry, your time keeps counting until 1 minute after it lands on the Hotan side. Teleport to it to catch up.",
			"",
			"[Killing thieves]",
			"Each thief you kill near the caravan counts (at most 10 a run).",
			"The same player counts again only after 5 minutes."
		]
	},
	{
		title: "Thieves",
		lines: [
			"[Attacking the caravan]",
			"Strike the caravan in your thief suit. When its HP reaches the bottom, it drops its load: piles of trade goods scattered around it. It is then stunned for 2 seconds and cannot be damaged for 90 seconds. The more thieves strike together, the more piles fall.",
			"",
			"[Taking the goods]",
			"Pick the goods up with your transport summoned. They stay on the ground for 5 minutes.",
			"",
			"[Selling]",
			"Sell the goods to a merchant in the Thief Town. Every sale earns stars: a full transport-sized load is worth 5 stars, any smaller part counts too.",
			"Sales count until 60 minutes after the caravan arrives.",
			"",
			"[Party]",
			"A sale is shared, whole, with every thief of your party who has been in it for at least 5 minutes and took part in the run.",
			"",
			"[Killing hunters]",
			"Each hunter you kill near the caravan counts (at most 10 a run).",
			"The same player counts again only after 5 minutes."
		]
	},
	{
		title: "Rewards",
		lines: [
			"[Hunters]",
			"- Escort (11 min): 100,000,000 gold, 4,000 job EXP",
			"- Escort bonus (14 min): 2,000 job EXP",
			"- Per thief killed: 10,000,000 gold",
			"",
			"[Thieves]",
			"- Per star of goods sold: 12,000,000 gold, at most 160,000,000 gold a run",
			"- Per hunter killed: 10,000,000 gold",
			"- The merchant also pays the usual price and job EXP for the goods.",
			"",
			"[Payment]",
			"Rewards are paid when the caravan arrives. A sale made after the arrival is paid at once.",
			"A character offline at that moment is paid at its next login."
		]
	}
] as const;

/*
================
articleMarkup

The native article shape: a numbered strong title, a blank line, then
the lines separated by BR, section headings in strong.
================
*/
function articleMarkup( index: number, article: JobWarArticle ): string {
	const lines = article.lines.map( line => line.startsWith( "[" ) ? "<strong>" + line + "</strong>" : line );
	return "<sml2><strong>" + (index + 1) + ". " + article.title + "</strong><br><br>" + lines.join( "<br>" ) +
		"</sml2>";
}

/*
================
jobWarGuideArticles

The category row, then its articles (ids 14001 on), in the shape
generalGuideArticles gives the native rows.
================
*/
export function jobWarGuideArticles(): readonly GuideArticle[] {
	return [
		{
			id: JOB_WAR_GUIDE_CATEGORY,
			title: CATEGORY_TITLE,
			tokens: [],
			parent: ARTICLES.length,
			depth: 0
		},
		...ARTICLES.map( ( article, i ) => ({
			id: JOB_WAR_GUIDE_CATEGORY + i + 1,
			title: article.title,
			tokens: guideTokens( articleMarkup( i, article ) ),
			parent: JOB_WAR_GUIDE_CATEGORY,
			depth: 1 as const
		}) )
	];
}

/*
================
withJobWarGuide

The general guide's rows for this shard: the native ones, followed by the
Job War category when the shard runs it.
================
*/
export function withJobWarGuide(
	general: readonly GuideArticle[],
	jobWar: readonly GuideArticle[],
	on: boolean
): readonly GuideArticle[] {
	if ( !on ) return general;
	if ( general.some( a => jobWar.some( j => j.id === a.id ) ) ) throw Error( "Job War guide id taken" );
	return [ ...general, ...jobWar ];
}
