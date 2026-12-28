/*
===========================================================================

consent-hud.ts - where the player dragged the questions of consent.ts

Each question has its own place, since they can be open side by side. One
from another player, or the next one after it closes, opens in the middle
again.

===========================================================================
*/
import type { SocialState } from "@/engine/foundation/gameplay/social";
import {
	consentLayout,
	type ConsentId,
	type ConsentWords,
	openConsents,
	recallConsent
} from "@/engine/foundation/ui/consent";

type Position = readonly [number, number];

// Who asks, null while nobody does, and where the box was dragged to.
interface ConsentPlace {
	asker: number | string | null;
	position: Position | null;
}

/*
================
createConsentHud
================
*/
export function createConsentHud() {
	const places = new Map<ConsentId, ConsentPlace>();

	/*
	================
	asked

	Notes who asks. Returns whether the question is new.
	================
	*/
	function asked( id: ConsentId, asker: number | string | null ) {
		if ( (places.get( id )?.asker ?? null) === asker ) return false;
		places.set( id, { asker, position: null } );
		return asker !== null;
	}

	return {
		/*
		================
		sync

		Follows who asks. Returns whether a new revival is offered: it retires
		the death box (7644E0, types 4 and 8).
		================
		*/
		sync( social: SocialState | null | undefined ) {
			const guild = social?.guildRecallPrompt;
			asked( "instance", social?.instance?.gid ?? null );
			asked( "party-summon", social?.summonPrompt?.gid ?? null );
			asked( "party-recall", social?.partyRecallPrompt?.serial ?? null );
			asked( "guild-recall", guild ? guild.echoA + ":" + guild.echoB : null );
			return asked( "resurrection", social?.resurrection?.gid ?? null );
		},
		/*
		================
		position
		================
		*/
		position( id: ConsentId ) {
			return places.get( id )?.position ?? null;
		},
		/*
		================
		drag

		Moves the question whose title bar is dragged, as far as the screen
		lets it. Returns false for any other control.
		================
		*/
		drag(
			{ id, dx, dy }: { id: string; dx: number; dy: number; },
			screen: { readonly width: number; readonly height: number; },
			social: SocialState | undefined,
			words: ConsentWords
		) {
			const open = [ ...openConsents( social, words ), recallConsent( social, words ) ];
			const consent = open.find( asked => asked && asked.id + "-drag" === id );
			const place = consent && places.get( consent.id );
			if ( !place ) return false;
			const [x, y] = consentLayout( consent, screen.width, screen.height, place.position ).frame;
			const moved = consentLayout( consent, screen.width, screen.height, [ x + dx, y + dy ] ).frame;
			place.position = [ moved[0], moved[1] ];
			return true;
		}
	};
}
