#!/usr/bin/env python3
"""Lay a model json over the vector paths of its source drawing and print, per
feature, how far the rebuilt feature sits from the nearest drawn line, in mm.

Each feature is rebuilt from the json alone (outline, circles, slots, ordinate
points), placed in one view of the sheet and sampled every 0.1 mm. A sample's
deviation is its distance to the closest drawn segment within 1.5 mm; the table
gives the worst and the mean per feature, and where the worst sample sits.
Overall sizes are read off the drawn lines under the rebuilt outline and set
against the sheet's general tolerance, or shown as a plain difference when the
sheet's tolerance field is empty.

A view is the sheet's drawing form frame plus a plane: an origin in form points
and the form step for 1 mm along each plane axis. A main view's origin is its own
drawn extent: the outline edge for a plan view, the front face for a side or
bottom view. A detail view's origin is set on one feature drawn in it, named in
VIEWS; that feature's position there is not a check, its shape is. Builders exist
for se-3.json-shaped phone files and the AirTag.

Usage: python tools/overlay.py <model.json> [--limit mm] [--shift feature dx dy] [--svg dir [--png]]
    --limit  worst deviation a feature may have, used when the sheet gives no
             general tolerance (default 0.1)
    --shift  move one feature by dx dy mm in its view's plane before measuring
    --svg    write one picture per view into dir, drawn lines grey and the json red;
             --png renders them with pymupdf
Exit 1 when any feature is over the limit.
"""

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))
import pdf_geometry as geom  # noqa: E402
from body_check import flatten  # noqa: E402
from phone import plan_outline, spline  # noqa: E402

STEP = 0.1      # mm between samples
WINDOW = 1.5    # mm round a feature in which drawn segments count


def iphone_views(s, top, front, back, bottom, left, right, details):
    """Third-angle iPhone sheet drawn on its side: form x runs down the product,
    form y across it. Planes: front (x, y), back (x_back, y), bottom (x, z),
    left and right side (z, y); y and z are negative into the product. details maps
    a plane to the sheet's enlarged view of it: (label, scale, origin)."""
    down, across = (-s, 0.0), (0.0, s)
    out = {"front": ((top, front), across, down, "front view"),
           "back": ((top, back), across, down, "back view"),
           "bottom": ((bottom, front), across, (-s, 0.0), "bottom view"),
           "left": ((top, left), (0.0, s), down, "left side"),
           "right": ((top, right), (0.0, -s), down, "right side")}
    for plane, (label, k, o) in details.items():
        out[plane + " detail"] = (o, (0.0, k), (-k, 0.0), label)
    return out


# detail origins set on: X detail A the front sensor keepout centre, E the camera
# island centre, G the lightning opening centre; 6 detail J the receiver slot centre,
# A the rear camera centre, B the lightning opening centre
VIEWS = {
    "pdf/iphone-x.pdf": iphone_views(0.648474, 168.39, 158.54, 344.232, 316.9, 58.56, 280.0, {
        "front": ("detail A", 1.29695, (102.374, 59.706)),
        "back": ("detail E", 1.29695, (160.02, 474.514)),
        "bottom": ("detail G", 1.29695, (300.40, 255.87))}),
    "pdf/iphone-6.pdf": iphone_views(0.65537, 165.26, 150.77, 368.57, 307.33, 52.39, 277.03, {
        "front": ("detail J", 1.31074, (97.755, 43.93)),
        "back": ("detail A", 1.31074, (34.162, 261.729)),
        "bottom": ("detail B", 1.31074, (305.03, 261.27))}),
    # upright form, y up. detail A plane (x from the dome edge, z); side (x from the
    # left edge, z); bottom and keepout views (x, y) about the outer circle's centre
    "pdf/airtag.pdf": {"detail A": ((359.56, 157.175), (7.0362, 0.0), (0.0, 7.0362), "detail A"),
                       "side": ((55.70, 91.61), (4.396, 0.0), (0.0, 4.396), "side view"),
                       "bottom": ((606.93, 372.855), (4.396, 0.0), (0.0, 4.396), "bottom view"),
                       "keepout": ((125.755, 241.605), (4.396, 0.0), (0.0, 4.396), "top view")},
}


# ---- primitives, as point lists in a view's plane (mm)

def line(a, b):
    n = max(2, int(math.dist(a, b) / STEP) + 1)
    return [(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) for t in np.linspace(0, 1, n)]


def path(pts, closed=False):
    pts = list(pts) + ([pts[0]] if closed else [])
    return [p for a, b in zip(pts, pts[1:]) for p in line(a, b)[:-1]] + [pts[-1]]


def circle(c, d):
    n = max(12, int(math.pi * d / STEP))
    return [(c[0] + d / 2 * math.cos(t), c[1] + d / 2 * math.sin(t)) for t in np.linspace(0, 2 * math.pi, n, endpoint=False)]


def obround(c, length, d, vertical=False):
    """Stadium: overall length along its axis, end diameter d."""
    h, r = length / 2 - d / 2, d / 2
    arc = lambda cx, a0: [(cx + r * math.cos(a), r * math.sin(a))
                          for a in np.linspace(a0, a0 + math.pi, max(8, int(math.pi * r / STEP)))]
    pts = path(arc(h, -math.pi / 2) + arc(-h, math.pi / 2), closed=True)
    return [(c[0] + y, c[1] + x) if vertical else (c[0] + x, c[1] + y) for x, y in pts]


def rect_sides(x0, x1, y0, y1, keep=0.0):
    """The four sides of a box, each cut back by keep at both ends so an undimensioned
    corner radius is left out."""
    (x0, x1), (y0, y1) = sorted((x0, x1)), sorted((y0, y1))
    return (line((x0 + keep, y0), (x1 - keep, y0)) + line((x0 + keep, y1), (x1 - keep, y1))
            + line((x0, y0 + keep), (x0, y1 - keep)) + line((x1, y0 + keep), (x1, y1 - keep)))


# ---- builders: [(feature name, view, points, kind)], kind "line" or "points"

def iphone(s, views):
    """Features of an se-3.json-shaped phone file. Features near the sensors, the
    camera and the connector go in the sheet's enlarged view of that plane where it
    has one."""
    b, out = s["body"], []
    W, L, T = b["width"], b["length"], b["thickness"]
    add = lambda name, view, pts, kind="line": out.append((name, view, pts, kind))
    near = lambda plane: plane + " detail" if plane + " detail" in views else plane
    cs = s.get("button_cross_section", {})
    w = cs.get("width_across_thickness", cs.get("opening_width"))

    # outline: left out where the front view draws a side button or the connector
    # opening through the edge; those are measured in the side and bottom views
    corner = [tuple(p) for p in b["corner"]["dimensioned_points"]]
    spans = [((0 if bt["side"] == "left" else W, None), (bt["center_y"], bt["length"] / 2 + w))
             for bt in s.get("buttons", [])]
    ln = s.get("bottom_edge", {}).get("lightning")
    if ln:
        x0, x1 = ln["opening_x"]
        spans.append(((None, -L), ((x0 + x1) / 2, (x1 - x0) / 2 + ln["opening_height"])))
    on = lambda p, edge, mid, half: (abs(p[0] - edge[0]) < 1e-6 and abs(p[1] - mid) < half if edge[1] is None
                                     else abs(p[1] - edge[1]) < 1e-6 and abs(p[0] - mid) < half)
    ring = [p for p in path(plan_outline(spline(corner), W, L), closed=True)
            if not any(on(p, edge, *m) for edge, m in spans)]
    add("outline, buttons and connector left out", "front", ring)
    add("corner points", "front", corner, "points")
    g = s.get("glass", {})
    if "front_glass_width" in g:
        gx, gy = (W - g["front_glass_width"]) / 2, (L - g["front_glass_length"]) / 2
        add("front glass sides", "front", rect_sides(gx, W - gx, -gy, -L + gy, 15))
    d = s.get("display", {})
    if "top_to_active_area" in d:
        x0, y0 = d["side_to_active_area"], -d["top_to_active_area"]
        x1, y1 = x0 + d["active_area_width"], y0 - d["active_area_length"]
        sides = rect_sides(x0, x1, y0, y1, 10)
        if "cutout_width" in d:   # the top edge stops at the cutout and its fillets
            c0, c1 = W / 2 - d["cutout_width"] / 2 - d["cutout_radii"][0], W / 2 + d["cutout_width"] / 2 + d["cutout_radii"][0]
            sides = [p for p in sides if not (abs(p[1] - y0) < 1e-6 and c0 < p[0] < c1)]
        add("display active area sides", "front", sides)
    elif "side_to_active_area" in d:
        x0, mid = d["side_to_active_area"], -L / 2
        add("display active area, side edges", "front",
            line((x0, mid + 15), (x0, mid - 15)) + line((x0 + d["active_area_width"], mid + 15),
                                                       (x0 + d["active_area_width"], mid - 15)))
    if "cutout_width" in d:
        y0 = -d["top_to_active_area"]
        r0, r1 = d["cutout_radii"]
        x0, x1, yb = W / 2 - d["cutout_width"] / 2, W / 2 + d["cutout_width"] / 2, y0 - d["cutout_depth"]
        add("display cutout floor", "front", line((x0 + r1, yb), (x1 - r1, yb)))
        add("display cutout walls", "front", line((x0, y0 - r0), (x0, yb + r1)) + line((x1, y0 - r0), (x1, yb + r1)))
    hb = s.get("home_button")
    if hb:
        add("home button", "front", circle(hb["center"], hb["diameter"]))
    fs = s.get("front_sensors", {})
    rs = fs.get("receiver_slot")
    if rs:
        cx = rs.get("center_x", rs.get("right_end_x", 0) - rs["width"] / 2)
        add("receiver slot", near("front"), obround((cx, rs["center_y"]), rs["width"], rs["height"]))
    ko = fs.get("camera_and_sensors_keepout")
    if ko:
        add("front sensor keepout", near("front"), obround((ko["center_x"], ko["center_y"]), ko["length"], ko["end_diameter"]))
    fc = fs.get("front_camera", {})
    if "fov_at_surface" in fc:
        add("front camera view at the surface", near("front"), circle(fc["center"], fc["fov_at_surface"]))

    xb = lambda c: (W - c[0], c[1])     # front-frame centre to the back plane
    rc = s.get("rear_camera", {})
    for f in rc.get("lenses", []):
        add(f["name"].replace("_", " "), near("back"), circle(xb(f["center"]), f["diameter"]))
    for key in ("flash", "rear_mic"):
        if key in rc:
            add(key.replace("_", " "), near("back"), circle(xb(rc[key]["center"]), rc[key]["diameter"]))
    if "island" in rc:
        i = rc["island"]
        add("camera island, as a stadium", near("back"), obround(xb(i["center"]), i["length"], i["width"], vertical=True))
        for k in ("inner", "outer"):
            o = rc.get("keepout", {}).get(k)
            if o:
                add(f"camera keepout {k}, centred on the island", near("back"),
                    obround(xb(i["center"]), o["length"], o["end_diameter"], vertical=True))
    wc = s.get("wireless_charging")
    if wc:
        add("wireless charging", "back", circle((W - wc["center_x"], wc["center_y"]), wc["diameter"]))
    for reg in s.get("antenna_keepouts", {}).get("regions", []):
        y = [v for v in reg["y"] if -L < v < 0][0]
        add(f"antenna {reg['name'].replace('_', ' ')} edge", "back", line((10, y), (W - 10, y)))

    be = s.get("bottom_edge", {})
    p = be.get("ports")
    if p:
        for g in ("left_group", "right_group"):
            x0, x1 = p[g]["x_span"]
            for x in np.linspace(x0 + p["diameter"] / 2, x1 - p["diameter"] / 2, p[g]["count"]):
                add(f"ports, {g.replace('_', ' ')}", "bottom", circle((x, p["centre_z"]), p["diameter"]))
    sc = be.get("screws")
    if sc:
        for x in sc["x"]:   # depth not dimensioned: the midplane, as the ports
            add("screws, at the midplane", "bottom", circle((x, -T / 2), sc["diameter"]))
    ln = be.get("lightning")
    if ln:
        x0, x1 = ln["opening_x"]
        add("lightning opening", near("bottom"), obround(((x0 + x1) / 2, ln["opening_centre_z"]), x1 - x0, ln["opening_height"]))
        k = ln["recommended_connector_keepout"]
        if "center_x" in k:
            add("connector keepout", near("bottom"), obround((k["center_x"], -k["center_z_from_front"]), k["width"], k["height"]))
    if "audio_jack" in be:
        j = be["audio_jack"]
        add("audio jack", "bottom", circle((j["center_x"], -(T - j["center_from_back"])), j["diameter"]))
    ep = b["edge_profile"]
    for x in (0.0, W):
        sgn = 1 if x == 0 else -1
        add("edge profile points", "bottom", [(x + sgn * o, -T / 2 + z) for o, z in ep["front_half"]]
            + [(x + sgn * o, -T / 2 - z) for o, z in ep["back_half"]], "points")
    add("front and back faces", "bottom", line((10, 0), (W - 10, 0)) + line((10, -T), (W - 10, -T)))

    for bt in s.get("buttons", []):
        name, y = bt["name"].replace("_", " "), bt["center_y"]
        if bt["name"] == "ring_silent_switch":
            z0, z1 = [-v for v in cs["switch"]["slot_z_from_face"]]
            add(f"{name} slot, as a stadium", bt["side"], obround(((z0 + z1) / 2, y), bt["length"], z0 - z1, vertical=True))
        elif "width_across_thickness" in cs:
            add(f"{name}, as a stadium", bt["side"], obround((cs["centre_z"], y), bt["length"], w, vertical=True))
        else:   # the width is the opening's, the length the button's: the opening's sides only
            h = bt["length"] / 2 - w / 2
            add(f"{name} opening sides", bt["side"], line((cs["centre_z"] + w / 2, y + h), (cs["centre_z"] + w / 2, y - h))
                + line((cs["centre_z"] - w / 2, y + h), (cs["centre_z"] - w / 2, y - h)))
    st = s.get("sim_tray")
    if st:   # depth not dimensioned: the midplane
        add("sim tray, as a stadium at the midplane", st["side"], obround((-T / 2, st["center_y"]), st["length"], st["width"], vertical=True))
    overall = [("width", W, "front", "outline, buttons and connector left out", 0),
               ("length", L, "front", "outline, buttons and connector left out", 1),
               ("thickness", T, "bottom", "front and back faces", 1)]
    return out, overall


def airtag(s, views):
    b, out = s["body"], []
    D, H = b["diameter"], b["height"]
    pr = s["profile"]
    for name, key in (("dome", "dome"), ("bottom cap", "bottom_cap")):
        pts = [tuple(p) for p in pr[key]]
        out.append((f"profile {name}, table points", "detail A", pts, "points"))
        # each point has an ordinate leader ending beside it, so a point alone can sit on
        # its leader; the straight runs between points cannot
        out.append((f"profile {name}, runs between points", "detail A", path(pts), "line"))
    for d in s["bottom_view_diameters"]:
        out.append((f"bottom view circle {d:.2f}", "bottom", circle((0, 0), d), "line"))
    out.append(("body outline, keepout view", "keepout", circle((0, 0), D), "line"))
    for k, v in s["keepouts"].items():
        out.append((f"{k} keepout", "keepout", circle((0, 0), v["diameter"]), "line"))
    u = s["side_view"]["underside_diameter"]
    out.append(("underside diameter extension lines", "side",
                line(((D - u) / 2, -1), ((D - u) / 2, 0.5)) + line(((D + u) / 2, -1), ((D + u) / 2, 0.5)), "line"))
    out.append(("bottom at the axis, side view", "side", line((D / 2 - 1, 0), (D / 2 + 1, 0)), "line"))
    out.append(("dome top at the axis, side view", "side", line((D / 2 - 1, H), (D / 2 + 1, H)), "line"))
    overall = [("diameter", D, "bottom", f"bottom view circle {D:.2f}", 0),
               ("height", H, "side", ("bottom at the axis, side view", "dome top at the axis, side view"), 1)]
    return out, overall


BUILDERS = {"iphone": iphone, "airtag": airtag}


# ---- measuring

def drawing_segments(pdf):
    doc = geom.load(str(pdf))
    return flatten(geom.segments(doc, geom.streams(doc)[0]))


class Sheet:
    def __init__(self, segs, views):
        self.a = np.array([s[1] for s in segs], float)
        self.b = np.array([s[2] for s in segs], float)
        self.views = {k: (np.array(o, float), np.array([u, v], float).T) for k, (o, u, v, _) in views.items()}
        self.label = {k: v[3] for k, v in views.items()}

    def to_form(self, view, pts):
        o, m = self.views[view]
        return o + np.asarray(pts, float) @ m.T

    def to_plane(self, view, pts):
        o, m = self.views[view]
        return (np.asarray(pts, float) - o) @ np.linalg.inv(m).T

    def scale(self, view):
        return float(np.sqrt(abs(np.linalg.det(self.views[view][1]))))

    def nearby(self, view, pts, pad=WINDOW):
        q = self.to_form(view, pts)
        lo, hi = q.min(0) - pad * self.scale(view), q.max(0) + pad * self.scale(view)
        keep = ((np.minimum(self.a, self.b) <= hi).all(1) & (np.maximum(self.a, self.b) >= lo).all(1))
        return q, self.a[keep], self.b[keep]

    def deviation(self, view, pts):
        """Per sample, distance in mm to the closest drawn segment; inf where none is
        within the window."""
        q, a, b = self.nearby(view, pts)
        out = dist(q, a, b) / self.scale(view)
        out[out > WINDOW] = np.inf
        return out

    def extent(self, view, pts, axis):
        """Size along a plane axis of the drawn lines under the samples: each sample's
        closest drawn point, within the window, taken in the plane."""
        q, a, b = self.nearby(view, pts)
        foot, d = dist(q, a, b, feet=True)
        foot = self.to_plane(view, foot[d / self.scale(view) <= WINDOW])
        return float(np.ptp(foot[:, axis])) if len(foot) > 1 else None


def dist(p, a, b, feet=False):
    """Distance from each point to the closest of the segments a-b, inf with none;
    with feet, also that closest point."""
    out, foot, ab = np.full(len(p), np.inf), np.array(p, float), b - a
    if len(a):
        l2 = np.maximum((ab * ab).sum(1), 1e-12)
        for i in range(0, len(p), 256):
            q = p[i:i + 256, None, :]
            t = np.clip(((q - a) * ab).sum(2) / l2, 0, 1)
            f = a + t[..., None] * ab
            n = np.linalg.norm(q - f, axis=2)
            k = n.argmin(1)
            out[i:i + 256] = n[np.arange(len(k)), k]
            foot[i:i + 256] = f[np.arange(len(k)), k]
    return (foot, out) if feet else out


def svg(sheet, view, feats, path_out):
    """Drawn lines grey, rebuilt features red, in the view's plane at 20 px per mm."""
    px = 20.0
    pts = np.vstack([np.asarray(p, float) for _, v, p, _ in feats if v == view])
    lo, hi = pts.min(0) - 3, pts.max(0) + 3
    a, b = sheet.to_plane(view, sheet.a), sheet.to_plane(view, sheet.b)
    keep = ((np.minimum(a, b) <= hi).all(1) & (np.maximum(a, b) >= lo).all(1))
    w, h = (hi - lo) * px
    xy = lambda p: (f"{(p[0] - lo[0]) * px:.1f}", f"{(hi[1] - p[1]) * px:.1f}")
    body = [f'<line x1="{xy(p)[0]}" y1="{xy(p)[1]}" x2="{xy(q)[0]}" y2="{xy(q)[1]}"/>'
            for p, q in zip(a[keep], b[keep])]
    red = []
    for _, v, p, kind in feats:
        if v != view:
            continue
        if kind == "points":
            red += [f'<circle cx="{xy(c)[0]}" cy="{xy(c)[1]}" r="3"/>' for c in p]
        else:   # a gap wider than two samples starts a new polyline
            runs = [[p[0]]]
            for c0, c1 in zip(p, p[1:]):
                (runs[-1].append(c1) if math.dist(c0, c1) <= 2 * STEP + 1e-6 else runs.append([c1]))
            red += ['<polyline points="' + " ".join(",".join(xy(c)) for c in r) + '"/>' for r in runs]
    text = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w:.0f}" height="{h:.0f}">'
            f'<rect width="100%" height="100%" fill="white"/>'
            f'<g stroke="#888" stroke-width="1">{"".join(body)}</g>'
            f'<g stroke="red" fill="none" stroke-width="1.5">{"".join(red)}</g></svg>')
    if path_out.suffix == ".png":
        import pymupdf
        pymupdf.open(stream=text.encode(), filetype="svg").load_page(0).get_pixmap().save(str(path_out))
    else:
        path_out.write_text(text)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("model")
    ap.add_argument("--limit", type=float, default=0.1)
    ap.add_argument("--shift", nargs=3, metavar=("FEATURE", "DX", "DY"))
    ap.add_argument("--svg", type=Path)
    ap.add_argument("--png", action="store_true")
    args = ap.parse_args()

    path = Path(args.model)
    s = json.loads(path.read_text())
    src = s["source"]["file"]
    if src not in VIEWS or path.parent.name not in BUILDERS:
        sys.exit(f"no view frames for {src} or no builder for ref/{path.parent.name} yet")
    views = VIEWS[src]
    feats, overall = BUILDERS[path.parent.name](s, views)
    if args.shift:
        name, dx, dy = args.shift[0], float(args.shift[1]), float(args.shift[2])
        assert any(f[0] == name for f in feats), f"no feature named {name}"
        feats = [(n, v, [(x + dx, y + dy) for x, y in p] if n == name else p, k) for n, v, p, k in feats]
    sheet = Sheet(drawing_segments(ROOT / src), views)

    tol = s.get("general_tolerance")
    tol = tol[0]["tol"] if isinstance(tol, list) else tol
    limit = tol if tol is not None else args.limit
    print(f"{s['product']}: {path.relative_to(ROOT) if path.is_absolute() else path} over the paths drawn in {src}")
    print(f"\n{'overall':<48}{'json':>9}{'drawn':>10}{'diff':>9}")
    for label, want, view, fname, axis in overall:
        names = fname if isinstance(fname, tuple) else (fname,)
        pts = [q for n, v, p, k in feats if n in names and v == view for q in p]
        got = sheet.extent(view, pts, axis)
        flag = "" if got is None or tol is None or abs(got - want) <= tol else "   over tolerance"
        print(f"  {label:<46}{want:9.3f}" + (f"{got:10.3f}{got - want:+9.3f}{flag}" if got is not None else "   not found"))
    print("  sheet tolerance: " + (f"{tol} mm" if tol is not None else "field empty on the title block, plain differences"))

    rows, worst = {}, []
    for name, view, pts, kind in feats:
        d, p = rows.setdefault((name, view), ([], []))
        d.extend(sheet.deviation(view, pts).tolist())
        p.extend(pts)
    print(f"\n{'feature':<48}{'view':<12}{'max':>7}{'mean':>7}  {'worst at':<17}samples")
    for (name, view), (d, p) in rows.items():
        d = np.array(d)
        if np.isinf(d).all():
            print(f"  {name:<46}{sheet.label[view]:<12}  nothing drawn within {WINDOW} mm")
            worst.append((name, math.inf))
            continue
        miss = int(np.isinf(d).sum())
        fin = np.where(np.isfinite(d), d, -1)
        at = p[int(fin.argmax())]
        over = "   over limit" if d.max() > limit else ""
        print(f"  {name:<46}{sheet.label[view]:<12}{fin.max():7.3f}{d[np.isfinite(d)].mean():7.3f}  "
              f"{at[0]:7.2f} {at[1]:8.2f} {len(d)}" + (f", {miss} with nothing drawn near" if miss else "") + over)
        worst.append((name, float(d.max())))
    bad = [n for n, v in worst if v > limit]
    print(f"\nlimit {limit} mm ({'sheet tolerance' if tol is not None else '--limit, the sheet has none'}); "
          f"{len(bad)} of {len(worst)} features over" + (": " + ", ".join(bad) if bad else ""))
    if args.svg:
        args.svg.mkdir(parents=True, exist_ok=True)
        for view in dict.fromkeys(v for _, v, _, _ in feats):
            out = args.svg / f"{path.stem}-{view.replace(' ', '-')}.{'png' if args.png else 'svg'}"
            svg(sheet, view, feats, out)
            print(f"wrote {out}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
