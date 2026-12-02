"""
===========================================================================

build_progress.py - named, timed spans and a heartbeat for the asset build

The one owner of build progress lines (#4337, blind spots B3/B4). r204l's
variant build went silent for minutes at a time: later_world_import ran its
navmesh, availability and table passes in quiet loops, and about 4.5 minutes
ran outside any step timer, so nobody could say what the time was spent on.

Every second of a build should sit inside a named span that prints when it
starts and how long it took, and a long span should say it is still alive.
This module holds three things:

- Phases: a clock over consecutive named phases inside one piece of work.
  enter() closes the previous phase with its time and opens the next; done()
  closes the last. Callers mark phase boundaries without re-indenting code.
- the current position (step and phase), the one state the heartbeat reads;
- Heartbeat: a daemon thread that prints the current position and its
  elapsed time every HEARTBEAT_SECONDS while a build runs, and says so when
  the build sits between steps.

Lines are flushed as they are printed, so a caller that pipes the build
never sees them late.

===========================================================================
"""

import os
import threading
import time

# The longest silence a running build may keep: a span that outlives this
# prints a heartbeat line (owner 2026-11-25: every running step shows its
# phase and elapsed time at least every 30 s).
HEARTBEAT_SECONDS = 30.0

_lock = threading.Lock()
_position = {"step": None, "stepStarted": 0.0, "phase": None, "phaseStarted": 0.0, "after": None}


def _say(line: str) -> None:
	print(line, flush=True)


# ================
# begin_step / end_step
#
# The variant runner's step boundaries. Between end_step and the next
# begin_step the build is "between steps", and the heartbeat says after
# which one, so untimed work between steps is named too.
# ================
def begin_step(name: str) -> None:
	with _lock:
		_position.update(step=name, stepStarted=time.perf_counter(), phase=None, phaseStarted=0.0)


def end_step() -> None:
	with _lock:
		_position.update(after=_position["step"], step=None, phase=None, phaseStarted=0.0)


def _set_phase(name: str | None) -> None:
	with _lock:
		_position.update(phase=name, phaseStarted=time.perf_counter() if name else 0.0)


# ================
# position_line
#
# The build's current position as one line: the step and phase with their
# elapsed times, or the step it is waiting after.
# ================
def position_line(now: float | None = None) -> str:
	now = time.perf_counter() if now is None else now
	with _lock:
		step, phase, after = _position["step"], _position["phase"], _position["after"]
		step_elapsed = now - _position["stepStarted"]
		phase_elapsed = now - _position["phaseStarted"]
	if step is None:
		return f"build: between steps (after {after or 'start'})"
	line = f"step {step}: running {step_elapsed:.0f} s"
	if phase:
		line += f", phase {phase} {phase_elapsed:.0f} s"
	return line


class Phases:
	"""Consecutive named phases of one piece of work, each timed."""

	def __init__(self, label: str):
		self.label = label
		self.name: str | None = None
		self.started = 0.0

	# ================
	# enter
	#
	# Closes the open phase with its time and opens name.
	# ================
	def enter(self, name: str) -> None:
		self._close()
		self.name, self.started = name, time.perf_counter()
		_set_phase(f"{self.label}/{name}")
		_say(f"{self.label}: {name} ...")

	# ================
	# done
	#
	# Closes the open phase; the work is over.
	# ================
	def done(self) -> None:
		self._close()
		_set_phase(None)

	def _close(self) -> None:
		if self.name is not None:
			_say(f"{self.label}: {self.name} done in {time.perf_counter() - self.started:.1f} s")
			self.name = None


#============================================================================
# The phase tally: where a build's seconds, files and bytes went
#============================================================================

# Owner 2026-11-29: variant-root's cost is measured per phase, never
# estimated from saved operations. Each measured span adds its wall
# time, file count and bytes read and written under its nested name
# ("effect/hash"), once to the running step's tally and once to the
# build's. A parent's time includes its children's.
_tally_stack: list[str] = []
_step_tally: dict[str, list] = {}
_build_tally: dict[str, list] = {}


# ================
# measure
#
# One measured span: `with measure("hash", read=size):`, or set files,
# read and written on the span before it closes. Spans nest by name.
# Main thread only; a pool's work is added once, by its caller.
# ================
class measure:
	def __init__(self, name: str, files: int = 0, read: int = 0, written: int = 0):
		self.name, self.files, self.read, self.written = name, files, read, written
		self.path = name
		self.started = 0.0

	def __enter__(self) -> "measure":
		self.path = "/".join(_tally_stack + [self.name])
		_tally_stack.append(self.name)
		self.started = time.perf_counter()
		return self

	def __exit__(self, *_) -> None:
		_tally_stack.pop()
		add(self.path, time.perf_counter() - self.started, self.files, self.read, self.written)


# ================
# add
#
# One span's totals under its full name.
# ================
def add(path: str, seconds: float, files: int = 0, read: int = 0, written: int = 0) -> None:
	for tally in (_step_tally, _build_tally):
		row = tally.setdefault(path, [0, 0.0, 0, 0, 0])
		row[0] += 1
		row[1] += seconds
		row[2] += files
		row[3] += read
		row[4] += written


# ================
# take_step_tally / build_tally / reset_tally
# ================
def take_step_tally() -> dict[str, list]:
	taken = dict(_step_tally)
	_step_tally.clear()
	return taken


def build_tally() -> dict[str, list]:
	return dict(_build_tally)


def reset_tally() -> None:
	_step_tally.clear()
	_build_tally.clear()
	_tally_stack.clear()


# ================
# tally_lines
#
# A tally as lines, one a phase in name order (children under their
# parent): spans, seconds, files, MiB read and written.
# ================
def tally_lines(label: str, tally: dict[str, list]) -> list[str]:
	lines = []
	for path in sorted(tally):
		spans, seconds, files, read, written = tally[path]
		depth = path.count("/")
		line = f"{label}: {'  ' * depth}{path.rsplit('/', 1)[-1]} {seconds:.2f} s"
		if spans > 1:
			line += f" x{spans}"
		if files:
			line += f", {files} files"
		if read:
			line += f", read {read / 2**20:.1f} MiB"
		if written:
			line += f", wrote {written / 2**20:.1f} MiB"
		lines.append(line)
	return lines


class Heartbeat:
	"""Prints position_line every interval until stopped."""

	def __init__(self, interval: float = HEARTBEAT_SECONDS, say=_say):
		self.interval = interval
		self.say = say
		self._stop = threading.Event()
		self._thread: threading.Thread | None = None

	def start(self) -> "Heartbeat":
		self._thread = threading.Thread(target=self._run, name="build-heartbeat", daemon=True)
		self._thread.start()
		return self

	def stop(self) -> None:
		self._stop.set()
		if self._thread is not None:
			self._thread.join()

	def _run(self) -> None:
		while not self._stop.wait(self.interval):
			self.say(position_line())

	def __enter__(self):
		return self.start()

	def __exit__(self, *_):
		self.stop()


#============================================================================
# The action budget: no action may run longer than its seconds
#============================================================================

# Owner 2026-11-29: each build action (the start-up keying, each step,
# the finish) gets a hard budget; one that overruns is stopped, named,
# and the build goes no further. A budget is a requirement, not a hint:
# a smoke never raises it to get past a slow part.
BUDGET_GRACE = 2.0
BUDGET_EXIT = 124


# ================
# Budget
#
# arm(label) starts an action's clock, disarm() stops it. At expiry the
# watchdog prints the action, the phase still open (the measure stack)
# and the action's closed spans so far, then interrupts the main thread
# (KeyboardInterrupt, so the running step's transaction is discarded);
# a main thread stuck in one long call is ended BUDGET_GRACE later with
# exit BUDGET_EXIT, and the next build's verify takes the step back.
# seconds None never fires.
# ================
class Budget:
	def __init__(self, seconds: float | None):
		self.seconds = seconds
		self.label = ""
		self.started = 0.0
		self.expired = False
		self._armed = threading.Event()
		self._lock = threading.Lock()
		self._generation = 0
		if seconds is not None:
			threading.Thread(target=self._watch, name="build-budget", daemon=True).start()

	def arm(self, label: str) -> None:
		with self._lock:
			self.label, self.started = label, time.perf_counter()
			self._generation += 1
		self._armed.set()

	def disarm(self) -> None:
		with self._lock:
			self._generation += 1
		self._armed.clear()

	def _watch(self) -> None:
		import _thread
		while True:
			self._armed.wait()
			with self._lock:
				generation, started, label = self._generation, self.started, self.label
			while self._armed.is_set() and generation == self._generation:
				if time.perf_counter() - started >= self.seconds:
					self._expire(label, started)
					_thread.interrupt_main()
					time.sleep(BUDGET_GRACE)
					if generation == self._generation:
						_say(f"budget: {label} did not stop within {BUDGET_GRACE:.0f} s of its interrupt; exiting")
						os._exit(BUDGET_EXIT)
					break
				time.sleep(0.05)

	def _expire(self, label: str, started: float) -> None:
		self.expired = True
		phase = "/".join(_tally_stack) or "(no measured phase)"
		_say(f"budget: {label} passed {self.seconds:.1f} s after {time.perf_counter() - started:.1f} s, in {phase}")
		for line in tally_lines(f"budget: {label}", dict(_step_tally)):
			_say(line)
