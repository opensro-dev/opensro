/*
===========================================================================

runtime-lifetime.ts - the runtime's owners in creation order, and their end

Every owner the runtime creates is registered here as it is made, and
disposed newest first when the runtime ends, with the animation frame the
next frame waits on cancelled before any of them. A startup that throws
disposes what it had made. Each failure is collected and thrown together,
so one owner that fails to dispose never keeps the rest alive.

===========================================================================
*/

/*
================
createLifetime

Every owner the runtime created, disposed in reverse order, and the
pending animation frame.
================
*/
export function createLifetime() {
	type Cleanup = { dispose(): void; previous: Cleanup | null; };
	let cleanups: Cleanup | null = null, disposed = false, raf = 0;

	/*
	================
	dispose

	Disposes every owner, newest first; every failure is collected and
	thrown together once all have run.
	================
	*/
	function dispose(): void {
		if ( disposed ) return;
		disposed = true;
		const errors: unknown[] = [];
		try {
			cancelAnimationFrame( raf );
		} catch ( error ) {
			errors.push( error );
		}
		for ( let cleanup = cleanups; cleanup; cleanup = cleanups ) {
			cleanups = cleanup.previous;
			try {
				cleanup.dispose();
			} catch ( error ) {
				errors.push( error );
			}
		}
		if ( errors.length ) throw new AggregateError( errors, "Runtime cleanup failed" );
	}

	return {
		/*
		================
		own

		An owner the runtime disposes with itself.
		================
		*/
		own<T extends { dispose(): void; }>( owner: T ): T {
			cleanups = { dispose: () => owner.dispose(), previous: cleanups };
			return owner;
		},
		dispose,
		disposed: () => disposed,
		/*
		================
		frameRequested

		The animation frame the next frame waits on.
		================
		*/
		frameRequested( id: number ) {
			raf = id;
		},
		pendingFrame: () => raf
	};
}

export type Lifetime = ReturnType<typeof createLifetime>;

/*
================
disposeAfterFailure

A startup that threw disposes what it had created; a cleanup that fails
too is thrown with the startup's error.
================
*/
export function disposeAfterFailure( lifetime: Lifetime, error: unknown ) {
	try {
		lifetime.dispose();
	} catch ( cleanupError ) {
		throw new AggregateError( [ error, cleanupError ], "Runtime startup and cleanup failed" );
	}
}
