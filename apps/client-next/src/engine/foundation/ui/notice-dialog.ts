/*
===========================================================================

notice-dialog.ts - what a notice box says, and the port-only prompts' text

===========================================================================
*/
import { noticeText } from "./notice-text";
export const PRIVATE_PROMPT_COPY: Readonly<Record<string, string>> = {
	UIIT_PORT_REBUILD_TITLE: "Unlock refunded SP?",
	UIIT_PORT_REBUILD_BODY:
		"Pause auto-training first.\nUnlock lets you train again. It spends no SP.\nLater keeps your refund locked.",
	UIIT_PORT_REBUILD_UNLOCK: "Unlock",
	UIIT_PORT_REBUILD_LATER: "Later",
	UIIT_PORT_CONTRIBUTOR_TITLE: "Contributor title",
	UIIT_PORT_CONTRIBUTOR_ELSEWHERE: "Your Contributor title is on another of your accounts.\nMove it to this account?",
	UIIT_PORT_CONTRIBUTOR_HOLDER:
		"Your Contributor title is on this account.\nTo move it, log in on another account and type /contributor here.",
	UIIT_PORT_CONTRIBUTOR_MOVE: "Move it here",
	UIIT_PORT_CONTRIBUTOR_KEEP: "Keep it there"
} as const;

/*
================
noticeDialogLines

The text a notice dialog shows: each line key's copy with the
notice's arguments applied, localized arguments included (the
fortress position completion's one line names the member and the
position title). Lines join with newlines, where the message box breaks.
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
