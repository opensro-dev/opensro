/*
===========================================================================

title-format.ts - what a title's format string prints

A RefTitle format ("<Big Spender> %s") names a character through
its one %s: the name board prints the name through the format
(overhead-layout.ts titledDisplayName). Two more readers need the
format's other shapes: the chat line leads a titled sender with
the bracketed label alone (the later client's
CIFChatViewer_FormatLinePrefix prints "<Title>Name"), and the
Title window lists the label beside when the title was granted.

===========================================================================
*/

/*
================
titleLabel

The format with its %s spent: the bracketed label a chat line
leads with and the Title window lists ("<Big Spender>"). A format
with no %s in it is a bad row and labels nothing - the same guard
titledDisplayName keeps, so a bad row can never dress a line.
================
*/
export function titleLabel( format: string ): string {
	if ( !format.includes( "%s" ) ) return "";
	return format.replace( "%s", "" ).replace( /\s+/g, " " ).trim();
}

/*
================
titleGrantedText

When a title was granted, as the Title window's acquired column
reads it: "YYYY-MM-DD HH:mm" on this machine's clock. The later
client's window shows a use time (UIIT_STT_TITLE_USE_TIME); the
snapshot carries the grant instant, so the grant is what prints.
================
*/
export function titleGrantedText( grantedAtMs: number ): string {
	const at = new Date( grantedAtMs );
	const pad = ( value: number ) => String( value ).padStart( 2, "0" );
	return `${at.getFullYear()}-${pad( at.getMonth() + 1 )}-${pad( at.getDate() )} ` +
		`${pad( at.getHours() )}:${pad( at.getMinutes() )}`;
}
