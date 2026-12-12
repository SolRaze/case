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


def constants(src):
    """Module-level `NAME = <number or arithmetic on earlier names>`; anything else is skipped."""
    env = {}
    for node in ast.parse(src).body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            name = node.targets[0].id
            if not name.isupper():
                continue
            value = node.value
            # a knob, G.get("NAME", default): its default
            if isinstance(value, ast.Call) and isinstance(value.func, ast.Attribute) and value.func.attr == "get" and len(value.args) == 2:
                value = value.args[1]
            try:
                v = eval(compile(ast.Expression(value), "rugged.py", "eval"), {"__builtins__": {}}, dict(env))
            except Exception:
                continue
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                env[name] = v
    return env


def main():
    cad = next((p / "cad" / "parts" for p in ROOT.parents if (p / "cad" / "parts" / "rugged.py").exists()), None)
    if cad is None:
        if OUT.exists():
            return
        sys.exit("rugged.py: no cad/parts/rugged.py beside the repo and no web/rugged.json")
    out = constants((cad / "rugged.py").read_text())
    extra = cad / "rugged" / "rugged.json"
    if extra.exists():
        out.update(json.loads(extra.read_text()))
    OUT.write_text(json.dumps(out, indent=1) + "\n")


if __name__ == "__main__":
    main()
