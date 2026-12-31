/*
===========================================================================

dock-dialog.ts - the dock's deletion and restore warning dialog

The warning popup (GDR_STA_WPOPUP) asks to confirm deleting or restoring
a character, over a half shade. While it is up it is the only thing that
takes input: the dock's own controls are dropped.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { FrontendSnapshot } from "@/engine/contracts/frontend";
import { titleTextBox } from "@/engine/foundation/rendering/ui-glyphs";
import { fitUiGroup } from "@/engine/foundation/ui/layout";
import type { TitleNode } from "../internal/title-contract";
import { deletionWarning } from "../deletion-window";
import { demandFaces, faceOf } from "./button";
import { authoredText, childRect, fill, image, layoutColor, picture, type TitleFrame } from "./frame";

// The popup's size, centred in the window.
const DIALOG_WIDTH = 344;
const DIALOG_HEIGHT = 192;
// The shade under the popup: half black at full alpha.
const DIALOG_SHADE = 128 / 255;
// The popup keeps this far inside the window.
const DIALOG_INSET = 8;
const ACCEPT_NODE = "GDR_BTN_WACCEPT";
const INFO_NODE = "GDR_TB_INFO";
const NAME_NODE = "GDR_STA_WNAME";
const ACCEPT_ID = "dock:warning-accept";
const CANCEL_ID = "dock:warning-cancel";

/*
================
DockDialog
================
*/
type DockDialog = NonNullable<FrontendSnapshot["dialog"]>;

/*
================
drawDockDialog
================
*/
export function drawDockDialog( frame: TitleFrame, dialog: DockDialog ) {
	const { w, h, full } = frame, alpha = dialog.alpha;
	const parent: UiRect = [
		Math.trunc( (w - DIALOG_WIDTH) / 2 ),
		Math.trunc( (h - DIALOG_HEIGHT) / 2 ),
		DIALOG_WIDTH,
		DIALOG_HEIGHT
	];
	fill( frame, full, alpha * DIALOG_SHADE );
	picture( frame, "GDR_STA_WPOPUP", parent, alpha );
	frame.controls.length = 0;
	const firstQuad = frame.quads.length;
	const section = frame.data!.dockSections.find( s => s.name === "Warning" );
	for ( const node of section?.nodes ?? [] ) drawDialogNode( frame, node, parent, dialog );
	fitUiGroup(
		frame.quads,
		frame.controls,
		firstQuad,
		0,
		[ DIALOG_INSET, DIALOG_INSET, w - 2 * DIALOG_INSET, h - 2 * DIALOG_INSET ],
		full
	);
}

/*
================
drawDialogNode
================
*/
function drawDialogNode( frame: TitleFrame, node: TitleNode, parent: UiRect, dialog: DockDialog ) {
	const area = childRect( node, parent ), value = dialogText( frame, node, dialog ), data = frame.data!;
	if ( node.ddj ) drawDialogButton( frame, node, area, value, dialog );
	if ( node.name !== INFO_NODE ) {
		authoredText( frame, node, value, area, dialog.alpha );
		return;
	}
	frame.quads.push(
		...titleTextBox( data.font, value, area, area, layoutColor( node.fontColor!, dialog.alpha ), node )
	);
}

/*
================
dialogText

A node's text: the character's name, the accept caption and the
question, each for deleting or for restoring. The delete question names
the shard's own wait where that is not the shipped seven days.
================
*/
export function dialogText( frame: Pick<TitleFrame, "data">, node: TitleNode, dialog: DockDialog ) {
	if ( node.name === NAME_NODE ) return dialog.character;
	const restore = dialog.kind === "restore-character";
	const warning = restore || node.name !== INFO_NODE ? undefined : deletionWarning( dialog.deletionWindowHours );
	if ( warning ) return warning;
	const key = node.name === ACCEPT_NODE ?
		(restore ? "UIO_STT_CHAR_RECOVERY" : "UIO_SELCHAR_CTL_DELETE") :
		node.name === INFO_NODE ?
		(restore ? "UIO_STT_CHAR_RECOVERY_CONFIRM" : "UIO_STT_CHAR_DEL_CONFIRM") :
		node.text;
	return frame.data!.text[key ?? ""] ?? "";
}

/*
================
drawDialogButton

Accept or cancel: usable only once the popup has opened.
================
*/
function drawDialogButton( frame: TitleFrame, node: TitleNode, area: UiRect, value: string, dialog: DockDialog ) {
	const id = node.name === ACCEPT_NODE ? ACCEPT_ID : CANCEL_ID, path = node.ddj!.publicPath;
	frame.paths.push( path );
	demandFaces( frame.paths, path );
	image( frame, faceOf( frame, path, id ), area, dialog.alpha );
	frame.controls.push( { id, kind: "button", label: value, rect: area, disabled: dialog.phase !== "open" } );
}
