/*
===========================================================================

chat-panel-copy.ts - the port's chat panel words

Port-only, not native. The chat panel in ui.ts draws its channel
buttons from the shipped All, Whisper, Party and Guild rows; the Union
channel and the panel's own labels (the pager, the edit boxes, the send
button and the speaker fallback) ride UIIT_PORT_CHAT_PANEL_* keys with
their English here.

===========================================================================
*/

// Port key -> its English template. tooltipFormat fills the %s arguments
// in order.
const CHAT_PANEL_COPY = {
	// The one channel the shipped catalogue does not name.
	UIIT_PORT_CHAT_PANEL_UNION: "Union",
	// The pager under the lines.
	UIIT_PORT_CHAT_PANEL_OLDER: "Older",
	UIIT_PORT_CHAT_PANEL_NEWER: "Newer",
	// The speaker fallback and the whisper prefix.
	UIIT_PORT_CHAT_PANEL_UNKNOWN_SPEAKER: "Unknown speaker",
	UIIT_PORT_CHAT_PANEL_TO: "To %s",
	// The two edit boxes and the send button.
	UIIT_PORT_CHAT_PANEL_RECIPIENT: "Whisper recipient",
	UIIT_PORT_CHAT_PANEL_MESSAGE: "Chat message",
	UIIT_PORT_CHAT_PANEL_SEND: "Send"
} as const;

/*
================
CHAT_PANEL_CHANNELS

The channel buttons in their draw order: the wire channel number and
its text key.
================
*/
export const CHAT_PANEL_CHANNELS = [
	[ 1, "UIIT_CTL_CHAT_ALL" ],
	[ 2, "UIIT_CTL_WHISPER" ],
	[ 4, "UIIT_STT_PARTY" ],
	[ 5, "UIIT_CTL_GUILD" ],
	[ 11, "UIIT_PORT_CHAT_PANEL_UNION" ]
] as const;

/*
================
chatPanelLabels

The panel's own words, resolved through the HUD's lookup: the pager, the
edit boxes and the send button.
================
*/
export function chatPanelLabels( copy: ( key: string ) => string ) {
	return {
		older: copy( "UIIT_PORT_CHAT_PANEL_OLDER" ),
		newer: copy( "UIIT_PORT_CHAT_PANEL_NEWER" ),
		recipient: copy( "UIIT_PORT_CHAT_PANEL_RECIPIENT" ),
		message: copy( "UIIT_PORT_CHAT_PANEL_MESSAGE" ),
		send: copy( "UIIT_PORT_CHAT_PANEL_SEND" )
	};
}

/*
================
chatPanelCopy

The text of a chat panel key; "" for any other key.
================
*/
export function chatPanelCopy( key: string ): string {
	return Object.hasOwn( CHAT_PANEL_COPY, key ) ?
		CHAT_PANEL_COPY[key as keyof typeof CHAT_PANEL_COPY] :
		"";
}
