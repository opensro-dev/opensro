/*
===========================================================================

chat-presentation.ts - chat markers, colours and line captions

Markers: # party, @ guild, % union, $ whisper, and & academy (#5996).
The Academy tab is only on the v1.696 strip; typing & sends academy
chat on either interface so classic players are not locked out.

===========================================================================
*/
import type { ChatLine } from "@/engine/contracts/gameplay";
import type { UiQuad } from "@/engine/contracts/ui";
import type { ChatFeedback } from "@/engine/foundation/gameplay/chat-feedback";

/*
================
chatTabPrefix

The marker a tab click writes into an empty draft. Tab 4 is Academy
and only exists on the v1.696 strip.
================
*/
export function chatTabPrefix( tab: number, academyTab = false ): string {
	if ( tab === 1 ) return "#";
	if ( tab === 2 ) return "@";
	if ( tab === 3 ) return "%";
	if ( academyTab && tab === 4 ) return "&";
	return "";
}

/*
================
selectChatTab

6AB240 replaces only an empty draft or a single command marker.
'&' is a marker on both strips so a lone & is cleared when the tab
changes.
================
*/
export function selectChatTab( input: string, tab: number, academyTab = false ): string {
	if ( !input || input.length === 1 && "#$%/@^~&".includes( input ) ) {
		return chatTabPrefix( tab, academyTab );
	}
	return input;
}

/*
================
composeChat

Port-only, later-native (v1.696, #5996): '&' is Academy chat on both
interfaces. The Academy tab itself stays v1.696-only.
================
*/
export function composeChat( input: string ) {
	const marker = input[0];
	if ( marker === "$" ) {
		const match = /^\$(\S+)\s+([\s\S]+)$/.exec( input );
		if ( !match || !match[2]!.trim() ) return null;
		return { channel: 2, target: match[1]!, text: match[2]!.slice( 0, 100 ) };
	}
	let channel = 1;
	if ( marker === "#" ) channel = 4;
	else if ( marker === "@" ) channel = 5;
	else if ( marker === "%" ) channel = 11;
	else if ( marker === "&" ) channel = 16;
	const text = (channel === 1 ? input : input.slice( 1 )).slice( 0, 100 );
	if ( !text.trim() ) return null;
	return { channel, target: "", text };
}

/*
================
chatLineColor
================
*/
export function chatLineColor( channel: number ): UiQuad["color"] {
	const rgb = ({
		2: 0x9ffffe,
		3: 0xffaec3,
		4: 0x9affd0,
		5: 0xffb541,
		6: 0xffff00,
		7: 0xffaec3,
		10: 0x9ffffe,
		11: 0xc2f573,
		13: 0xdbadf8,
		16: 0x9fd6ff
	} as Record<number, number>)[channel] ?? 0xffffff;
	return [ (rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255, 1 ];
}

/*
================
chatLineText

A training-camp line uses the window caption, UIIT_CTL_TC_TRAININGCAMP
("Academy"). The tab uses the later menu key, whose English is "&Academy".
================
*/
export function chatLineText( line: ChatLine, copy: ( key: string ) => string ) {
	const { channel, name, text, outgoing } = line;
	if ( channel === 7 ) return "(" + copy( "UIIT_MSG_NOTIFY" ) + "):" + text;
	if ( !name ) return text;
	if ( channel === 2 ) {
		const key = outgoing ? "UIIT_CHATERR_WHISPER_TO_MESSAGE" : "UIIT_CHATERR_WHISPER_FROM_MESSAGE";
		return name + "(" + copy( key ) + "):" + text;
	}
	const key = ({
		4: "UIIT_CTL_PARTY",
		5: "UIIT_CTL_GUILD",
		11: "UIIT_STT_GUILD_RESPECT_ALLY",
		16: "UIIT_CTL_TC_TRAININGCAMP"
	} as Record<number, string>)[channel];
	if ( !key ) return name + ":" + text;
	return name + "(" + copy( key ) + "):" + text;
}

/*
================
chatFeedbackText

B367 has no duration field. Never format an unspecified stack value as the
%d in the restriction caption; use the native non-countdown restriction text.
================
*/
export function chatFeedbackText( notice: ChatFeedback, copy: ( key: string ) => string ) {
	if ( notice.key === "UIIT_STT_CANT_CHATTING" ) return copy( "UIIT_MSG_CANT_CHATTING" );
	return copy( notice.key ).replace( /%s/, notice.argument );
}
