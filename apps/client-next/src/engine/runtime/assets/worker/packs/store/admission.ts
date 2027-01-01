/*
===========================================================================

admission.ts - the store's bounded queue of Cache Storage operations

Every native cache operation runs through admit(). A bounded FIFO gives
healthy bursts a turn. Queue wait and native execution each have a
deadline. Cancellation removes unstarted work, but native work keeps its
slot until settlement. A timeout suspends admission until that work
(including body cancellation) settles; it never disables the owner.

Operations past their deadline that have not settled yet are counted in
stalled. While any is open the store takes no new work: a stuck backend
stays suspended, a slow one resumes when its late operation settles. A
timeout fails only its own caller; later reads may still use the verified
disk entries.

===========================================================================
*/

import { CACHE_QUEUE_FULL_MESSAGE, CACHE_SUSPENDED_MESSAGE, CACHE_TIMEOUT_MESSAGE } from "./failures";

// Optional disk reads must yield well before the network's 15-second stall window.
export const CACHE_OPERATION_MS = 2000;
// Native operations (and response body cleanups) running at once.
export const MAX_CACHE_OPERATIONS = 8;
// Waiting callers own no native work and leave at their deadline, so this
// only bounds a runaway caller. It stands well above one real burst: a
// refused read is downloaded again, and a city's walkable ground reads 134
// files together (Jangan), which 64 places turned into 70 downloads of
// stored files at every teleport.
export const MAX_CACHE_WAITERS = 1024;

/*
================
Admission

The queue's state: waiting tickets in arrival order (keyed by their
sequence number, so a cancelled one leaves at once), native operations
and body cleanups holding a slot, and operations or cleanups past their
deadline.
================
*/
export type Admission = {
	queue: Map<number, Ticket<any>>;
	nextTicket: number;
	outstanding: number;
	cleanups: number;
	stalled: number;
};

/*
================
AdmitOptions

signal cancels the caller's wait. abandoned receives a value that
settled after its caller stopped waiting. dispose runs at settlement
while the operation still holds its slot, before the queue drains: a
result handed to cleanup there (a presence check's body) is counted in
the same step its slot frees, so queued work can never run beside it
past MAX_CACHE_OPERATIONS, and cleanup admission is never already full
when it is handed over. deadlineMs replaces CACHE_OPERATION_MS.
================
*/
export type AdmitOptions<T> = {
	signal?: AbortSignal;
	abandoned?: ( value: T ) => void;
	dispose?: ( value: T ) => void;
	deadlineMs?: number;
};

/*
================
Ticket

One admitted operation, from its queueing to its settlement.
================
*/
type Ticket<T> = {
	id: number;
	operation: ( deadline: AbortSignal ) => Promise<T>;
	options: AdmitOptions<T>;
	deadlineMs: number;
	resolve: ( value: T ) => void;
	reject: ( error: unknown ) => void;
	// The caller still waits; the deadline passed while native work ran;
	// the native work began.
	waiting: boolean;
	overdue: boolean;
	started: boolean;
	deadline: AbortController;
	timer: ReturnType<typeof setTimeout> | undefined;
	// The caller's abort listener: one reference, for its removal.
	cancel: () => void;
};

/*
================
createAdmission
================
*/
export function createAdmission(): Admission {
	return { queue: new Map(), nextTicket: 0, outstanding: 0, cleanups: 0, stalled: 0 };
}

/*
================
admit

Runs operation when a slot frees, under its deadline. The ticket's
resolve and reject call the promise's own, here, where they are known.
================
*/
export function admit<T>(
	admission: Admission,
	operation: ( deadline: AbortSignal ) => Promise<T>,
	options: AdmitOptions<T> = {}
): Promise<T> {
	options.signal?.throwIfAborted();
	if ( admission.stalled > 0 ) return Promise.reject( Error( CACHE_SUSPENDED_MESSAGE ) );
	if ( admission.queue.size >= MAX_CACHE_WAITERS ) return Promise.reject( Error( CACHE_QUEUE_FULL_MESSAGE ) );
	return new Promise<T>( ( resolve, reject ) =>
		enlist( admission, {
			id: admission.nextTicket++,
			operation,
			options,
			deadlineMs: options.deadlineMs ?? CACHE_OPERATION_MS,
			resolve: value => resolve( value ),
			reject: error => reject( error ),
			waiting: true,
			overdue: false,
			started: false,
			deadline: new AbortController(),
			timer: undefined,
			cancel: () => {}
		} )
	);
}

/*
================
enlist

The ticket queued, its wait deadline armed and its cancellation heard.
================
*/
function enlist<T>( admission: Admission, ticket: Ticket<T> ) {
	const signal = ticket.options.signal;
	ticket.cancel = () => fail( admission, ticket, signal!.reason );
	ticket.timer = setTimeout( () => expire( admission, ticket ), ticket.deadlineMs );
	signal?.addEventListener( "abort", ticket.cancel, { once: true } );
	admission.queue.set( ticket.id, ticket );
	drain( admission );
}

/*
================
fail

The caller's wait ends with error; an unstarted ticket leaves the queue.
================
*/
function fail<T>( admission: Admission, ticket: Ticket<T>, error: unknown ) {
	ticket.waiting = false;
	ticket.options.signal?.removeEventListener( "abort", ticket.cancel );
	if ( !ticket.started ) {
		clearTimeout( ticket.timer );
		admission.queue.delete( ticket.id );
	}
	ticket.reject( error );
}

/*
================
expire

The ticket's deadline: a started one suspends admission until its native
work settles.
================
*/
function expire<T>( admission: Admission, ticket: Ticket<T> ) {
	if ( ticket.started ) {
		ticket.overdue = true;
		admission.stalled++;
	}
	ticket.deadline.abort( Error( CACHE_TIMEOUT_MESSAGE ) );
	fail( admission, ticket, ticket.deadline.signal.reason );
	drain( admission );
}

/*
================
start

The native work begins, under a fresh execution deadline.
================
*/
function start<T>( admission: Admission, ticket: Ticket<T> ) {
	ticket.started = true;
	clearTimeout( ticket.timer );
	ticket.timer = setTimeout( () => expire( admission, ticket ), ticket.deadlineMs );
	admission.outstanding++;
	invoke( ticket ).then(
		value => settled( admission, ticket, value ),
		error => refused( admission, ticket, error )
	);
}

/*
================
invoke

The operation's promise; a synchronous throw becomes its rejection.
================
*/
function invoke<T>( ticket: Ticket<T> ): Promise<T> {
	try {
		return ticket.operation( ticket.deadline.signal );
	} catch ( error ) {
		return Promise.reject( error );
	}
}

/*
================
releaseSlot

The ticket's slot, timer, listener and stall count, freed at settlement.
================
*/
function releaseSlot<T>( admission: Admission, ticket: Ticket<T> ) {
	admission.outstanding--;
	clearTimeout( ticket.timer );
	ticket.options.signal?.removeEventListener( "abort", ticket.cancel );
	if ( ticket.overdue ) admission.stalled--;
}

/*
================
settled
================
*/
function settled<T>( admission: Admission, ticket: Ticket<T>, value: T ) {
	ticket.options.dispose?.( value );
	releaseSlot( admission, ticket );
	if ( ticket.waiting ) ticket.resolve( value );
	else ticket.options.abandoned?.( value );
	drain( admission );
}

/*
================
refused
================
*/
function refused<T>( admission: Admission, ticket: Ticket<T>, error: unknown ) {
	releaseSlot( admission, ticket );
	fail( admission, ticket, error );
	drain( admission );
}

/*
================
drain

FIFO admission counts native work, including abandoned response cleanup.
Suspension rejects waiting callers without starting their operations.
================
*/
export function drain( admission: Admission ) {
	if ( admission.stalled > 0 ) {
		// fail takes each unstarted ticket out of the queue.
		for ( const id of [ ...admission.queue.keys() ] ) {
			fail( admission, admission.queue.get( id )!, Error( CACHE_SUSPENDED_MESSAGE ) );
		}
		return;
	}
	while ( admission.queue.size && admission.outstanding + admission.cleanups < MAX_CACHE_OPERATIONS ) {
		start( admission, takeFirst( admission ) );
	}
}

/*
================
takeFirst

The longest-waiting ticket, out of the queue.
================
*/
function takeFirst( admission: Admission ): Ticket<any> {
	const id: number = admission.queue.keys().next().value!;
	const ticket = admission.queue.get( id )!;
	admission.queue.delete( id );
	return ticket;
}

/*
================
trackCleanup

Retain cancellation admission until native settlement, even after a read fails.
================
*/
export function trackCleanup( admission: Admission, completion: Promise<void>, overdue = false ) {
	admission.cleanups++;
	if ( overdue ) admission.stalled++;
	const timer = setTimeout( () => {
		if ( !overdue ) {
			overdue = true;
			admission.stalled++;
		}
		drain( admission );
	}, CACHE_OPERATION_MS );
	void completion.catch( () => {} ).finally( () => {
		admission.cleanups--;
		clearTimeout( timer );
		if ( overdue ) admission.stalled--;
		drain( admission );
	} );
}

/*
================
release

Late matches still own a body after timeout suspends new lookups. Cleanup
keeps finite admission and never delays the foreground caller.
================
*/
export function release( admission: Admission, response: Response | undefined ) {
	if ( !response?.body || admission.cleanups >= MAX_CACHE_OPERATIONS ) return;
	trackCleanup( admission, response.body.cancel() );
}
