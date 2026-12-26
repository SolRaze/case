"""Phones for the case, from the drawing data in ref/iphone/. 1 unit = 1 mm.

A phone is a flat dict the case geometry reads.
ref/iphone/sizes.json names every phone: an entry with `spec` points
at a full drawing transcription (ref/iphone/17e.json's shape, read by from_spec); the
rest are one-sheet summaries (from_sizes). An entry with `detail` names the phone's own
drawing file (se-3.json's shape), read for ports, protrusion and cones; what a summary
and its detail file leave out is taken from the 17e drawing.

Frame: x 0..W across the front, y 0..-L down, z 0 at the front glass.
"""

import json
import math
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent
APPLE = ROOT / "ref/iphone"
SIZES = APPLE / "sizes.json"
REF_SPEC = APPLE / "17e.json"
SPLINE = 8            # samples per span between dimensioned corner points


def shoelace(ring):
    return sum(ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1]
               for i in range(len(ring))) / 2.0


def plan_outline(corner, width, length):
    """The corner polyline reflected into all four corners, closed and counterclockwise.

    The polyline runs from the side edge (x 0) to the end edge (y 0), so the reflected
    copies must alternate direction for the ring to stay continuous.
    """
    mx = [(width - x, y) for x, y in corner]
    my = [(x, -length - y) for x, y in corner]
    mxy = [(width - x, -length - y) for x, y in corner]
    ring = [tuple(p) for p in corner] + mx[::-1] + mxy + my[::-1]
    if shoelace(ring) < 0:
        ring.reverse()
    return ring


def offset_ring(ring, dist):
    """Inward offset of a convex ring by dist, exact: each vertex is the intersection
    of its two offset edges."""
    n = len(ring)
    normals = []
    for i in range(n):
        ax, ay = ring[i]
        bx, by = ring[(i + 1) % n]
        tx, ty = bx - ax, by - ay
        m = math.hypot(tx, ty)
        normals.append((-ty / m, tx / m))  # inward, for a counterclockwise ring
    out = []
    for i in range(n):
        n1, n2 = normals[i - 1], normals[i]
        vx, vy = ring[i]
        det = n1[0] * n2[1] - n1[1] * n2[0]
        if abs(det) < 1e-9:  # collinear edges: no corner to solve, slide along the normal
            out.append((vx + dist * n2[0], vy + dist * n2[1]))
            continue
        c1 = vx * n1[0] + vy * n1[1] + dist
        c2 = vx * n2[0] + vy * n2[1] + dist
        out.append(((c1 * n2[1] - c2 * n1[1]) / det,
                    (n1[0] * c2 - n2[0] * c1) / det))
    return out


def convex(ring):
    n = len(ring)
    return all((ring[i][0] - ring[i - 1][0]) * (ring[(i + 1) % n][1] - ring[i][1])
               - (ring[i][1] - ring[i - 1][1]) * (ring[(i + 1) % n][0] - ring[i][0]) >= -1e-9 for i in range(n))


def offset(ring, dist):
    """offset_ring, or where its mitres fold over - an inward offset deeper than a
    corner's curvature - the intersection of the ring's inward-shifted half-planes."""
    out = offset_ring(ring, dist)
    if convex(out):
        return out
    poly = list(ring)
    for i in range(len(ring)):
        (ax, ay), (bx, by) = ring[i], ring[(i + 1) % len(ring)]
        m = math.hypot(bx - ax, by - ay)
        nx, ny = -(by - ay) / m, (bx - ax) / m
        c = nx * ax + ny * ay + dist
        side = [nx * x + ny * y - c for x, y in poly]
        nxt = []
        for j in range(len(poly)):
            k = (j + 1) % len(poly)
            if side[j] >= 0:
                nxt.append(poly[j])
            if (side[j] >= 0) != (side[k] >= 0):
                t = side[j] / (side[j] - side[k])
                nxt.append((poly[j][0] + t * (poly[k][0] - poly[j][0]), poly[j][1] + t * (poly[k][1] - poly[j][1])))
        poly = nxt
    return poly


def from_spec(s):
    """A full drawing transcription, iphone-17e.json's shape."""
    b, cam, bot = s["body"], s["rear_camera"], s["bottom_edge"]
    usb, sp, bx = bot["usb_c"], bot["speaker_ports"], s["button_cross_section"]
    ko, rec, cones = usb["recommended_connector_keepout"], s["top_edge"]["receiver_slot"], cam["keepout_cones"]
    return {
        "W": b["width"], "L": b["length"], "T": b["thickness"],
        "corner": [tuple(p) for p in b["corner"]["polyline"]],
        "buttons": [{k: x[k] for k in ("name", "side", "center_y", "length", "protrusion")} for x in s["buttons"]],
        "bx": (bx["width_across_thickness"], bx["centre_z"]),
        "usb": (sum(usb["opening_x"]) / 2, usb["opening_centre_z"], ko["width"], ko["height"]),
        "speakers": (sp["diameter"], sp["centre_z"], [sp["left_group"]["x_span"], sp["right_group"]["x_span"]]),
        "receiver": (rec["width"], rec["z_from_front"]),
        "lenses": [(*cam["lens"]["center"], cam["lens"]["outer_diameter"])],
        "flash": (*cam["flash"]["center"], cam["flash"]["diameter"]),
        "others": [(*cam["rear_mic"]["center"], cam["rear_mic"]["diameter"])],
        "plateau": None,
        "plateau_edge": [],
        "edge": None,
        "lens_z": s["glass"]["back_glass_to_camera_glass"],
        "flash_z": 0.0,
        "lens_cone": (cones["rear_camera"]["angle"], cones["rear_camera"]["base_diameter"]),
        "flash_inner": (cones["flash_inner"]["angle"], cones["flash_inner"]["base_diameter"]),
        "flash_outer": (cones["flash_outer"]["angle"], cones["flash_outer"]["diameter_at_transition"],
                        cones["flash_outer"]["transition_to_back_glass"]),
        "magsafe": tuple(s["magsafe"]["center"]),
        "max_back": s["case_hard_limits"]["max_backside_thickness"],
        "notes": [],
    }


def corner_points(c):
    """iphone-sizes corner ordinates as points from the side edge (x 0) to the end
    edge (y 0), the order of the 17e polyline. x pairs with y read backwards."""
    xs, ys = (c["x"], c["y"]) if isinstance(c, dict) else (c, c)
    n = len(xs)
    return [(0.0, -ys[-1])] + [(xs[i], -ys[n - 2 - i]) for i in range(n - 1)] + [(xs[-1], 0.0)]


def spline(pts, per=SPLINE):
    """Centripetal Catmull-Rom through the points, run in tangent to both edges."""
    d0, d1 = math.dist(pts[0], pts[1]), math.dist(pts[-2], pts[-1])
    p = [np.array(q, float) for q in [(pts[0][0], pts[0][1] - d0), *pts, (pts[-1][0] + d1, pts[-1][1])]]
    out = []
    for i in range(1, len(p) - 2):
        p0, p1, p2, p3 = p[i - 1:i + 3]
        t1 = np.linalg.norm(p1 - p0) ** 0.5
        t2 = t1 + np.linalg.norm(p2 - p1) ** 0.5
        t3 = t2 + np.linalg.norm(p3 - p2) ** 0.5
        for t in np.linspace(t1, t2, per, endpoint=False):
            a1 = ((t1 - t) * p0 + t * p1) / t1
            a2 = ((t2 - t) * p1 + (t - t1) * p2) / (t2 - t1)
            a3 = ((t3 - t) * p2 + (t - t2) * p3) / (t3 - t2)
            b1 = ((t2 - t) * a1 + t * a2) / t2
            b2 = ((t3 - t) * a2 + (t - t1) * a3) / (t3 - t1)
            out.append(tuple(((t2 - t) * b1 + (t - t1) * b2) / (t2 - t1)))
    # offset_ring needs a convex ring: the spline overshoots past the edge lines on
    # sparse sheets, so clamp to them and drop every vertex that turns outward.
    chain = []
    for x, y in out + [tuple(pts[-1])]:
        q = (max(x, 0.0), min(y, 0.0))
        while len(chain) >= 2 and ((chain[-1][0] - chain[-2][0]) * (q[1] - chain[-2][1])
                                   - (chain[-1][1] - chain[-2][1]) * (q[0] - chain[-2][0])) >= -1e-9:
            chain.pop()
        chain.append(q)
    return chain


def from_detail(s):
    """Ports, button protrusion, light cones, the back limit and a traced corner from a
    phone's own drawing file, se-3.json's shape. Keys the file does not give are left out."""
    out = {"protrusion": {b["name"]: b["protrusion"] for b in s.get("buttons", []) if b.get("protrusion") is not None}}
    corner = s.get("body", {}).get("corner", {}).get("polyline")
    if corner:   # the corner traced off the drawing, used in place of the spline through the printed points
        out["corner"] = [(max(x, 0.0), min(y, 0.0)) for x, y in corner]   # tracing noise past the phone's sides breaks the case solid
    bot = s.get("bottom_edge", {})
    port = bot.get("lightning") or bot.get("usb_c") or {}
    ko = port.get("recommended_connector_keepout", {})
    # 14-16 files carry the opening's z only as the keepout centre
    cz = port.get("opening_centre_z", -ko["center_z_from_front"] if "center_z_from_front" in ko else None)
    if "opening_x" in port and cz is not None:
        out["usb"] = (sum(port["opening_x"]) / 2, cz, ko["width"], ko["height"])
    p = bot.get("ports", {})
    pz = p.get("centre_z", -p["centre_from_front_glass"] if "centre_from_front_glass" in p else None)
    if pz is not None and "left_group" in p:
        out["speakers"] = (p["diameter"], pz, [p["left_group"]["x_span"], p["right_group"]["x_span"]])
    rec = s.get("top_edge", {}).get("receiver_slot") or {}
    if rec.get("z_from_front"):
        out["receiver"] = (rec["width"], rec["z_from_front"])
    cam = s.get("rear_camera", {})
    edge = (cam.get("plateau") or {}).get("outline") or cam.get("plateau_lower_edge")
    if edge:   # [x from the back's left edge, y]: the plateau closed, or a full-width one's lower edge side to side
        out["plateau_edge"] = edge
    cones = cam.get("keepout_cones", {})
    if "base_diameter" in cones.get("rear_camera", {}):
        out["lens_cone"] = (cones["rear_camera"]["angle"], cones["rear_camera"]["base_diameter"])
    f = cones.get("flash", {})
    if "inner_below" in f:
        # the outer cone starts where the inner cone has widened over its height
        d = f["keepout_at_surface"] + 2 * f["inner_below"] * math.tan(math.radians(f["inner_angle"] / 2))
        out["flash_inner"] = (f["inner_angle"], f["keepout_at_surface"])
        out["flash_outer"] = (f["outer_angle"], d, f["inner_below"])
    if "audio_jack" in bot:
        out["audio_jack"] = bot["audio_jack"]
    if "max_backside_thickness" in s.get("case_hard_limits", {}):
        out["max_back"] = s["case_hard_limits"]["max_backside_thickness"]
    edge = s.get("body", {}).get("edge_profile")
    if edge and "front_half" in edge:
        # [inset from the side's widest line, z from the midplane] toward each face;
        # 12-16 files give only printed ordinates, their cases keep the plain wall
        out["edge"] = (edge["front_half"], edge["back_half"])
    return out


DETAIL_NAMES = {"ring": "ring_silent_switch"}  # sizes button name -> detail file name


def from_sizes(e):
    """A one-sheet iphone-sizes entry. Ports, receiver slot, button protrusion,
    light cones and the back limit come from the entry's detail file where it has
    them; the rest from the 17e drawing: ports centred on the width, cones sized
    round each flash as 17e's is round its. notes names what came from 17e."""
    ref = from_spec(json.loads(REF_SPEC.read_text()))
    W, L, T = e["body"]["w"], e["body"]["l"], e["body"]["t"]
    assert e.get("corner"), "sheet has no corner profile"
    cam, proud, left = e["camera"], e["proud"], e["left"]
    own = from_detail(json.loads((APPLE / e["detail"]).read_text())) if "detail" in e else None
    if own is None:
        notes, own = ["ports, receiver, protrusion, cones from 17e"], {"protrusion": {}}
    else:
        notes = [f"{k} from 17e" for k in ("usb", "speakers", "receiver", "lens_cone", "flash_inner", "max_back")
                 if k not in own] + (["audio jack not in the phone dict"] if "audio_jack" in own else [])

    def feat(f):
        if f and None not in (f.get("x"), f.get("y"), f.get("d")):
            return (W - f["x"], f["y"], f["d"])   # back-view x, flipped to the front view
        return None

    rename = {"vol_up": "volume_up", "vol_down": "volume_down", "side": "side_power"}
    buttons = [{"name": rename.get(n, n), "side": side, "center_y": -v["c"], "length": v["len"],
                "protrusion": own["protrusion"].get(DETAIL_NAMES.get(rename.get(n, n), rename.get(n, n)),
                                                    ref["buttons"][0]["protrusion"])}
               for side in ("left", "right") for n, v in (e.get(side) or {}).items()
               if isinstance(v, dict) and n != "sim"]
    if "detail" in e:
        notes += [f"{b['name']} protrusion from 17e" for b in buttons
                  if DETAIL_NAMES.get(b["name"], b["name"]) not in own["protrusion"]]
    assert all(b["length"] for b in buttons), "button without a length on the sheet"
    shift = (W - ref["W"]) / 2
    rd, _rz, rg = ref["speakers"]
    flash = feat(cam.get("flash"))
    if flash is None:
        notes.append("flash not located on the sheet, no flash cone")
    others = [f for f in (feat(cam.get("mic")), feat(cam.get("sensor"))) if f]
    plateau = cam.get("plateau")
    if isinstance(plateau, dict):
        xs, ys = plateau["x"], plateau["y"]
        # ponytail: one missing ordinate span is taken from the other axis, the plateaus
        # with a gap are square; read it off the sheet to drop this.
        if None in ys:
            ys = [-v for v in xs]
            notes.append("plateau y taken square from x")
        plateau = (W - xs[1], W - xs[0], ys[1], ys[0])
    elif plateau is not None:
        plateau = "full"
    lenses = [feat(f) for f in cam["lens"]]
    if not lenses and isinstance(plateau, tuple):
        # an island whose lenses the sheet does not dimension (7 Plus, 8 Plus): one lens
        # per end centre of the long axis, as wide as the island, where Apple centres
        # the camera keepout
        x0, x1, y0, y1 = plateau
        d, cy = abs(y1 - y0), (y0 + y1) / 2
        lenses = [(x0 + d / 2, cy, d), (x1 - d / 2, cy, d)]
        notes.append("lenses at the island's end centres")
    lens_z = proud.get("glass") or proud.get("turret") or proud["plateau"] + proud["glass_above_plateau"]
    fi, fo = ref["flash_inner"], ref["flash_outer"]
    fd = (flash or ref["flash"])[2] - ref["flash"][2]
    return {
        "W": W, "L": L, "T": T,
        "corner": own.get("corner") or spline(corner_points(e["corner"])),
        "buttons": buttons,
        "bx": (left["w"], -left["c"]),
        "usb": own.get("usb", (W / 2, -T / 2, *ref["usb"][2:])),
        "speakers": own.get("speakers", (rd, -T / 2, [[x0 + shift, x1 + shift] for x0, x1 in rg])),
        "receiver": own.get("receiver", ref["receiver"]),
        "lenses": lenses,
        "flash": flash,
        "others": others,
        "plateau": plateau,
        "plateau_edge": [(W - x, y) for x, y in own.get("plateau_edge", [])],
        "lens_z": lens_z,
        "flash_z": proud.get("plateau", 0.0),
        "lens_cone": own.get("lens_cone", ref["lens_cone"]),
        "flash_inner": own.get("flash_inner", (fi[0], fi[1] + fd)),
        "flash_outer": own.get("flash_outer", (fo[0], fo[1] + fd, fo[2])),
        "magsafe": (W / 2, -L / 2),
        "max_back": own.get("max_back", ref["max_back"]),
        "edge": own.get("edge"),
        "notes": notes,
    }


def phone(name):
    e = json.loads(SIZES.read_text())["phones"][name]
    if "spec" in e:
        return from_spec(json.loads((APPLE / e["spec"]).read_text()))
    return from_sizes(e)


def phones():
    return list(json.loads(SIZES.read_text())["phones"])

