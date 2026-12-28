/*
===========================================================================

notice-box-hud.ts - which notice box is up

A notice with a dialog opens the client's simple message box in the middle of
the screen, over the world, and the newest one takes the place of the last.
Port-only: a dialog with answers sends its button's chat line.

===========================================================================
*/
import type { UiView } from "@/engine/contracts/ui";
import type { SystemNotice } from "@/engine/foundation/gameplay/system-notices";
import { noticeDialogLines } from "@/engine/foundation/ui/notice-dialog";

const CONFIRM = "notice-dialog-confirm";
const CANCEL = "notice-dialog-cancel";
// The placement keeps the dragged box under its title's id.
export const NOTICE_TITLE_ID = "notice-dialog-drag";

/*
================
createNoticeBoxHud
================
*/
export function createNoticeBoxHud() {
	let seen = 0;
	let open: SystemNotice | null = null;
	let held = false;

	return {
		/*
		================
		read

		Takes the notices of a new view. Reports whether one opened its box.
		================
		*/
		read( { session, gameplay }: Pick<UiView, "session" | "gameplay"> ) {
			if ( session?.phase !== "world" ) {
				open = null;
				if ( !gameplay?.localGid ) seen = 0;
				return false;
			}
			let boxed: SystemNotice | null = null;
			for ( const notice of gameplay?.notices ?? [] ) {
				if ( (notice.sequence ?? 0) <= seen ) continue;
				seen = notice.sequence ?? 0;
				if ( notice.dialog ) boxed = notice;
			}
			open = boxed ?? open;
			return !!boxed;
		},
		/*
		================
		answer

		Closes the box when id is one of its buttons, and returns the chat
		line that button sends; null for any other control.
		================
		*/
		answer( id: string ) {
			const answers = open?.dialog?.answers;
			if ( held || !open || id !== CONFIRM && !(id === CANCEL && answers?.cancelLabel) ) return null;
			open = null;
			return (id === CONFIRM ? answers?.confirmChat : answers?.cancelChat) ?? "";
		},
		/*
		================
		hold

		While the world's load failure is on screen the box waits behind it.
		================
		*/
		hold( waits: boolean ) {
			held = waits;
		},
		/*
		================
		visible
		================
		*/
		visible() {
			return !!open && !held;
		},
		/*
		================
		box

		What the open box says and answers.
		================
		*/
		box( copy: ( key: string ) => string ) {
			if ( held || !open?.dialog ) return null;
			const { title, lines, answers } = open.dialog;
			const words: readonly [string, string] | undefined = answers &&
				[ copy( answers.confirmLabel ), copy( answers.cancelLabel ?? "" ) ];
			const text = noticeDialogLines( copy, { ...open, lines } );
			return {
				title: copy( title ),
				lines: [ text ],
				yes: CONFIRM,
				no: CANCEL,
				single: answers?.cancelLabel ? undefined : "confirm",
				words,
				dragId: NOTICE_TITLE_ID
			} as const;
		}
	};
}
