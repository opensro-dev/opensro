/*
===========================================================================

tavern.ts - Port-only, custom Black Gull conversation and lantern riddles.
The host grants the NPC menu. Local replies never grant items or progress.

===========================================================================
*/

const BRAM = 289601;
const KALI = 289602;
const ROUND_SIZE = 3; // One paper lantern per riddle in a flight.

/*
================
tavernResident

Object IDs are specific to these residents. Leave the references' original town names alone.
================
*/
export function tavernResident( gid: number ) {
	switch ( gid ) {
		case 289603:
			return {
				name: "Harbourmaster Lin",
				greeting:
					"Five hundred gold hires a ship. Your crew can board at the gangplank. Keep a berth for one hour at most. After that, I put everyone ashore and free the berth."
			};
		case BRAM:
			return {
				name: "Barman Bram",
				greeting:
					"Dumplings or soup to put some colour back in your cheeks? For mana, try my rice drink or jasmine tea."
			};
		case KALI:
			return {
				name: "Courtesan Kali",
				greeting: "Hear that knock between the verses? Someone's found the bull again. I keep time on the pipa."
			};
		default:
			return undefined;
	}
}
/*
================
tavernLine
================
*/
export function tavernLine( symbol: string ) {
	switch ( symbol ) {
		case "SN_TAVERN_LIN":
			return "Keep the red lanterns astern on your way out. Give the incoming junks room to turn.";
		case "SN_TAVERN_BRAM":
			return "See that little ship on my counter? She once carried a hold full of tea and a very persuasive musician.";
		case "SN_TAVERN_KALI":
			return "That last string hums like the ferry rope in winter. I learnt the tune waiting for a boat to Jangan.";
		default:
			return undefined;
	}
}

/*
================
talkPage

Use the native NPC window's numbered replies and its built-in farewell.
================
*/
function talkPage( prompt: string, choices: Record<string, string> ) {
	return {
		prompt,
		rows: Object.entries( choices ).map( ( [key, label] ) => ({ id: "npc-inn:" + key, label }) )
	};
}

const BACK = { home: "Ask about something else." } as const;

/*
================
conversationPages
================
*/
function conversationPages() {
	return {
		bram: talkPage( tavernResident( BRAM )!.greeting, {
			play: "Play Three Lanterns.",
			gull: "Why call it the Black Gull?",
			dock: "Where can I leave my ship?",
			ferry: "How do I get a ship?",
			service: "Can I order from my table?"
		} ),
		gull: talkPage(
			"We flew a black gull on our junk. When the magistrate caught us smuggling tea, Kali sold him the sails. He still thinks they're curtains.",
			{ coin: "Did she pay your share?", ...BACK }
		),
		coin: talkPage(
			"One silver coin, with a bite out of it. I nailed it under the counter. Every time I count the till I tap it for luck.",
			{ play: "Let's try my luck.", ...BACK }
		),
		dock: talkPage(
			"At the helm, choose 'Dock at Black Gull'. We'll find you a free berth among the ten. Choose 'Walk ashore' and remember the number by the gangway.",
			{ crew: "Can my crew come aboard here?", tally: "What's that rack behind you?", ...BACK }
		),
		tally: talkPage(
			"Ten wooden tallies, one for each berth. See the tooth marks on the last one? Our first watchman was a dog. Never lost a ship on his watch.",
			BACK
		),
		ferry: talkPage(
			"Lin on the veranda hires ships for an hour. At the four China ferries, pay 500 gold to buy, then 250 per launch. Passengers pay 100 gold. Empty ships are reclaimed after an hour.",
			{ crew: "Can I bring friends?", dock: "Where do I moor her?", ...BACK }
		),
		crew: talkPage(
			"At the ferry, have your friends stay by the landing and choose Board beside your name. Here at the Gull, follow the numbered gangway to the ship. Only the captain steers.",
			{ dock: "Show me how to dock.", ...BACK }
		),
		service: talkPage(
			"Find a free bench and ring the bell. She remembers who called first. Order when she comes, pay on delivery, then choose the bowl at your seat.",
			BACK
		),
		kali: talkPage( tavernResident( KALI )!.greeting, {
			solo: "How do I get on the board?",
			duel: "Teach me to win a duel.",
			match: "How do I find an opponent?",
			tune: "What tune are you playing?",
			silver: "What's Bram hiding under the bar?"
		} ),
		tune: talkPage(
			"Ten Lights on the River. One night the fog swallowed the quay, so I played a verse for each lantern. By the tenth, every oar in the fog was keeping time.",
			{ last: "And the last note?", ...BACK }
		),
		last: talkPage(
			"That's Bram dropping the anchor on his own tea chest. I leave a little silence there. He still winces.",
			BACK
		),
		match: talkPage(
			"Stand by the same board. Pick 'Open 501 match' and the first sailor to choose Join within a minute plays you. For a particular rival, choose Challenge beside their name.",
			{ duel: "What are the rules?", ...BACK }
		),
		solo: talkPage(
			"Choose the target over the dartboard, then 'Play solo'. Twenty throws, even if you miss. Your best total stays on the books. Try the narrow inner ring for triples.",
			{ aim: "How do you steady your hand?", duel: "What about duels?", ...BACK }
		),
		aim: talkPage(
			"Let the sight sway once. Hold to draw, follow your mark and release when the gauge turns green. Start with the broad wedges before risking a triple.",
			BACK
		),
		duel: talkPage(
			"First to two legs takes the match. Start each at 501 and take turns opening. Three darts a turn. Finish on a double or the red bull. Bust and the turn is lost.",
			{
				checkout: "What if I have 32 left?",
				aim: "Any tips for aiming?",
				match: "How do I start a match?",
				...BACK
			}
		),
		checkout: talkPage(
			"Double sixteen. Miss inside for a single and you've still got double eight. That's why I like even numbers.",
			BACK
		),
		silver: talkPage(
			"A bitten coin. I paid him in full. He spent the rest on that little ship on the counter. Cost him more than the real one.",
			{ duel: "Will you teach me a trick at darts?", ...BACK }
		)
	};
}

// Each slip has a clue, the answer, two decoys, and a line read as Bram turns the paper over.
const SLIPS = [
	[
		"I swallow a river and give it back in cups. I whistle when I'm ready.",
		"Kettle",
		"Ferry",
		"Rain barrel",
		"Steam sings through the spout."
	],
	[
		"I have an eye but cannot see. I pass through silk and leave a trail.",
		"Needle",
		"Hook",
		"Storm",
		"The thread follows me home."
	],
	[ "Throw me out to stay. Take me in to go.", "Anchor", "Sail", "Oar", "My teeth hold the riverbed." ],
	[
		"I carry a thousand moons at night. A single oar breaks them all.",
		"River",
		"Sky",
		"Lantern",
		"Ripples scatter the reflections."
	],
	[
		"My ribs are bamboo, my skin is paper. Close me and the breeze dies.",
		"Fan",
		"Kite",
		"Parasol",
		"One flick cools a whole face."
	],
	[
		"I have feathers but no wings. I fly indoors and sleep in a ring.",
		"Dart",
		"Brush",
		"Shuttlecock",
		"See the flights sticking out of the board?"
	],
	[
		"The more of me you leave behind on wet planks, the farther you go.",
		"Footprints",
		"Rope",
		"Cargo",
		"Two bare feet can cover my whole pier."
	],
	[
		"Feed me ink and I grow a forest of bamboo on a blank scroll.",
		"Brush",
		"Seal",
		"Inkstone",
		"A painter grows a grove in a dozen strokes."
	],
	[
		"My hands stay still. My shadow walks the hours. At night I lose my only job.",
		"Sundial",
		"Watchman",
		"Hourglass",
		"Cloudy days are holidays."
	]
] as const;

/*
================
shuffled
================
*/
function shuffled<T>( values: readonly T[], random: () => number ) {
	const result = values.slice();
	for ( let i = result.length - 1; i > 0; --i ) {
		const j = Math.floor( random() * (i + 1) );
		[result[i], result[j]] = [ result[j]!, result[i]! ];
	}
	return result;
}

/*
================
createTavernTalk

Keep the current page stable across frame snapshots. Discard local progress on
leaving the conversation. Replays use the remaining slips before reshuffling.
================
*/
export function createTavernTalk( random = Math.random ) {
	const pages = conversationPages();
	let resident: number | undefined, current: ReturnType<typeof talkPage> | undefined;
	let deck: (typeof SLIPS[number])[] = [];
	let score = 0, round = 0;

	/*
	================
	home
	================
	*/
	function home() {
		return resident === BRAM ? pages.bram : resident === KALI ? pages.kali : undefined;
	}

	/*
	================
	question
	================
	*/
	function question() {
		const [clue, answer, first, second] = deck[0]!;
		const options = shuffled( [ answer, first, second ], random );
		return talkPage(
			`Lantern ${++round} of ${ROUND_SIZE}   |   ${score} lit.   ${clue}`,
			Object.fromEntries( options.map( ( label, index ) => [ "guess-" + index, label ] ) )
		);
	}

	/*
	================
	answerSlip
	================
	*/
	function answerSlip( guess: string ) {
		const [, answer, , , why] = deck.shift()!;
		const solved = guess === answer;
		if ( solved ) ++score;
		const verdict = solved ? "Right! " : "No luck. ";
		const result = `${verdict}${answer}. ${why}   ${score} of ${ROUND_SIZE} lit.`;
		if ( round < ROUND_SIZE ) return talkPage( result, { next: "Read the next riddle." } );
		const toast = [
			"Dark as the bottom of my teapot. Another go?",
			"Enough light to find your cup.",
			"Two bright flames! Kali usually manages two.",
			"A full house! I'll need harder riddles tomorrow."
		];
		return talkPage( result + " " + toast[score], { play: "Play again.", ...BACK } );
	}

	return {
		observe( gid: number | undefined ) {
			if ( resident === gid ) return;
			resident = gid;
			current = home();
			deck = [];
		},
		page( gid: number ) {
			return resident === gid ? current : undefined;
		},
		choose( gid: number, id: string ) {
			if ( resident !== gid ) return false;
			const row = current?.rows.find( option => option.id === id );
			if ( !row ) return false;
			const action = id.slice( "npc-inn:".length );
			if ( action === "play" ) {
				if ( deck.length < ROUND_SIZE ) deck = shuffled( SLIPS, random );
				score = round = 0;
				current = question();
			} else if ( action === "next" ) current = question();
			else if ( action.startsWith( "guess-" ) ) current = answerSlip( row.label );
			else if ( action === "home" ) current = home();
			else current = pages[action as keyof typeof pages];
			return true;
		}
	};
}
