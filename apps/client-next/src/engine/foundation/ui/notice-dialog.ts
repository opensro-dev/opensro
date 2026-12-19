/*
===========================================================================

notice-dialog.ts - shared confirmation layout and port-only prompt text

===========================================================================
*/
import { messageBox } from "./message-box";
import { textBoxLines } from "./text-lines";
import { noticeText } from "./notice-text";
export const PRIVATE_PROMPT_COPY: Readonly<Record<string, string>> = {
	UIIT_PORT_REBUILD_TITLE: "Unlock refunded SP?",
	UIIT_PORT_REBUILD_BODY:
		"Stop any bot that buys skills first.\nUnlock lets you train again. It spends no SP.\nLater keeps your refund locked.",
	UIIT_PORT_REBUILD_UNLOCK: "Unlock",
	UIIT_PORT_REBUILD_LATER: "Later",
	UIIT_PORT_CONTRIBUTOR_TITLE: "Contributor title",
	UIIT_PORT_CONTRIBUTOR_ELSEWHERE: "Your Contributor title is on another of your accounts.\nMove it to this account?",
	UIIT_PORT_CONTRIBUTOR_HOLDER:
		"Your Contributor title is on this account.\nTo move it, log in on another account and type /contributor here.",
	UIIT_PORT_CONTRIBUTOR_MOVE: "Move it here",
	UIIT_PORT_CONTRIBUTOR_KEEP: "Keep it there"
} as const;
// An answered dialog's two buttons: wide enough for a short phrase each.
const ANSWER_WIDTH = 104;
const ANSWER_GAP = 4;
/*
================
noticeDialog
================
*/
// 52A0F0 sets line spacing 23. 52DB20 wraps plain text at 600 before
// 52BCF0 expands the 360x151 minimum. 52E720 positions the body at 30,65.
export function noticeDialog(
	width: number,
	height: number,
	value: string,
	measure: ( value: string ) => number,
	position: readonly [number, number] | null = null,
	answered = false
) {
	const lines = textBoxLines( value, 600, measure ),
		bodyWidth = Math.max( 300, ...lines.map( measure ) ),
		bodyHeight = Math.max( 29, lines.length * 23 );
	const box = messageBox( width, height, bodyWidth + 60, bodyHeight + 122, position ), [x, y, w, h] = box.frame;
	return {
		...box,
		lines,
		body: [ x + 30, y + 65, bodyWidth, bodyHeight ] as const,
		// An answered dialog (port-only) sets two buttons side by side under
		// the body where the native one stands centred.
		confirm: answered ?
			[ x + Math.trunc( w / 2 ) - ANSWER_WIDTH - ANSWER_GAP, y + h - 37, ANSWER_WIDTH, 24 ] as const :
			[ x + Math.trunc( w / 2 ) - 38, y + h - 37, 76, 24 ] as const,
		cancel: [ x + Math.trunc( w / 2 ) + ANSWER_GAP, y + h - 37, ANSWER_WIDTH, 24 ] as const
	};
}

/*
================
noticeDialogLines

The text a notice dialog shows: each line key's copy with the
notice's arguments applied, localized arguments included (the
fortress position completion's one line names the member and the
position title). Lines join with newlines for noticeDialog's wrap.
Formatting is noticeText's, the same projection the guide uses.
================
*/
export function noticeDialogLines(
	copy: ( key: string ) => string,
	dialog: {
		readonly lines: readonly string[];
		readonly arguments?: readonly string[];
		readonly localizedArguments?: readonly (string | null)[];
	}
): string {
	return dialog.lines
		.map( key =>
			noticeText( copy, {
				key,
				value: 0,
				arguments: dialog.arguments,
				localizedArguments: dialog.localizedArguments
			} )
		)
		.join( "\n" );
}
