/*
===========================================================================

skill-queue.ts - when a skill press is sent, held or denied

A press is decided on the client against the server's clock, never sent to
be refused (a deliberate deviation from retail, which sends every press and
answers a cooling-down one with 0x3005):

	send   a press sent now reaches the server at least ARRIVAL_MARGIN_MS
	       after the skill is ready
	queue  it becomes ready within QUEUE_WINDOW_MS of the press arriving:
	       hold the press in one slot (a newer press replaces it) and send
	       it so it arrives just after the server's cooldown ends
	deny   longer to wait: send nothing, the shortcut slot gives feedback
	       (silent: a sound on every press of a cooling key only nagged)

The press reaches the server one delivery after it is sent, so the client
aims to send at (cooldown end - one delivery + ARRIVAL_MARGIN_MS). The
server's grace window (cooldownGraceMs, 150 ms) absorbs what the round-trip
estimate gets wrong.

The published queue (skillQueue) is that held press, a press the server
queued behind its open command (B2CD count 2, 75BAA0), or a press the
server is running the caster to its target for (approach): the HUD shows
the player which skill comes next in every case.

The round trip is measured from the commands themselves: every skill press
is answered at once by B245 or B2CD, and the time to that first answer is a
sample, smoothed as TCP smooths its RTT (gain 1/8).

===========================================================================
*/

// How far ahead of readiness a press is held instead of denied (the WoW-style
// spell queue window), measured against remaining time minus one-way delivery.
export const QUEUE_WINDOW_MS = 400;
// How late after the server's cooldown end a held press aims to arrive, so the
// server's 100 ms tick rarely has to hold it in its own grace queue.
export const ARRIVAL_MARGIN_MS = 20;
// A press answer later than this is not a round-trip sample (a stall).
const MAX_RTT_SAMPLE_MS = 3000;
const RTT_GAIN = 0.125;
// B2CD kind 1: the server admitted a command (75BAA0).
const ACTION_STATE_ARM = 1;

/*
================
PressDecision
================
*/
export type PressDecision =
	| { readonly kind: "send"; }
	| { readonly kind: "queue"; readonly fireAtMs: number; }
	| { readonly kind: "deny"; readonly remainingMs: number; };

/*
================
decidePress

remainingMs is the local wait until the server's cooldown ends (0 or
undefined when ready), oneWayMs one delivery. The queue window bounds the
wait left once the press reaches the server, so it is the same at any ping.
================
*/
export function decidePress( remainingMs: number | undefined, oneWayMs: number, now: number ): PressDecision {
	if ( !remainingMs || remainingMs <= 0 ) return { kind: "send" };
	const serverWaitMs = remainingMs - oneWayMs;
	const wait = serverWaitMs + ARRIVAL_MARGIN_MS;
	if ( wait <= 0 ) return { kind: "send" };
	if ( serverWaitMs <= QUEUE_WINDOW_MS ) return { kind: "queue", fireAtMs: now + wait };
	return { kind: "deny", remainingMs };
}

/*
================
QueuedPress

A held press: its skill, the command to replay as pressed, and when to
send it.
================
*/
export interface QueuedPress<Command> {
	readonly skill: number;
	readonly command: Command;
	readonly fireAtMs: number;
}

/*
================
SkillQueueState

The skill that comes next and since when. fireAtMs is set while the client
holds it, absent while the server does (its open command decides when).
================
*/
export interface SkillQueueState {
	readonly skill: number;
	readonly sinceMs: number;
	readonly fireAtMs?: number;
}

// Server-confirmed queued skill press tracked alongside its target so
// gameplay prediction can start windup one one-way latency early.
export interface ServerQueuedPress {
	readonly skill: number;
	readonly sinceMs: number;
	readonly target?: number;
	readonly predicted?: boolean;
}

/*
================
DeniedPress

The newest denied press, for the shortcut slot's feedback.
================
*/
export interface DeniedPress {
	readonly skill: number;
	readonly atMs: number;
	readonly remainingMs: number;
}

/*
================
createSkillPressQueue

The one held press, the press the server holds, the newest denial and the
round-trip estimate.
================
*/
export function createSkillPressQueue<Command>() {
	let queued: QueuedPress<Command> | null = null, queuedSince = 0, denied: DeniedPress | null = null;
	let armQueued: ServerQueuedPress | null = null, lastSent: number | undefined, lastSentTarget: number | undefined;
	let approaching: SkillQueueState | null = null, approachTarget = 0;
	let rtt = 0, answerPendingSince: number | null = null, starting = false;
	return {
		/*
		================
		queue

		Hold a press; a newer press replaces the held one.
		================
		*/
		queue( press: QueuedPress<Command>, now: number ) {
			// A re-press of the held skill keeps its indicator steady.
			if ( queued?.skill !== press.skill ) queuedSince = now;
			queued = press;
		},
		/*
		================
		deny

		Record a denial for the slot's feedback.
		================
		*/
		deny( press: DeniedPress ) {
			denied = press;
		},
		/*
		================
		due

		The held press once its time has come, removed from the slot.
		================
		*/
		due( now: number ): QueuedPress<Command> | null {
			if ( !queued || now < queued.fireAtMs ) return null;
			const press = queued;
			queued = null;
			return press;
		},
		/*
		================
		queued
		================
		*/
		queued: () => queued,
		/*
		================
		cancel

		Drop the held press (movement, death, a vanished target).
		================
		*/
		cancel(): boolean {
			const had = queued !== null;
			queued = null;
			return had;
		},
		/*
		================
		sent

		A skill press went out: its first answer times the round trip, and a
		queued answer queues it.
		================
		*/
		sent( now: number, skill: number, target?: number ) {
			lastSent = skill;
			lastSentTarget = target;
			starting = target !== undefined;
			answerPendingSince = now;
			// A newer press replaces the command the server was running for.
			approaching = null;
		},
		/*
		================
		commandSent

		Another object command went out (an attack, a pickup): a queued
		answer now queues that, not a skill.
		================
		*/
		commandSent() {
			lastSent = undefined;
			lastSentTarget = undefined;
			starting = false;
			approaching = null;
		},
		/*
		================
		approach

		A sent press the server first runs the caster to its target for: it
		is next until its cast starts or is refused (approachEnded), or a
		newer command replaces it.
		================
		*/
		approach( skill: number, target: number, now: number ) {
			approaching = approaching?.skill === skill && approachTarget === target ?
				approaching :
				{ skill, sinceMs: now };
			approachTarget = target;
		},
		/*
		================
		targetGone

		The run-up's target left the world: the server's run ends with it.
		True when the published queue changed.
		================
		*/
		targetGone( gid: number ): boolean {
			if ( lastSentTarget === gid ) starting = false;
			if ( !approaching || approachTarget !== gid ) return false;
			approaching = null;
			return true;
		},
		/*
		================
		started

		A cast of the caster opened, or a press was refused. While a command
		waits behind the front one, the cast was the front one's.
		================
		*/
		started() {
			if ( !armQueued ) starting = false;
		},
		/*
		================
		starting

		A press at a target was sent and its cast has not opened: its answer is
		on the way, or the server still walks the caster there. Unlike the
		approach it needs no prediction, so it holds for every target.
		================
		*/
		starting: () => starting,
		/*
		================
		approachEnded

		A cast of the caster opened, or a press was refused: nothing waits
		for an arrival any more. True when the published queue changed.
		================
		*/
		approachEnded(): boolean {
			const had = approaching !== null;
			approaching = null;
			return had;
		},
		/*
		================
		commandCount

		The server's command count (B2CD kind, count). An arm (kind 1) of
		count 2 queued the newest command behind the open one, replacing what
		waited there; a count below 2 means nothing waits. Other kinds at 2
		(a refused replacement) leave the queue as it was. True when the
		published queue changed.
		================
		*/
		commandCount( kind: number, count: number, now: number ): boolean {
			let next = armQueued;
			if ( count < 2 ) next = null;
			else if ( kind === ACTION_STATE_ARM ) {
				next = lastSent === undefined ?
					null :
					armQueued?.skill === lastSent && armQueued?.target === lastSentTarget ?
					armQueued :
					{
						skill: lastSent,
						sinceMs: now,
						...(lastSentTarget !== undefined ? { target: lastSentTarget } : {})
					};
			}
			const changed = next !== armQueued;
			// The waiting press moves to the front: now its own cast is awaited.
			if ( count === 1 && armQueued?.target !== undefined ) starting = true;
			armQueued = next;
			return changed;
		},
		serverQueued(): ServerQueuedPress | null {
			return armQueued;
		},
		markServerQueuedPredicted() {
			if ( armQueued && !armQueued.predicted ) {
				armQueued = { ...armQueued, predicted: true };
			}
		},
		/*
		================
		answered

		B245 or B2CD arrived: the first answer to a sent press is a sample.
		================
		*/
		answered( now: number ) {
			if ( answerPendingSince === null ) return;
			const sample = now - answerPendingSince;
			answerPendingSince = null;
			if ( sample < 0 || sample > MAX_RTT_SAMPLE_MS ) return;
			rtt = rtt ? rtt + (sample - rtt) * RTT_GAIN : sample;
		},
		/*
		================
		oneWayMs

		One delivery: half the smoothed round trip (0 until measured, which
		only makes a held press arrive later).
		================
		*/
		oneWayMs(): number {
			return rtt / 2;
		},
		/*
		================
		state
		================
		*/
		state() {
			const next: SkillQueueState | undefined = queued ?
				{ skill: queued.skill, sinceMs: queuedSince, fireAtMs: queued.fireAtMs } :
				armQueued ?
				{ skill: armQueued.skill, sinceMs: armQueued.sinceMs } :
				approaching ?? undefined;
			return {
				skillQueue: next,
				skillDenied: denied ?? undefined
			};
		},
		/*
		================
		clear
		================
		*/
		clear() {
			queued = null;
			queuedSince = 0;
			denied = null;
			armQueued = null;
			lastSent = undefined;
			lastSentTarget = undefined;
			approaching = null;
			rtt = 0;
			starting = false;
			answerPendingSince = null;
		}
	};
}
