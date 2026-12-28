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
			const last = seen, news = ( notice: SystemNotice ) => (notice.sequence ?? 0) > last;
			const fresh = (gameplay?.notices ?? []).filter( news );
			seen = Math.max( seen, ...fresh.map( notice => notice.sequence ?? 0 ) );
			const boxed = fresh.filter( notice => notice.dialog ).at( -1 );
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
			if ( !open || id !== CONFIRM && !(id === CANCEL && answers?.cancelLabel) ) return null;
			open = null;
			return (id === CONFIRM ? answers?.confirmChat : answers?.cancelChat) ?? "";
		},
		/*
		================
		visible
		================
		*/
		visible() {
			return !!open;
		},
		/*
		================
		box

		What the open box says and answers.
		================
		*/
		box( copy: ( key: string ) => string ) {
			if ( !open?.dialog ) return null;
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
