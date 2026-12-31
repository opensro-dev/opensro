/*
===========================================================================
training-hud.ts - own one explicit selection, never a saved training script.

One native request may be in flight. A matching receipt AND the earned rank
must arrive before another can leave. Stopping cannot recall a sent request.
===========================================================================
*/
import type { UiView } from "@/engine/contracts/ui";
import type { GameplayCommand, GameplayState } from "@/engine/contracts/gameplay";
import {
	practiceRefusalNotice,
	practiceReason,
	PRACTICE_MASTERY,
	type PracticeRequest
} from "@/engine/foundation/ui/practice-box";
import { masteryBudget, trainingQuote, type Costs, type TrainingStep } from "./training-plan";

const MIN_REQUEST_MS = 80;
const RESPONSE_MS = 10000;
const STOPPED = "Stopped. Review your skills.";
const SHIFT: Readonly<Record<string, number>> = {
	"skill-confirm-less": -1,
	"skill-confirm-more": 1,
	"skill-confirm-five": 5,
	"skill-confirm-ten": 10
};
interface Data {
	readonly masteryCosts: Costs;
	readonly countries: Readonly<Record<number, number>>;
}
export interface TrainingSelection {
	request: PracticeRequest;
	quote: ReturnType<typeof trainingQuote>;
	gid: number;
	character: string | undefined;
	target: number;
	done: number;
	pending: boolean;
	receipt: number;
	sentAt: number;
	error: string;
}
type Send = ( command: GameplayCommand ) => void;

/*
================
earned
================
*/
function earned( run: TrainingSelection, game: GameplayState, rank: TrainingStep ) {
	if ( run.request.mode === PRACTICE_MASTERY ) {
		return game.progression?.masteries.find( m => m.id === rank.id )?.level === rank.level;
	}
	return game.skills?.includes( rank.id );
}

/*
================
sendNext

Recheck prices, stats, prerequisites and total allowance at dispatch.
Never substitute a cheaper or shorter plan for the one confirmed.
================
*/
function sendNext( run: TrainingSelection, view: UiView, data: Data, send: Send, now: number ) {
	const game = view.gameplay!;
	const step = run.quote.steps[run.done]!;
	const request = { mode: run.request.mode, id: step.id };
	const current = trainingQuote( request, game, data.masteryCosts, masteryBudget( view, data.countries ) );
	const rest = run.quote.steps.slice( run.done, run.target );
	const changed = rest.some( ( r, i ) =>
		r.id !== current.steps[i]?.id || r.level !== current.steps[i]?.level || r.cost !== current.steps[i]?.cost
	);
	if ( changed ) {
		run.error = current.steps.length < rest.length ? current.limit : STOPPED;
		return;
	}
	run.receipt = game.trainingReceipt ?? 0;
	run.sentAt = now;
	run.pending = true;
	send( { kind: request.mode === PRACTICE_MASTERY ? "mastery-train" : "skill-train", id: request.id } );
}

/*
================
sameWorld
================
*/
function sameWorld( run: TrainingSelection, view: UiView ) {
	return view.worldReady && view.session?.phase === "world" && !view.worldError &&
		view.gameplay?.localGid === run.gid && view.session.character === run.character;
}

/*
================
createTrainingHud
================
*/
export function createTrainingHud( send: Send ) {
	let run: TrainingSelection | null = null;
	let time = 0;
	return {
		read: () => run,
		close: () => {
			run = null;
		},
		open( request: PracticeRequest, view: UiView, data: Data | undefined | null ) {
			const game = view.gameplay;
			if ( (run && !run.error && (run.pending || run.done)) || !game || !data || game.trainingPending ) return;
			const quote = trainingQuote( request, game, data.masteryCosts, masteryBudget( view, data.countries ) );
			run = {
				request,
				quote,
				gid: game.localGid,
				character: view.session?.character,
				target: 1,
				done: 0,
				pending: false,
				receipt: 0,
				sentAt: 0,
				error: quote.steps.length ? "" : quote.limit
			};
		},
		control( id: string, view: UiView, data: Data | undefined | null ) {
			if ( !run ) return;
			if ( id === "skill-confirm-cancel" || !data || !sameWorld( run, view ) ) {
				run = null;
				return;
			}
			if ( run.pending || run.done || run.error ) return;
			if ( id === "skill-confirm-max" ) run.target = run.quote.steps.length;
			else if ( id === "skill-confirm-one" ) run.target = 1;
			else if ( id === "skill-confirm-ok" ) {
				const refusal = practiceRefusalNotice(
					practiceReason( run.request, view.gameplay, data.masteryCosts )
				);
				if ( refusal ) {
					run = null;
					send( { kind: "local-notice", notice: refusal } );
					return;
				}
				sendNext( run, view, data, send, time );
				if ( run.target === 1 && !run.error ) run = null;
			} else run.target = Math.max( 1, Math.min( run.quote.steps.length, run.target + (SHIFT[id] ?? 0) ) );
		},
		step( view: UiView, now: number, visible: boolean, data: Data | undefined | null ) {
			time = now;
			if ( !run ) return false;
			if ( !visible || !data || !sameWorld( run, view ) ) {
				run = null;
				return true;
			}
			if ( run.error || (!run.pending && !run.done) ) return false;
			const game = view.gameplay!, elapsed = now - run.sentAt;
			if ( game.trainingError || elapsed >= RESPONSE_MS ) {
				run.error = "Timed out. Check skill levels.";
				return true;
			}
			if ( game.trainingPending ) return false;
			if ( !run.pending ) {
				if ( game.trainingReceipt !== run.receipt + 1 ) {
					run.error = STOPPED;
					return true;
				}
				if ( elapsed < MIN_REQUEST_MS ) return false;
				sendNext( run, view, data, send, now );
				return true;
			}
			if ( (game.trainingReceipt ?? 0) === run.receipt ) return false;
			const rank = run.quote.steps[run.done]!;
			if ( game.trainingReceipt !== run.receipt + 1 || !earned( run, game, rank ) ) {
				run.error = STOPPED;
				return true;
			}
			run.pending = false;
			if ( ++run.done === run.target ) run = null;
			return true;
		}
	};
}
