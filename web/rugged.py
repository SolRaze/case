"""The rugged case's numbers, as the web view's rugged builder reads them: web/rugged.json.

The cad project's parts/rugged.py is the source: its plain numeric constants, then
parts/rugged/rugged.json over them once that exists, so the web view and the
printed part stay one set of numbers. The cad project is found as a `cad` folder
beside any parent of this repo.

Run from the repo root: python web/rugged.py (npm runs it before dev and build).
"""

import ast
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "web" / "rugged.json"


# what web/src/rugged.ts and rugged.worker.ts read; a key missing here stops the run and leaves rugged.json as it was
NEED = {
    None: "CLEAR WALL BUMPER RIB_PITCH TONGUE_H FLOOR LAYER LINE MIN_WALL BUMPER_SPAN BUMPER_CHAMFER RIB RIB_W TONGUE LID_CLEAR",
    "seal": "depth width gasket_clear gasket_squeeze gasket_sag",
    "hinge": "base_bore lid_bore knuckle_r gap axial_gap knuckle_len stop_t stop_h",
    "latch": "width knuckle_r bore drop keeper keeper_root keeper_z plate gap hook tip tip_ramp lip lip_out boss axial_gap over_center preload_peak",
    "vent": "disc disc_clear hole recess",
    "lock": "hole ring fin",
    "insert": "wall floor clear pocket grip",
}


def constants(src):
    """Module-level `NAME = <number or arithmetic on earlier names>`, a knob `G.get("NAME", default)` read as its default.
    An `if` on those names is followed the way its test falls; anything that does not evaluate is skipped."""
    env = {}

    def value(node):
        return eval(compile(ast.Expression(node), "rugged.py", "eval"), {"__builtins__": {}}, dict(env))

    def walk(body):
        for node in body:
            try:
                if isinstance(node, ast.If):
                    walk(node.body if value(node.test) else node.orelse)
                elif isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name) and node.targets[0].id.isupper():
                    v = node.value
                    if isinstance(v, ast.Call) and isinstance(v.func, ast.Attribute) and v.func.attr == "get":
                        v = v.args[1] if len(v.args) == 2 else None
                    env[node.targets[0].id] = value(v) if v else None
            except Exception:
                continue

    walk(ast.parse(src).body)
    return {k: v for k, v in env.items() if isinstance(v, (int, float)) and not isinstance(v, bool)}


def missing(out):
    """Every NEED key that is not a number in `out`."""
    return [f"{group or 'rugged.py'} {key}" for group, keys in NEED.items() for key in keys.split()
            if not isinstance((out if group is None else out.get(group, {})).get(key), (int, float))]


def main():
    draw = next((p / "draw" / "parts" for p in ROOT.parents if (p / "draw" / "parts" / "rugged.py").exists()), None)
    if draw is None:
        if OUT.exists():
            return
        sys.exit("rugged.py: no draw/parts/rugged.py beside the repo and no web/rugged.json")
    out = constants((draw / "rugged.py").read_text())
    extra = draw / "rugged" / "rugged.json"
    if extra.exists():
        out.update(json.loads(extra.read_text()))
    if lost := missing(out):
        sys.exit("rugged.py: no number in draw for " + ", ".join(lost))
    OUT.write_text(json.dumps(out, indent=1) + "\n")


if __name__ == "__main__":
    main()
