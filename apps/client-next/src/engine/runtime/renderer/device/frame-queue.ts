/*
===========================================================================

frame-queue.ts - how many submitted frames may wait for the GPU

The browser keeps accepting frames after the GPU has fallen behind: Chrome
on an Apple M3 held six or seven (2026-12-27) before it withheld an
animation frame. Each one waiting adds a GPU frame between an input and the
picture that answers it, and past the few that cover an uneven CPU frame
they add little frame rate. This owner counts the frames a device has been
given and not finished, and the frame loop (runtime-frame.ts) leaves a
display refresh undrawn while the count stands at the limit and the oldest
of them is late. It runs only with the Experimental "Lower input delay" row
on (device.ts); off, no frame is counted or held.

A GPU that reports nothing for GPU_SILENT_MS is not waited for: a held
picture with no device loss never came back. Frames then go out as with the
row off, uncounted, until a counted one is reported finished.

One queue belongs to one device generation. A lost device's frames are
never waited for: its replacement starts with a queue of its own.

===========================================================================
*/

// Under a synthetic 9 ms GPU load with uneven CPU frames (Chrome, Apple M3),
// two cost about a quarter of the frame rate and three about 5%.
export const MAX_QUEUED_FRAMES = 3;

// A frame is counted until the browser reports it finished, which took up to
// 16 ms with a nearly idle GPU. Three frames younger than this are a fast display's,
// not a backlog: holding them cost an uncapped loop 40% of its frame rate.
export const BACKLOG_AGE_MS = 20;

// Past this the oldest frame is not late but unanswered. An inference: three
// queued frames of a GPU drawing two a second stay under it, and Windows
// resets a GPU that hangs for two seconds.
export const GPU_SILENT_MS = 2000;

/*
================
createFrameQueue

Firefox is never held back. Its releases to date notice finished GPU work
only on the next submit or a 100 ms timer (Bugzilla 1870699), so a loop that
stopped submitting would wait on that timer.
================
*/
export function createFrameQueue( browser: Pick<Navigator, "userAgent"> = navigator ) {
	const reportsLate = /\bFirefox\//.test( browser.userAgent );
	// When each unfinished frame was submitted, oldest first: a queue finishes in order.
	const waiting: number[] = [];

	/*
	================
	finished

	A loss settles the wait like a completion: neither may hold a place.
	================
	*/
	function finished() {
		waiting.shift();
	}

	/*
	================
	oldestAgeMs
	================
	*/
	function oldestAgeMs(): number {
		return waiting.length ? performance.now() - waiting[0]! : 0;
	}

	return {
		/*
		================
		submitted

		One frame handed to the GPU; done asks for the promise that settles
		when the GPU is through it. A silent GPU is not asked again.
		================
		*/
		submitted( done: () => Promise<unknown> ) {
			if ( oldestAgeMs() >= GPU_SILENT_MS ) return;
			waiting.push( performance.now() );
			void done().then( finished, finished );
		},
		/*
		================
		full
		================
		*/
		full(): boolean {
			if ( reportsLate || waiting.length < MAX_QUEUED_FRAMES ) return false;
			const ageMs = oldestAgeMs();
			return ageMs >= BACKLOG_AGE_MS && ageMs < GPU_SILENT_MS;
		}
	};
}
