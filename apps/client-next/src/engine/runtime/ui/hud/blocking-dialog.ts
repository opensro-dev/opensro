/*
===========================================================================

blocking-dialog.ts - the Blocking panel's remove and entry boxes

The Blocking panel's dialog step: the remove confirmation (a 6888C0 simple
message box) and the block-name entry window.

===========================================================================
*/
import type { UiControl } from "@/engine/contracts/ui";

/*
================
BlockingDialogPaint

The frame's modal window and the two dialog boxes, lent by ui.ts.
================
*/
export interface BlockingDialogPaint {
	modalWindow( body: () => void ): UiControl[];
	simpleMessageBox( box: { title: string; lines: string[]; yes: string; no: string; } ): void;
	insertMessage(
		box: { mode: 7; prompt: string; id: string; value: string; limit: number; buttons: [string, string]; }
	): void;
}

/*
================
BlockingDialogView

The Blocking panel's open dialog state and its text lookup.
================
*/
export interface BlockingDialogView {
	readonly question: string | null;
	readonly input: string;
	readonly asked: string;
	readonly nameId: string;
	readonly nameLength: number;
	readonly copy: ( key: string ) => string;
}

/*
================
drawBlockingDialog

Draws the open Blocking dialog and returns its controls, or undefined when
no dialog is open.
================
*/
export function drawBlockingDialog(
	paint: BlockingDialogPaint,
	view: BlockingDialogView
): UiControl[] | undefined {
	if ( view.question === "remove" ) {
		// 61B6C0 / 61E340 ask through a 6888C0 simple message box, type 1:
		// white text and Yes/No, unlike the entry window below.
		return paint.modalWindow( () => {
			paint.simpleMessageBox( {
				title: view.copy( "UIIT_STT_CONFIRM_BOX" ),
				lines: [ view.copy( "UIIT_STT_BLOCKMAN_DELETE_WND" ).replace( "%s", () => view.asked ) ],
				yes: "blocking-ok",
				no: "blocking-cancel"
			} );
		} );
	}
	if ( !view.question ) return undefined;
	return paint.modalWindow( () => {
		paint.insertMessage( {
			mode: 7,
			prompt: view.copy( "UIIT_STT_BLOCKMAN_ENTRY_WND" ),
			id: view.nameId,
			value: view.input,
			limit: view.nameLength,
			buttons: [ "blocking-ok", "blocking-cancel" ]
		} );
	} );
}
