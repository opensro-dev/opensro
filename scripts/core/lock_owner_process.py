# ===========================================================================
# lock_owner_process.py - whether the process a lock record names still runs
#
# The Python half of lockOwnerProcess.mjs, which tells why a live process id
# alone does not prove a live owner. Both must decide alike: Node and Python
# builds wait on the same records.
# ===========================================================================

from __future__ import annotations

import os
import sys

# An owner this quiet is asked for its start time, and how far the system's
# start time and the record's clock may differ.
QUIET_HEARTBEAT_MS = 60000
START_TIME_SLACK_MS = 2000


# ================
# owner_process_gone
#
# Whether the process that wrote this record has ended, even when another one
# runs under its id now. recorded_ms is when the record was written, and
# heartbeat_age_ms how long ago its owner last touched it.
# ================
def owner_process_gone(pid: int, recorded_ms: int, heartbeat_age_ms: int) -> bool:
	if pid <= 0:
		return False
	if not process_alive(pid):
		return True
	if heartbeat_age_ms < QUIET_HEARTBEAT_MS or recorded_ms <= 0:
		return False
	started_ms = process_started_ms(pid)
	return started_ms is not None and started_ms > recorded_ms + START_TIME_SLACK_MS


# ================
# process_alive
# ================
def process_alive(pid: int) -> bool:
	if sys.platform == "win32":
		return windows_process_alive(pid)
	try:
		os.kill(pid, 0)
		return True
	except PermissionError:
		return True
	except OSError:
		return False


# ================
# windows_process_alive
# ================
def windows_process_alive(pid: int) -> bool:
	# os.kill(pid, 0) is NOT a liveness probe on Windows: any signal other than
	# CTRL_C_EVENT/CTRL_BREAK_EVENT goes through TerminateProcess, so probing a
	# live lock holder would kill it (with exit code 0, no less). Query instead.
	import ctypes

	PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
	ERROR_ACCESS_DENIED = 5
	STILL_ACTIVE = 259

	kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
	handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
	if not handle:
		# Access denied means the pid exists but belongs to another user.
		return ctypes.get_last_error() == ERROR_ACCESS_DENIED
	try:
		exit_code = ctypes.c_ulong()
		if not kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code)):
			return True
		return exit_code.value == STILL_ACTIVE
	finally:
		kernel32.CloseHandle(handle)


# ================
# process_started_ms
#
# When the process started, in Unix milliseconds, or None when the system does
# not say. Only Windows is asked: it reuses a process id within minutes.
# ================
def process_started_ms(pid: int) -> int | None:
	if sys.platform != "win32":
		return None
	import ctypes
	from ctypes import wintypes

	PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
	# FILETIME counts 100 ns ticks from 1601; Unix time starts this much later.
	TICKS_PER_MS = 10000
	UNIX_EPOCH_MS = 11644473600000

	kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
	kernel32.OpenProcess.restype = wintypes.HANDLE
	handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
	if not handle:
		return None
	try:
		created, *others = [wintypes.FILETIME() for _ in range(4)]
		times = [ctypes.byref(value) for value in (created, *others)]
		if not kernel32.GetProcessTimes(wintypes.HANDLE(handle), *times):
			return None
		return ((created.dwHighDateTime << 32) + created.dwLowDateTime) // TICKS_PER_MS - UNIX_EPOCH_MS
	finally:
		kernel32.CloseHandle(wintypes.HANDLE(handle))
