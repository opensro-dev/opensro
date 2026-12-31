/*
===========================================================================

visual-feedback.ts - the session's visual feedback, routed to its owner

Each VisualFeedback the session delivers goes to the owner that draws it:
the crow and item effects, the Spirit's item effects, the level-up and
system decorations to the effects owner; the orb rows to the orbs. The code
is the characters.ts receiveFeedback body it replaced.

===========================================================================
*/
import { spiritEffectRecord } from "@/engine/foundation/gameplay/spirit-effects";
import type { ItemEffectFeedback, OrbFeedback, SpiritEffectFeedback, VisualFeedback } from "@/engine/contracts/orb";
import type { EntityState } from "@/engine/contracts/world";

// The level-up decorations (0x8000xxxx skill ids, signed as the effects
// owner takes them): a pet's, and everyone else's.
const COS_LEVEL_UP_EFFECT = 0x80000022 | 0;
const LEVEL_UP_EFFECT = 0x80000006 | 0;

type CrowFeedback = Extract<VisualFeedback, { kind: "pet-crow-effect"; }>;

/*
================
FeedbackPorts
================
*/
export interface FeedbackPorts {
	effects: {
		crowEffect( source: CrowFeedback["source"], cue?: number, book?: number ): void;
		item( event: ItemEffectFeedback ): void;
		system( gid: number, skill: number ): void;
		enragedBlast( gid: number, radius: number ): void;
	};
	orbs: { receive( events: readonly OrbFeedback[], entities: readonly EntityState[] ): void; };
	published: {
		readonly dress: { readonly spiritItemEffects?: Parameters<typeof spiritEffectRecord>[0]; } | undefined;
		readonly items: Readonly<Record<string, { readonly codename?: string; } | undefined>>;
	};
}

/*
================
spiritEffect

Port-only (SRO_NASRUN): the Spirit's record for this transition
(spirit-effects.ts), played as the item effects are.
================
*/
function spiritEffect( ports: FeedbackPorts, event: SpiritEffectFeedback, entities: readonly EntityState[] ) {
	const source = entities.find( e => e.gid === event.gid );
	const record = spiritEffectRecord(
		ports.published.dress?.spiritItemEffects,
		ports.published.items[String( event.item )]?.codename,
		event.transition
	);
	if ( !source || !record ) return;
	ports.effects.item( { kind: "item-effect", source, item: event.item, typeFlags: event.typeFlags, record } );
}

/*
================
routeFeedback
================
*/
function routeFeedback( ports: FeedbackPorts, event: VisualFeedback, entities: readonly EntityState[] ) {
	const effects = ports.effects;
	if ( event.kind === "pet-crow-effect" ) effects.crowEffect( event.source, event.cue, event.book );
	else if ( event.kind === "item-effect" ) effects.item( event );
	else if ( event.kind === "spirit-effect" ) spiritEffect( ports, event, entities );
	else if ( event.kind === "enraged-blast" ) effects.enragedBlast( event.gid, event.radius );
	else if ( event.kind === "level-up" ) {
		const entity = entities.find( e => e.gid === event.gid );
		if ( entity ) effects.system( event.gid, entity.kind === "cos" ? COS_LEVEL_UP_EFFECT : LEVEL_UP_EFFECT );
	} else if ( event.kind === "system-effect" ) {
		if ( entities.some( e => e.gid === event.gid ) ) effects.system( event.gid, event.effect | 0 );
	} else ports.orbs.receive( [ event ], entities );
}

/*
================
receiveVisualFeedback
================
*/
export function receiveVisualFeedback(
	ports: FeedbackPorts,
	events: readonly VisualFeedback[],
	entities: readonly EntityState[]
) {
	for ( let i = 0; i < events.length; i++ ) routeFeedback( ports, events[i]!, entities );
}
