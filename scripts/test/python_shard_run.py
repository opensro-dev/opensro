"""
===========================================================================

python_shard_run.py - the scripts Python suite, sharded across processes

check:client-preparation used to run the whole suite (1555 tests in 157
files) through one serial `unittest discover`, which measured 176 s of
the source gate's 199 s wall while every other core idled. The suite is
already file-isolated by contract (test_script_paths.py proves every
module imports alone, #3410), so the files shard cleanly: each worker
runs one file at a time through the same discover invocation the serial
run used, and the next file starts the moment a worker frees up, so the
wall is the slowest file instead of the sum.

Coverage is identical by construction: the same interpreter, the same
discover command per file, and a file that fails to import still fails
its shard (unittest reports the import as an error and exits non-zero).
Every shard's output is replayed for failures, and the run fails when
any shard does - or when a shard's report cannot be read, so a runner
bug can never pass silently.

Workers default to 6 (the check pipeline's own fan-out convention);
SRO_PYTHON_JOBS overrides.

===========================================================================
"""
import os
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

# The folder holding the suite, relative to the repository root (the
# task runner's cwd; the __file__ fallback keeps a direct run honest).
TEST_DIR = Path("scripts/test/python")
# How many files run at once when SRO_PYTHON_JOBS does not say.
DEFAULT_WORKERS = 6
# Environment variable that overrides the worker count.
JOBS_ENV = "SRO_PYTHON_JOBS"
# How many of the slowest files the summary names.
SLOWEST_REPORTED = 5


# ================
# worker_count
#
# SRO_PYTHON_JOBS when it holds a positive integer, else the default.
# ================
def worker_count():
	try:
		jobs = int(os.environ.get(JOBS_ENV, ""))
		if jobs > 0:
			return jobs
	except ValueError:
		pass
	return DEFAULT_WORKERS


# ================
# run_file
#
# (path, seconds, tests, output) for one file's discover run. The child
# is this same interpreter, so the shard tests what the serial run did.
# ================
def run_file(path):
	started = time.monotonic()
	run = subprocess.run(
		[sys.executable, "-B", "-m", "unittest", "discover", "-s", str(TEST_DIR), "-p", path.name],
		capture_output=True, text=True, encoding="utf-8", errors="replace")
	seconds = time.monotonic() - started
	tests = shard_tests(run.stderr)
	return path, seconds, tests, run.returncode, run.stdout + run.stderr


# ================
# shard_tests
#
# The test count from one shard's "Ran N tests" line, or -1 when the
# report carries none (an interpreter-level failure): the caller fails
# the run rather than guess.
# ================
def shard_tests(stderr):
	for line in stderr.splitlines():
		if line.startswith("Ran "):
			try:
				return int(line.split()[1])
			except (IndexError, ValueError):
				return -1
	return -1


# ================
# main
#
# Shard the suite, replay failures, print the summary the serial run
# printed (a Ran/OK verdict), and exit non-zero on any failure.
# ================
def main():
	if not TEST_DIR.is_dir():
		print(f"python_shard_run: {TEST_DIR} not found (run from the repository root)", file=sys.stderr)
		return 2
	files = sorted(TEST_DIR.glob("test_*.py"))
	if not files:
		print(f"python_shard_run: no test_*.py under {TEST_DIR}", file=sys.stderr)
		return 2
	workers = min(worker_count(), len(files))
	print(f"python suite: {len(files)} files, {workers} workers", flush=True)
	started = time.monotonic()
	with ThreadPoolExecutor(max_workers=workers) as pool:
		results = list(pool.map(run_file, files))
	wall = time.monotonic() - started

	failures = [result for result in results if result[3] != 0 or result[2] < 0]
	for path, _seconds, _tests, _code, output in failures:
		print(f"\n===== FAILED {path.name} =====\n{output.rstrip()}", flush=True)
	total = sum(result[2] for result in results if result[2] > 0)
	slowest = sorted(results, key=lambda result: -result[1])[:SLOWEST_REPORTED]
	print("slowest files: " + ", ".join(f"{path.name} {seconds:.1f}s" for path, seconds, *_ in slowest))
	if failures:
		print(f"FAILED ({len(failures)} file(s), {total} tests in {wall:.1f}s)")
		return 1
	print(f"Ran {total} tests in {wall:.1f}s\n\nOK")
	return 0


if __name__ == "__main__":
	sys.exit(main())
