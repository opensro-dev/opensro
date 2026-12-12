/*
===========================================================================

frame-probe.mjs - the frame probe a benchmark installs in the page

instrument is a page start-up hook (page.addInitScript): it installs the
frame probe the runtime reads (src/engine/runtime/frame-probes.ts), which
records each frame's main-thread and world time, its counters, the local
mover's movement samples and, while a window is measured, its intervals
and long-frame incidents. The function is serialized into the page, so it
holds every constant and helper it uses; nothing outside its body exists
there. gpu-counters.mjs adds the WebGPU command counts as a second hook.

===========================================================================
*/

/*
================
instrument

The frame probe (frame and world time per frame) on target. With spans,
the probe also times the runtime's own stage marks (as "@stage" ms since
the previous mark of the same owner) and detail spans (as "stage" ms and
"stage n" spans per frame): where a frame goes, without a profiler's
overhead.
================
*/
export function instrument( { spans, deep = false, target = globalThis } ) {
	// Serialized into the page: its constants live here, at the top.
	// A callback or interval past LONG_FRAME_MS is a long-frame incident; a
	// window keeps the first MAX_LONG_FRAMES of them.
	const LONG_FRAME_MS = 50, MAX_LONG_FRAMES = 32;
	// The opening span (ms) whose maxima survive the frame tail's rollover.
	const OPENING_WINDOW_MS = 10000;
	// Retained movement samples and frame rows: past the cap, the oldest
	// trim are dropped.
	const MOVEMENT_CAP = 4096, MOVEMENT_TRIM = 1024;
	const ROW_CAP = 16384, ROW_TRIM = 4096;

	let frameStart = 0, worldStart = 0, worldEnd = 0, frameMark = 0, renderMark = 0, characterMark = 0;
	let batch = 0, hud = 0;
	let measuring = null, intervalMs, displayed, frameId;
	const tally = {}, opened = {};
	target.__benchRows = [];
	target.__benchMovement = [];
	target.__benchInputs = [];
	target.__benchTally = tally;
	target.__benchLongFrames = { callbacks: 0, intervals: 0, frames: [] };

	/*
	================
	now
	================
	*/
	function now() {
		return target.performance.now();
	}

	/*
	================
	add
	================
	*/
	function add( key, value ) {
		tally[key] = (tally[key] ?? 0) + value;
	}

	/*
	================
	pushCapped

	item onto list; past cap, the oldest trim entries go.
	================
	*/
	function pushCapped( list, item, cap, trim ) {
		list.push( item );
		if ( list.length > cap ) list.splice( 0, trim );
	}

	/*
	================
	movement

	A movement sample with the local mover's path, body and mount.
	================
	*/
	function movement( sample ) {
		displayed = sample;
		const root = target.__benchRuntime, game = root?.gameplay();
		sample.path = game?.movementPath;
		const actor = root?.characterActors().find( row => row.gid === game?.localGid );
		if ( actor ) sample.body = { pose: { ...actor.pose }, clip: actor.clip, mountedOn: actor.mountedOn };
		const mount = actor?.mountedOn ? root.characterActors().find( row => row.gid === actor.mountedOn ) : undefined;
		if ( mount ) sample.mount = { pose: { ...mount.pose }, gid: mount.gid, height: mount.height };
		pushCapped( target.__benchMovement, sample, MOVEMENT_CAP, MOVEMENT_TRIM );
	}

	/*
	================
	detailEnd

	Closes stage's detail span: its ms and one more span this frame.
	================
	*/
	function detailEnd( stage ) {
		if ( !spans || opened[stage] === undefined ) return;
		add( stage, now() - opened[stage] );
		add( stage + " n", 1 );
		opened[stage] = undefined;
	}

	/*
	================
	recordInterval

	The interval since the measured window's previous frame.
	================
	*/
	function recordInterval() {
		if ( target.__benchLastFrame !== undefined ) {
			intervalMs = frameStart - target.__benchLastFrame;
			target.__benchIntervals.push( intervalMs );
		}
		target.__benchLastFrame = frameStart;
	}

	/*
	================
	begin

	A frame starts: its clock, its interval while measured, and zeroed
	counters.
	================
	*/
	function begin( id ) {
		frameId = id;
		displayed = undefined;
		frameStart = frameMark = now();
		measuring = target.__benchLoop === true ? target.__benchLongFrames : null;
		intervalMs = undefined;
		if ( measuring ) recordInterval();
		worldStart = worldEnd = 0;
		for ( const key in tally ) tally[key] = 0;
	}

	/*
	================
	openingOf

	The window's opening evidence, made at its first measured frame.
	================
	*/
	function openingOf( evidence ) {
		evidence.opening ??= {
			startAtMs: frameStart,
			endAtMs: frameStart,
			windowMs: OPENING_WINDOW_MS,
			frames: 0,
			maxCpuMs: 0,
			maxElapsedMs: 0,
			maxIntervalMs: 0,
			maxPoseCreated: 0,
			maxCpuAtMs: frameStart,
			maxPoseAtMs: frameStart
		};
		return evidence.opening;
	}

	/*
	================
	noteOpening

	The incident threshold alone cannot prove a sub-25 ms first turn: keep
	constant-space opening maxima even after the frame tail rolls.
	================
	*/
	function noteOpening( opening, frame ) {
		if ( frameStart - opening.startAtMs >= OPENING_WINDOW_MS ) return;
		opening.frames++;
		opening.endAtMs = frame.endedAtMs;
		if ( frame.cpuMs > opening.maxCpuMs ) {
			opening.maxCpuMs = frame.cpuMs;
			opening.maxCpuAtMs = frameStart;
		}
		const created = frame.counts["pose-created"] ?? 0;
		if ( created > opening.maxPoseCreated ) {
			opening.maxPoseCreated = created;
			opening.maxPoseAtMs = frameStart;
		}
		opening.maxElapsedMs = Math.max( opening.maxElapsedMs, frame.elapsedMs );
		opening.maxIntervalMs = Math.max( opening.maxIntervalMs, intervalMs ?? 0 );
	}

	/*
	================
	noteLongFrame

	A long callback or interval counts, and the first MAX_LONG_FRAMES keep
	their evidence even when the ordinary frame tail rolls over. CPU work
	and displayed interval differ when scheduling or readback stalls.
	================
	*/
	function noteLongFrame( evidence, frame ) {
		const slowCallback = frame.cpuMs > LONG_FRAME_MS, slowInterval = intervalMs > LONG_FRAME_MS;
		if ( slowCallback ) evidence.callbacks++;
		if ( slowInterval ) evidence.intervals++;
		if ( !(slowCallback || slowInterval) || evidence.frames.length >= MAX_LONG_FRAMES ) return;
		evidence.frames.push( {
			atMs: frameStart,
			endedAtMs: frame.endedAtMs,
			elapsedMs: frame.elapsedMs,
			intervalMs,
			cpuMs: frame.cpuMs,
			worldMs: worldEnd - worldStart,
			revision: displayed?.revision,
			workerAtMs: displayed?.workerAtMs,
			workerDebtMs: displayed?.workerDebtMs,
			counts: frame.counts
		} );
	}

	/*
	================
	end

	A frame ends: its row, and while a window is measured its opening and
	long-frame evidence.
	================
	*/
	function end() {
		const endedAtMs = now(), elapsedMs = endedAtMs - frameStart, counts = { ...tally };
		if ( displayed ) displayed.presentedAtMs = endedAtMs;
		pushCapped(
			target.__benchRows,
			[ elapsedMs, worldEnd - worldStart, counts, frameStart, frameId ],
			ROW_CAP,
			ROW_TRIM
		);
		if ( !measuring || target.__benchLoop !== true || measuring !== target.__benchLongFrames ) return;
		const frame = { endedAtMs, elapsedMs, cpuMs: counts["cpu-ms"] ?? elapsedMs, counts };
		noteOpening( openingOf( measuring ), frame );
		noteLongFrame( measuring, frame );
	}

	/*
	================
	stageMark

	The ms since the owner's previous mark, as "@stage"; returns the mark.
	================
	*/
	function stageMark( stage, since ) {
		const at = now();
		if ( spans ) add( "@" + stage, at - since );
		return at;
	}

	target.__worldProbeFrameProfiler = {
		movement,
		// Nested marks are opt-in. The per-group clock reads themselves
		// cost time, so ordinary span and presentation runs never take them.
		batchMark: deep ?
			stage => {
				batch = stage ? stageMark( stage, batch ) : now();
			} :
			undefined,
		uiChanges: deep ?
			( dirty, last, next ) => {
				if ( !last ) return;
				const start = now();
				if ( dirty ) add( "dirty-flag", 1 );
				for (
					const field of [ "entities", "session", "gameplay", "hoveredEntity", "dropNamesHeld", "blindHeld" ]
				) {
					if ( last[field] !== next[field] ) add( "dirty-" + field, 1 );
				}
				const a = last.gameplay, b = next.gameplay;
				if ( a && b && a !== b ) {
					for ( const k of Object.keys( b ) ) if ( b[k] !== a[k] ) add( "game-" + k, 1 );
					for ( const k of Object.keys( a ) ) if ( !(k in b) ) add( "game-" + k, 1 );
				}
				if ( last.entities !== next.entities ) {
					const old = last.entities, rows = next.entities;
					if ( rows.length !== old.length ) add( "rows-size", 1 );
					for ( let i = 0; i < rows.length; i++ ) {
						const row = rows[i], prev = old[i];
						if ( prev === row ) continue;
						if ( prev?.gid !== row.gid ) {
							add( "rows-insert", 1 );
							continue;
						}
						for ( const k of Object.keys( row ) ) if ( prev[k] !== row[k] ) add( "rows-" + k, 1 );
						for ( const k of Object.keys( prev ) ) if ( !(k in row) ) add( "rows-" + k, 1 );
					}
				}
				hud += now() - start;
			} :
			undefined,
		uiMark: deep ?
			stage => {
				hud = stage ? stageMark( stage, hud ) : now();
				if ( stage === "hud-motion" ) add( "hud-motion n", 1 );
			} :
			spans ?
			stage => {
				if ( stage === "hud-motion" ) add( "hud-motion n", 1 );
			} :
			undefined,
		detailBegin( stage ) {
			if ( spans ) opened[stage] = now();
		},
		detailEnd,
		renderBegin() {
			renderMark = now();
		},
		renderMark( stage ) {
			if ( spans ) renderMark = stageMark( stage, renderMark );
		},
		characterBegin() {
			characterMark = now();
		},
		characterMark( stage ) {
			if ( spans ) characterMark = stageMark( stage, characterMark );
		},
		characterCount( name, value = 1 ) {
			add( name, value );
		},
		// The batch census; gpu-counters.mjs installs it with the counters.
		characterBatch: undefined,
		sampleDetails: () => spans,
		worldBegin() {
			worldStart = now();
		},
		worldMark() {
			worldEnd = now();
		},
		worldCount( name, value ) {
			add( name, value );
		},
		begin,
		mark( stage ) {
			if ( spans ) frameMark = stageMark( stage, frameMark );
		},
		end
	};
}
