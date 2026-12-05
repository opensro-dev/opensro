/*
===========================================================================

dock-status.ts - the dock's status line above the bottom row

The frontend's status (a refusal, a request in flight) shows here; with
none, a chosen character's own state does: a refused queued rename, or
its deletion waiting.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { CharacterRecord } from "@/engine/contracts/session";
import type { FrontendSnapshot } from "@/engine/contracts/frontend";
import { catalogMessage } from "@/engine/foundation/ui/catalog-message";
import { renameCancelledText } from "@/engine/foundation/gameplay/name-change";
import { titleTextBox } from "@/engine/foundation/rendering/ui-glyphs";
import { layoutColor, type TitleFrame } from "./frame";

// The line's place: in from the left, below the bottom bar's top.
const STATUS_LEFT = 26;
const STATUS_ROW = 29;
const STATUS_HEIGHT = 100;
const DELETE_WAITING_KEY = "UIO_STT_CHAR_DEL_WAITING";

/*
================
drawDockStatus
================
*/
export function drawDockStatus( frame: TitleFrame, chosen: CharacterRecord | undefined ) {
	const status = statusOf( frame.state, chosen );
	if ( !status ) return;
	const data = frame.data!, node = frame.nodes!.GDR_TEXT_MESSAGE!;
	const area: UiRect = [ STATUS_LEFT, frame.bottom + STATUS_ROW, frame.w - STATUS_LEFT, STATUS_HEIGHT ];
	frame.quads.push(
		...titleTextBox(
			data.font,
			catalogMessage( status, data.text[status.key] ),
			area,
			area,
			layoutColor(
				node.fontColor!,
				1
			),
			{ ...node, vAlign: 0 }
		)
	);
}

/*
================
statusOf

#1689 (port-only): a refused queued rename names itself in the suffix;
its key reads no catalogue entry, so the line is the suffix alone.
================
*/
function statusOf( state: FrontendSnapshot, chosen: CharacterRecord | undefined ) {
	if ( state.status ) return state.status;
	if ( chosen?.renameCancelled ) {
		return { key: "", suffix: renameCancelledText( chosen.renameCancelled, chosen.name ) };
	}
	if ( chosen?.deletePending ) return { key: DELETE_WAITING_KEY, suffix: "" };
	return null;
}
