"""ab_gates.py - run add_gates into a physical folder and under sro_overlay, and compare (scratch roots on H:)."""
import json, os, shutil, subprocess, sys, time
from pathlib import Path
sys.path.insert(0, os.environ["CLAUDE_JOB_DIR"] + "/tmp")
import smoke
GAME = Path("D:/sro-worktrees/sro-build")
SCRATCH = Path("H:/sro-scratch/gates")
NATIVE = Path("H:/SilkroadOnline GlobalOfficial v1.150 (Legend III)/extracted")
VSRO = smoke.ROOT / "vsro/vsro_client"
env = smoke.release_env(GAME)
env["PYTHONPATH"] = str(GAME / "scripts")
shutil.rmtree(SCRATCH, ignore_errors=True)
old_out = SCRATCH / "old" / "extracted"; old_out.mkdir(parents=True)
code = ("import sys; from pathlib import Path; import variant_gates as g;"
	"g.add_gates(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]))")
t = time.perf_counter()
r = subprocess.run([sys.executable, "-c", code, str(VSRO), str(NATIVE), str(old_out)], env=env, cwd=GAME / "scripts", capture_output=True, text=True)
print(f"old: exit {r.returncode} in {time.perf_counter()-t:.2f} s", r.stderr[-400:])
new_root = SCRATCH / "new" / "extracted"; new_root.mkdir(parents=True)
request = {"root": str(new_root), "committed": [], "overlay": str(SCRATCH / "new-overlay"), "isolated": True,
	"paths": [str(GAME / "scripts")], "module": "variant_gates", "function": "add_gates",
	"args": [{"path": str(VSRO)}, {"path": str(NATIVE)}, {"path": str(new_root)}]}
(SCRATCH / "request.json").write_text(json.dumps(request), encoding="utf-8")
t = time.perf_counter()
r = subprocess.run([sys.executable, str(GAME / "tools/sro-build/python/sro_overlay.py"), str(SCRATCH / "request.json"), str(SCRATCH / "reply.json")],
	env=env, cwd=GAME / "scripts", capture_output=True, text=True)
print(f"new: exit {r.returncode} in {time.perf_counter()-t:.2f} s", r.stderr[-400:])
reply = json.loads((SCRATCH / "reply.json").read_text(encoding="utf-8"))
if not reply["ok"]:
	print(reply["error"]); raise SystemExit(1)
old = {p.relative_to(old_out).as_posix(): p.read_bytes() for p in old_out.rglob("*") if p.is_file()}
new = {rel: Path(path).read_bytes() for rel, path in reply["effect"] if path}
print(f"old wrote {len(old)} files, new effect {len(new)} files, {len(reply['reads'])} reads outside the root")
print("identical" if old == new else f"DIFFER: only old {sorted(set(old)-set(new))[:5]} only new {sorted(set(new)-set(old))[:5]} bytes differ {[k for k in old if k in new and old[k]!=new[k]][:5]}")
print("real root still empty:", os.listdir(new_root) == [])
