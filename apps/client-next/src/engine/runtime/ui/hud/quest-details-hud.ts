/*
===========================================================================

quest-details-hud.ts - the quest details window's state

Owns which quest the window shows, where it stands, how far its text is
scrolled, the reward items picked in it (#3920) and the question it asks
before giving a quest up or taking a reward. ui.ts routes the window's
events here and draws from state().

A pick belongs to the quest it was made in, and a question to the quest it
was asked about: opening a quest starts with neither. An answer counts once,
and only while its question is open: the controls of the last drawn frame
can still be clicked after the question is gone.

===========================================================================
*/
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import type { UiControl, UiEvent } from "@/engine/contracts/ui";
import { containsPoint } from "@/engine/foundation/ui/hit-test";
import { type QuestReward, rewardNeedsPick } from "@/engine/foundation/ui/quest-presentation";

// GDR_QUESTREWARD's size, and how far the thumb travels on its track.
export const QUEST_DETAILS_WIDTH = 376;
export const QUEST_DETAILS_HEIGHT = 384;
export const QUEST_DETAILS_THUMB_TRAVEL = 206;
export const QUEST_DETAILS_DRAG_ID = "quest-detail-drag";
const THUMB_ID = "quest-detail-thumb";
const CHOICE_PREFIX = "quest-choice:";
// The later client's own lines (CIFQuestReward): none picked, too many
// picked, and not all picked.
const PICK_NONE = "UIIT_STT_QUESTREWARD_MSG01";
const PICK_TOO_MANY = "UIIT_STT_QUESTREWARD_MSG03";
const PICK_TOO_FEW = "UIIT_STT_QUESTREWARD_MSG04";
// The reply under a finished quest's last line, where the reward has to be
// chosen (the server's EncodeNpcDialogReward).
const NPC_REWARD_REPLY = "SN_TALK_COMMON_REWARD";

// The quest states (u10) the window opens for, and the one ready to claim.
const SHOWN_STATES: readonly number[] = [ 1, 2, 7, 8 ];
const READY_TO_CLAIM = 2;

export type QuestQuestion = "" | "abandon" | "reward";

/*
================
QuestDetailsState

scrollMax is what the last drawn page could scroll.
================
*/
export interface QuestDetailsState {
	readonly refId: number;
	readonly x: number;
	readonly y: number;
	readonly scroll: number;
	readonly scrollMax: number;
	readonly picks: readonly number[];
	readonly question: QuestQuestion;
}

/*
================
QuestDetailsDeps

questState is the quest's u10, undefined once the character no longer has it;
titled the character's quest whose title has this text key;
reward what it offers this character, when it has a reward block; lineStep the
distance one arrow or wheel step scrolls; refuse shows one of the window's own
lines.
================
*/
interface QuestDetailsDeps {
	readonly questState: ( refId: number ) => number | undefined;
	readonly titled: ( titleKey: string ) => number | undefined;
	readonly reward: ( refId: number ) => QuestReward | undefined;
	readonly lineStep: () => number;
	readonly refuse: ( key: string ) => void;
	readonly send: ( command: GameplayCommand ) => void;
}

const CLOSED: QuestDetailsState = {
	refId: 0,
	x: 0,
	y: 0,
	scroll: 0,
	scrollMax: 0,
	picks: [],
	question: ""
};

/*
================
questQuestionKey

The line a question asks: the later client's own for a reward, and for
giving up the quest's give-up variant (warn, 5C2290).
================
*/
export function questQuestionKey( question: QuestQuestion, warn: boolean ): string {
	if ( question === "reward" ) return "UIIT_STT_QUESTREWARD_MSG02";
	return warn ? "UIIT_MSG_QUEST_GIVEUP_WINDOW_2" : "UIIT_MSG_QUEST_GIVEUP_WINDOW_1";
}

/*
================
clamp
================
*/
function clamp( value: number, max: number ): number {
	return Math.max( 0, Math.min( Math.max( 0, max ), value ) );
}

/*
================
createQuestDetailsHud
================
*/
export function createQuestDetailsHud( deps: QuestDetailsDeps ) {
	let shown = false;
	let state = CLOSED;
	// The quest last asked about at an NPC.
	let talkedQuest = 0;
	/*
	================
	scrollBy
	================
	*/
	function scrollBy( distance: number ) {
		state = { ...state, scroll: clamp( state.scroll + distance, state.scrollMax ) };
	}
	/*
	================
	close
	================
	*/
	function close() {
		shown = false;
		state = { ...state, question: "" };
	}
	/*
	================
	answerable

	Whether the shown quest can still be claimed, or given up.
	================
	*/
	function answerable( question: QuestQuestion ): boolean {
		const quest = deps.questState( state.refId );
		if ( !shown || quest === undefined ) return false;
		return (quest === READY_TO_CLAIM) === (question === "reward");
	}
	/*
	================
	retire

	Drops a question whose quest is gone or has moved on.
	================
	*/
	function retire() {
		if ( state.question && !answerable( state.question ) ) state = { ...state, question: "" };
	}
	/*
	================
	pick

	Toggles one item. The row's count refuses with the window's own line. A
	changed pick withdraws the question that was asked about the old one.
	================
	*/
	function pick( choice: number ) {
		const reward = deps.reward( state.refId );
		if ( !reward?.choices.some( row => row.refId === choice ) ) return;
		if ( state.picks.includes( choice ) ) {
			state = { ...state, picks: state.picks.filter( picked => picked !== choice ), question: "" };
			return;
		}
		if ( state.picks.length >= reward.selectionCount ) {
			deps.refuse( PICK_TOO_MANY );
			return;
		}
		state = { ...state, picks: [ ...state.picks, choice ], question: "" };
	}
	/*
	================
	claim

	A selection quest asks for its picks, then for a confirmation. A daily's
	values-only block (#6167) claims at once, as a quest with no block does.
	================
	*/
	function claim() {
		if ( !answerable( "reward" ) ) return;
		const reward = deps.reward( state.refId );
		if ( !reward || !rewardNeedsPick( reward ) ) {
			deps.send( { kind: "quest-reward", refId: state.refId } );
			close();
			return;
		}
		if ( state.picks.length < reward.selectionCount ) {
			deps.refuse( state.picks.length === 0 ? PICK_NONE : PICK_TOO_FEW );
			return;
		}
		state = { ...state, question: "reward" };
	}
	/*
	================
	open
	================
	*/
	function open( refId: number ) {
		if ( !SHOWN_STATES.includes( deps.questState( refId ) ?? 0 ) ) return;
		shown = true;
		state = { ...state, refId, scroll: 0, picks: [], question: "" };
	}
	/*
	================
	askAbandon
	================
	*/
	function askAbandon() {
		if ( answerable( "abandon" ) ) state = { ...state, question: "abandon" };
	}
	/*
	================
	confirm
	================
	*/
	function confirm( question: QuestQuestion ) {
		retire();
		if ( state.question !== question ) return;
		const { refId, picks } = state;
		deps.send( question === "abandon" ? { kind: "quest-abandon", refId } : { kind: "quest-reward", refId, picks } );
		close();
	}
	return {
		open,
		close,
		/*
		================
		npcReply

		A row the player chose at an NPC: a quest's title, a page's reply or the
		reward reply. The original opens the reward window together with the
		NPC's last line; here the reply under it does.
		================
		*/
		npcReply( symbol: string ) {
			if ( symbol === NPC_REWARD_REPLY ) open( talkedQuest );
			else talkedQuest = deps.titled( symbol ) ?? talkedQuest;
		},
		/*
		================
		isOpen
		================
		*/
		isOpen(): boolean {
			return shown;
		},
		/*
		================
		state
		================
		*/
		state(): QuestDetailsState {
			retire();
			return state;
		},
		/*
		================
		reward

		The shown quest's reward block, with the choices this character may pick.
		================
		*/
		reward(): QuestReward | undefined {
			return deps.reward( state.refId );
		},
		/*
		================
		withdraw

		Takes the open question back; the window stays.
		================
		*/
		withdraw() {
			state = { ...state, question: "" };
		},
		/*
		================
		fit

		The drawn page can scroll by max.
		================
		*/
		fit( max: number ) {
			state = { ...state, scrollMax: Math.max( 0, max ), scroll: clamp( state.scroll, max ) };
		},
		/*
		================
		control

		True when the pressed control is this window's.
		================
		*/
		control( id: string ): boolean {
			if ( !shown ) return false;
			if ( id === "quest-details-close" ) close();
			else if ( id === "quest-detail-up" ) scrollBy( -deps.lineStep() );
			else if ( id === "quest-detail-down" ) scrollBy( deps.lineStep() );
			else if ( id === "quest-abandon" ) askAbandon();
			else if ( id === "quest-reward" ) claim();
			else if ( id === "quest-abandon-yes" ) confirm( "abandon" );
			else if ( id === "quest-reward-yes" ) confirm( "reward" );
			else if ( id === "quest-abandon-no" || id === "quest-reward-no" ) this.withdraw();
			else if ( id.startsWith( CHOICE_PREFIX ) ) pick( Number( id.slice( CHOICE_PREFIX.length ) ) );
			else return false;
			return true;
		},
		/*
		================
		pointer

		The window's drag, thumb and wheel. True when it took the event.
		================
		*/
		pointer( event: UiEvent, controls: readonly UiControl[], screen: { width: number; height: number; } ): boolean {
			if ( !shown ) return false;
			if ( event.kind === "drag" && event.id === QUEST_DETAILS_DRAG_ID ) {
				state = {
					...state,
					x: clamp( state.x + event.dx, screen.width - QUEST_DETAILS_WIDTH ),
					y: clamp( state.y + event.dy, screen.height - QUEST_DETAILS_HEIGHT )
				};
				return true;
			}
			if ( event.kind === "drag" && event.id === THUMB_ID ) {
				scrollBy( event.dy * state.scrollMax / QUEST_DETAILS_THUMB_TRAVEL );
				return true;
			}
			if ( event.kind !== "scroll" ) return false;
			const page = controls.find( c => c.id === QUEST_DETAILS_DRAG_ID );
			if ( !page || !containsPoint( page.rect, event.x, event.y ) ) return false;
			scrollBy( Math.sign( event.delta ) * deps.lineStep() );
			return true;
		}
	};
}
