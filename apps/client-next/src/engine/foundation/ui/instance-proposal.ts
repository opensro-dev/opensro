/*
===========================================================================

instance-proposal.ts - the quest instance invitation's question

0x3393 type 7 (0x7644E0's type-7 arm) opens the simple confirm box tagged
simple_msgbox_type 4 (the box site at 0x75C160): caption
UIIT_STT_CONFIRM_BOX, one question line, and a yes/no answer the parent
forwards as {1, button}. The box has its own social slot, so it can be
open beside the invitation and the resurrection question (consent.ts).

Geometry is the simple message box's: 7644E0 opens it through
CGInterface_ShowSimpleMessageBox (6888C0, Yes/No type 1), which creates
the box and lays it out by its text (CIFSimpleMessageBox_LayoutControls
52E720, at least 360x151: textMessageBoxLayout), not the party proposal
frame #2334 had inferred (#4403).

===========================================================================
*/

/*
================
instanceQuestion

The box's one question line.
================
*/
export function instanceQuestion(): readonly string[] {
	return [ "UIIT_MSG_QUEST_ENTER_INSTANCE" ];
}
