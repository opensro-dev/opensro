/*
===========================================================================

guide-events-hud.ts - the guide articles the server and the world raise

A new character is taught by events: the first step, the first monster, low
health. Asks the server for each one once its article can be drawn, keeps
the one waiting behind the guide icon, and names it for the beginner bubble
(port-only, #5735). game-guide-hud.ts owns the window that shows them.

===========================================================================
*/
import type { GameplayCommand, GameplayState } from "@/engine/contracts/gameplay";
import { automaticGuide } from "@/engine/foundation/gameplay/guide";
import type { UiFrame } from "../frame/frame-contract";
import type { GuideData } from "../guide/resources";

type GuideState = NonNullable<GameplayState["guide"]>;
type GuidePose = { readonly regionId: number; readonly x: number; readonly z: number; };

// The welcome article: it opens by itself, the others wait behind the icon.
const WELCOME = 1;
const EUROPE = 1;

/*
================
GuideEventsDeps
================
*/
interface GuideEventsDeps {
	readonly send: ( command: GameplayCommand ) => void;
	readonly sound: ( name: "quest" ) => void;
}

/*
================
GuideFacts

What the automatic articles depend on.
================
*/
export interface GuideFacts {
	readonly guide: GuideState;
	readonly bubble: GameplayState["bubbleGuide"];
	readonly articles: GuideData["articles"];
	readonly pose: GuidePose | null;
	readonly monster: boolean;
	readonly hp: number | undefined;
	readonly maxHp: number;
}

/*
================
eventBit
================
*/
function eventBit( event: number ): number {
	return 1 << (event - 1);
}

/*
================
createGuideEventsHud
================
*/
export function createGuideEventsHud( { send, sound }: GuideEventsDeps ) {
	// The last event the server confirmed, the ones asked for, and the one
	// behind the icon with its bubble's title.
	let observed = 0, requested = 0, pending = 0, title = "";
	// Where the player stood first: the walking article waits for a move.
	let start: GuidePose | null = null;
	/*
	================
	readable

	The article this event teaches, if the player's race has one.
	================
	*/
	function readable( { articles, guide }: GuideFacts, event: number ) {
		const article = articles.find( a => a.id === event );
		return article && (guide.country === 0 || article.european !== null) ? article : null;
	}
	/*
	================
	nextEvent
	================
	*/
	function nextEvent( facts: GuideFacts ): number | null {
		const { guide, pose, monster, maxHp } = facts;
		const waiting = guide.pending?.find( event => readable( facts, event ) );
		if ( waiting ) return waiting;
		if ( !(guide.seenMask & eventBit( WELCOME )) && readable( facts, WELCOME ) ) return WELCOME;
		if ( !pose || !start ) return null;
		return automaticGuide( guide.seenMask, {
			moved: pose.regionId !== start.regionId || pose.x !== start.x || pose.z !== start.z,
			regionId: pose.regionId,
			monster,
			hp: facts.hp ?? maxHp,
			maxHp
		} );
	}
	/*
	================
	request

	Asks for the event once its pictures are here, so the article opens whole.
	================
	*/
	function request( frame: UiFrame, { articles, guide }: GuideFacts, event: number ) {
		if ( requested & eventBit( event ) ) return;
		const article = articles.find( a => a.id === event )!;
		const tokens = guide.country === EUROPE ? article.european : article.tokens;
		const images = (tokens ?? []).flatMap( t => t.kind === "image" ? [ t.path ] : [] );
		frame.paths.push( ...images );
		if ( !tokens || !frame.fontPath || !images.every( frame.resources.has ) ) return;
		send( { kind: "guide-event", event } );
		requested |= eventBit( event );
	}

	return {
		/*
		================
		reset
		================
		*/
		reset() {
			observed = requested = pending = 0;
			title = "";
			start = null;
		},
		/*
		================
		observe

		A newly confirmed event: the one the guide shows at once, or 0 when
		there is none or it waits behind the icon.
		================
		*/
		observe( event: number, windowOpen: boolean ): number {
			if ( !event || event === observed ) return 0;
			observed = event;
			if ( event === WELCOME || windowOpen ) return event;
			if ( !pending ) sound( "quest" );
			pending = event;
			return 0;
		},
		/*
		================
		follow
		================
		*/
		follow( frame: UiFrame, facts: GuideFacts ) {
			start ??= facts.pose && { regionId: facts.pose.regionId, x: facts.pose.x, z: facts.pose.z };
			const event = nextEvent( facts );
			if ( event ) request( frame, facts, event );
			// The waiting article's title rides its icon until the bubble's own
			// bit is acked.
			const mask = facts.bubble?.seenMask;
			const bubble = mask !== undefined && pending && !(mask & eventBit( pending ));
			title = (bubble && readable( facts, pending )?.title) || "";
		},
		/*
		================
		waiting
		================
		*/
		waiting() {
			return { event: pending, bubble: title ? { event: pending, title } : null };
		},
		/*
		================
		take

		Hands the waiting event over to the window. Opening it from its bubble
		is the bubble's dismissal.
		================
		*/
		take( fromBubble: boolean ): number {
			const event = pending;
			if ( fromBubble && event ) send( { kind: "bubble-guide-dismiss", event } );
			pending = 0;
			return event;
		}
	};
}
