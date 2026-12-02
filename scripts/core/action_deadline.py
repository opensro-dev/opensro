"""
===========================================================================

action_deadline.py - one build action may run for so long, then the build stops

A performance smoke runs every build action under a short deadline
(--action-deadline 5): an action that takes longer is the one to make
faster, and the smoke must say which, not wait for it. When an action
outruns its deadline the build writes what it was doing - the action, its
deadline, how long it ran, and the stack of every thread - to
<variant>/.state/action-deadline/<action>-<time>.txt, prints where, and
exits DEADLINE_STATUS at once (os._exit: nothing of the unfinished action
is committed). The steps committed before it are the checkpoint the next
build resumes from; the unfinished step's leftovers are rolled back then
(variant_steps.StepRunner.begin).

The build's child processes go with it when it runs under a kill-tree
supervisor (the release's process_tree.supervise: a job object on
Windows, a process group on POSIX), which is how smokes and releases run
it.

A cold rehearsal the owner has authorised passes a longer deadline
(--action-deadline 7200) or none: the default is none, so a developer's
build is never stopped.

===========================================================================
"""
from __future__ import annotations

import faulthandler
import os
import sys
import threading
import time
from pathlib import Path

DEADLINE_ENV = "SRO_ACTION_DEADLINE_S"
# timeout(1)'s exit status, as process_tree.DEADLINE_STATUS.
DEADLINE_STATUS = 124
DIAGNOSTICS_FOLDER = "action-deadline"

# The deadline in force (seconds), or None.
_deadline: dict = {"seconds": None}


# ================
# configure
#
# Sets the deadline: the given seconds, else SRO_ACTION_DEADLINE_S, else
# none. Returns it.
# ================
def configure(seconds: float | None = None, environ=os.environ) -> float | None:
	if seconds is None:
		value = environ.get(DEADLINE_ENV, "").strip()
		seconds = float(value) if value else None
	if seconds is not None and seconds <= 0:
		raise ValueError("an action deadline must be positive")
	_deadline["seconds"] = seconds
	return seconds


# ================
# Watch
#
# One action's deadline: started when the action starts, cancelled when it
# ends. expire is the action on expiry (tests replace os._exit).
# ================
class Watch:
	def __init__(self, action: str, state_root: Path, expire=None):
		self.action = action
		self.state_root = Path(state_root)
		self.started = time.monotonic()
		self.expire = expire or (lambda: os._exit(DEADLINE_STATUS))
		self.timer = None
		seconds = _deadline["seconds"]
		if seconds is not None:
			self.timer = threading.Timer(seconds, self.expired)
			self.timer.daemon = True
			self.timer.start()

	def __enter__(self):
		return self

	def __exit__(self, *_):
		if self.timer is not None:
			self.timer.cancel()
		return False

	# ================
	# expired
	#
	# Writes the diagnostics, says where, and stops the build.
	# ================
	def expired(self):
		folder = self.state_root / DIAGNOSTICS_FOLDER
		folder.mkdir(parents=True, exist_ok=True)
		stamp = time.strftime("%Y%m%dT%H%M%S")
		report = folder / f"{self.action}-{stamp}.txt"
		elapsed = time.monotonic() - self.started
		with open(report, "w", encoding="utf-8") as handle:
			handle.write(f"action {self.action}\ndeadline {_deadline['seconds']} s\nran {elapsed:.1f} s\npid {os.getpid()}\n\n")
			handle.flush()
			faulthandler.dump_traceback(file=handle, all_threads=True)
		print(
			f"action {self.action}: past its {_deadline['seconds']} s deadline after {elapsed:.1f} s; "
			f"stopped (diagnostics {report}); the next build resumes from the last committed step",
			file=sys.stderr, flush=True,
		)
		self.expire()
