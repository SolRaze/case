# ruff: noqa: F821, I001 - build() injects the knob names with globals().update; bmesh only imports after bpy
"""Phone case for any phone in ref/iphone/sizes.json, the print source. 1 unit = 1 mm.

Geometry comes from the drawing JSON, not from measurement: phone.py reads a
phone out of ref/iphone/, and the Accessory Design Guidelines (pdf/adg.pdf,
fetched by tools/fetch.py) set the limits, cited below as ADG: chapter 5 "Cases"
(pages 32-46) and 42.1 "MagSafe Case Magnet Array" (pages 269-272).

Frame: x 0..W across the front, y 0..-L down the length, z 0 at the front cover-glass
plane and -T at the back face.

Knobs, defaults in rules.json; a style in styles.json is a named knob set.
  BUTTONS    "windows" one window per button | "slot" one window per side |
             "notch" one window per side, open through the rim
  KEYS       button names printed as flexure keys that press through the wall;
             names this phone lacks are dropped
  CLOSED     button names covered, the wall relieved so it never presses them
  BACK_BAND  None full back | mm of back kept round the edge; the camera ring stands
             on an island swept out to the band, every inside corner filleted
  RING       False: no camera ring or island, the camera sits in the open back
  PLATE      the band carries an inside rebate for a swap-in back plate, `plate`
  WALLS      "full" | "sides" top and bottom walls open | "corners" corners only
  MAGSAFE    None | "ring" pockets for the ADG 42.1 magnet array | "open" hole
  SLIDER     lens cover sliding down rails on a raised track, `slider`
  CIG        cigarette clip along the right edge of the back
  MONEY      money clip on the back for the Indian 500 rupee note folded once, the
             back is one leaf, the fold rides the bend, the mouth opens down
  COUPON     None | mm of each edge kept round the bottom-right corner, a fit test
  LEATHER    None | mm of skin glued over the outside; the print is the core under it,
             the camera ring and a band at the rim top stand flush with the skin;
             on a banded back the skin bridges the openings
  PORT       "split" USB-C and each speaker group apart | "merged" one chamfered opening
             from speaker to speaker, room for a cable boot | "notch" the same span open
             up through the rim, unchamfered
  WEDGE      0: rim lip | mm the inner wall leans in by the front glass plane, no lip;
             it pinches the phone's flat sides
  VENT       inner channels run out through the bottom wall, RIBS with RIB_SIDE "in"
  FLIP       front cover, `cover`, on a 3DS-style hinge along the left edge: the
             case carries the two end knuckles, the cover the barrel between
             them, the axis on the rim-top plane where the two meet. Opens 180
             onto a stop shelf under each knuckle
A phone with a drawn edge profile (X, 6 to 8 Plus: rounded sides) gets an inner wall
that follows the profile CLEAR off and wraps over the rolled front to HUG_LIP; it goes
on by stretching the rim over the phone's widest line, so it prints in TPU only.
The camera opening hugs the lenses and their plateau; a full-width plateau opens
the top of the back. A slider's rails stand on a spine, a full-width strip of back across
the camera. rules.json lists the valid combinations; the asserts in build() are
the same rules.

    python case.py                         every style, for the 17e
    python case.py magsafe frame           these styles
    python case.py --phone 16 --phone air  these phones
    python case.py --all                   every phone in ref/iphone/sizes.json
    python case.py --check                 check only, write nothing
    python case.py --no-png                STL only

builds each style, checks it (manifold, one solid, glass gap) and writes
out/<phone>/<style>.stl and previews/<phone>/<style>.png. Several phones run one
process each, which keeps memory bounded. A phone and style that rules.json rules
out is skipped and says why; any other failure exits 1.
From Python: import case; case.build("16", "magsafe", WALLS="sides"); case.check(obj).
"""

import json
import math
import shutil
import subprocess
import sys
from itertools import pairwise
from pathlib import Path

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from shapely import Point, Polygon, box
from shapely.affinity import translate
from shapely.geometry.polygon import orient

import phone as ph
import rules

ROOT = Path(__file__).resolve().parent
SOLVER = "MANIFOLD"   # every operand is a closed loft, which is all this solver needs
SEG = 64              # segments per full circle

CLEAR = 0.25   # phone to inner wall along the straights
CLEAR_CORNER = 0.4     # and round each corner arc, where a printed inside curve comes out tight
WALL = 1.3     # side wall. CLEAR + WALL is the bottom, 1.8 max for docks (ADG 5.1.3)
BACK = 2.0     # 2.1 is the Apple hard limit for backside thickness
LIP = 0.5      # rim reaches this far in over the phone's rolled front edge, clear
               # of the glass edge at 1.05. Rigid print (PETG/PLA): the phone snaps
               # past it by bowing the long walls LIP each side, and it retains only
               # while LIP > CLEAR. PLA cracks sooner, 0.35 there
LIP_CORNER = 0.0       # the rim's reach round each corner and across both ends: under CLEAR,
                       # only the long walls bow, and the phone tips in over an end or a side
WEDGE = 0.0            # no lip; the inner wall leans in this much by the front glass plane
LIP_FALL = 8.0         # along each straight from the arc's end, corner values ease to the straight's
GLASS_GAP = 1.0        # exposed glass to any flat surface: 0.85 min, 1.0 ideal (ADG 5.1.1)
MIN_GAP = 0.85
PROUD = GLASS_GAP      # how far the rim stands above the front glass plane
RING_W = 1.5           # raised ring round the camera window, holds the lens off a table
FLARE = RING_W / 2     # band and wall openings in the back round out this much at their outside
                       # edge; the ring's top is this round inside, its own height outside
EDGE_BACK = (1.55, 3.0)  # back edge round, across (CLEAR + WALL) and up: an elliptical roll
EDGE_FRONT = 0.8       # round on the outer edge of the front rim
HUG_LIP = 1.0          # profile wall: reach in over the rolled front, short of the glass edge at 1.05
RIM_FLARE = 0.4        # the front opening opens this much wider at the rim top
WINDOW_FLARE = 0.4     # camera and flash holes open this much wider at their outside edge
RECEIVER_BLEND = 4.0   # the receiver dip eases back up to the rim over this, each side
BUTTON_MARGIN = 0.5    # extra window each end of a button
BUTTON_RAIL = 1.3      # wall left above and below a button window
FEATURE_MARGIN = 1.2   # around the rear camera cluster
PORT_OFFSET = 2.0      # speaker/mic opening past the port edge, thin case (ADG 5.2.3.1)
PORT_LAND = 0.6        # straight wall at an opening's inner edge, 1.5 max (ADG 5.2.3.1)
RECEIVER_CLEAR = 0.35  # round the receiver slot, which the rim notch leaves open forward
CAM_INSET = 0.5        # camera opening edge in from the phone outline; plateaus start 1.04 in
NECK_FILLET = 4.0      # inside corners where a flash hole joins the camera opening
CAM_GAP = 0.6          # camera opening edge out from the drawn plateau outline, even all round
                       # and 17 Pro renders; a sheet that dimensions it replaces this

KEY_GAP = 0.2          # button top to the relieved wall face
KEY_NUB = KEY_GAP      # nub on a key, touching the button top
KEY_NUB_L = 6.0        # nub along the button, less on a short button
KEY_SLOT = 0.4         # cut round a key tab
KEY_HINGE = 6.0        # key tab length past the window, less where the next button is close;
                       # the relief runs under it, so the hinge is the tab's own thickness
KEY_RIB = 0.8          # wall left between a key's cuts and the next button's
KEY_RIDGE = 0.4        # obround ridge standing off the key's outside face, found by feel,
KEY_RIDGE_W = 0.8      # this wide on top, its sides at 45 deg like the port chamfers
KEY_CHAMFER = 0.3      # 45 deg chamfer on the outside edges of the cut round a key
USB_BOOT = (0.25, 0.2)  # PORT "merged": cable boot room past the USB-C keepout, each side in x, z
CORNER_L = 24.0        # WALLS "sides"/"corners": wall kept this far along each edge from a corner
WALL_END_R = 5.0       # where it rounds into the back, so it reaches CORNER_L + this at the back
WALL_END_TOP = 2.0     # round over the rim top at each wall end
NOTCH_THIN = 0.9       # wall left at a notch's ends and bottom edge, so a fingertip rolls in
NOTCH_RAMP = 6.0       # back to full WALL this far along the wall from each end
NOTCH_DROP = 1.0       # and this far below its bottom edge
SPINE_W = 4.0          # spine past the camera ring
ISLAND_W = 4.0         # banded back: island past the camera ring's footprint
BAND_FILLET = 6.0      # banded back: radius in every inside corner of what is kept
PLATE_T = 1.0          # swap-in back plate, the band keeps BACK - PLATE_T as its ledge
PLATE_LEDGE = 3.0      # ledge the plate rests on, inside the band opening
PLATE_CLR = 0.2        # plate to rebate, each side
SL_T = 1.2             # slider plate
SL_CLR = 0.3           # slider to rail web, and slider to rail lip
RAIL_W = 1.5           # rail web
RAIL_LIP = 1.0         # rail lip over the slider edge
RAIL_LIP_T = 0.8
MS_FLOOR = 0.80        # magnet to case outside: 0.85 max (ADG 42.1 fig 42-3), 0.80 in R13-R16
MS_T = 0.55            # magnet thickness (ADG fig 42-3)
MS_CLR = 0.1           # magnet pocket, each side
MS_OPEN_D = 60.0       # "open" hole, a MagSafe charger puck seats on the phone
RIB_W = 1.2            # RIBS: rib across the back, and the solid rim round every pocket
RIB_PITCH = 10.0       # RIBS: rib centre to centre, stretched to divide each side evenly
BUMP_R = 3.0           # BUMPER: full bulge this far from each corner of the phone outline,
BUMP_FALL = 12.0       # gone this much further; ports start 15 out
CIG_D = 8.0            # king size 7.9-8.0, slim 5.4
CIG_WALL = 1.4
CIG_SNAP = 0.85        # clip mouth as a fraction of CIG_D
CIG_LEN = 30.0
CIG_Y = -120.0         # clip centre, below the MagSafe charger and clocking magnet
MONEY_W = 34.0         # MONEY: clip across the back, centred; the folded note's fold is 66
MONEY_T = 2.6          # leaf and bend thickness
MONEY_GAP = 6.0        # inside of the bend, about 25 folded notes at the root
MONEY_LEAF = 54.0      # bend centre to leaf tip
MONEY_TIP = 0.5        # leaf tip off the back at rest, the notes open it
MONEY_LIP = 10.0       # flare at the tip, guides the notes in
MONEY_LIP_ANGLE = 35.0
MONEY_DROP = 3.0       # bend top below the camera ring's footprint
MONEY_NOTE = 75.0      # note depth, fold to free edge, held inside the phone's length
LEATHER_BAND = 1.5     # LEATHER: full-size band at the rim top the skin's edge tucks under
FLIP_R = 2.5           # FLIP: barrel and knuckle radius, the axis on the rim-top plane
FLIP_GAP = 0.3         # barrel to knuckle and to the case
FLIP_PIN = 1.75        # 1.75 filament pin, pressed in the knuckles, free in the barrel
FLIP_PIN_FREE = 0.3
FLIP_T = 2.0           # cover plate
FLIP_KNUCKLE = 9.0     # each knuckle, starting 1 mm past the corner arc
FLIP_STOP = 4.0        # stop shelf under the fully open cover, past the knuckle

KNOBS = rules.knob_defaults()


def styles():
    """{name: {"knobs": {...}, "output": "part" | "plate" | "slider", "about": str}}."""
    return rules.STYLES


offset, phone = ph.offset, ph.phone


# Solids ----------------------------------------------------------------------

class S:
    """A closed mesh with + - & as union, difference and intersection, each a new result."""

    def __init__(self, obj):
        self.obj = obj

    def _op(self, other, op):
        obj = bpy.data.objects.new("s", self.obj.data.copy())
        SCRATCH.objects.link(obj)
        m = obj.modifiers.new("b", "BOOLEAN")
        m.operation, m.solver, m.object = op, SOLVER, other.obj
        bpy.context.view_layer.update()
        mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        obj.modifiers.clear()
        old, obj.data = obj.data, mesh
        bpy.data.meshes.remove(old)
        return S(obj)

    def __add__(self, o):
        return self._op(o, "UNION")

    def __sub__(self, o):
        return self._op(o, "DIFFERENCE")

    def __and__(self, o):
        return self._op(o, "INTERSECT")


SCRATCH = None
GLASS = {}   # object name -> glass points, for check()


def loft(rings):
    """Rings of equal length, capped at both ends: a closed mesh."""
    bm = bmesh.new()
    vs = [[bm.verts.new(p) for p in r] for r in rings]
    for a, b in pairwise(vs):
        for i in range(len(a)):
            bm.faces.new((a[i - 1], a[i], b[i], b[i - 1]))
    bm.faces.new(vs[0])
    bm.faces.new(vs[-1][::-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("s")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("s", mesh)
    SCRATCH.objects.link(obj)
    return S(obj)


def prism(ring, z0, z1):
    return loft([[(x, y, z0) for x, y in ring], [(x, y, z1) for x, y in ring]])


def rect(w, h):
    return [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)]


def span(x0, x1, y0, y1, z0, z1):
    """Axis box between two corners, any order."""
    ring = [(x + (x0 + x1) / 2, y + (y0 + y1) / 2) for x, y in rect(abs(x1 - x0), abs(y1 - y0))]
    return prism(ring, min(z0, z1), max(z0, z1))


def circle(r, cx=0.0, cy=0.0, n=SEG):
    return [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def rounded(w, h, r, cx=0.0, cy=0.0, n=SEG // 4):
    """Rectangle w x h with corners rounded to r, centred on cx, cy."""
    pts = []
    for k, (sx, sy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
        ox, oy = cx + sx * (w / 2 - r), cy + sy * (h / 2 - r)
        for i in range(n + 1):
            a = math.pi / 2 * (k + i / n)
            pts.append((ox + r * math.cos(a), oy + r * math.sin(a)))
    return pts


def slot(w, h, n=SEG // 2):
    """Obround w overall along the first axis, h across, round ends."""
    r = h / 2
    return [(sx * (w / 2 - r) + r * math.cos(a), r * math.sin(a))
            for sx, a0 in ((1, -math.pi / 2), (-1, math.pi / 2))
            for a in (a0 + math.pi * i / n for i in range(n + 1))]


def hull(pts):
    """Convex hull, counterclockwise."""
    pts = sorted(set(pts))

    def half(seq):
        out = []
        for q in seq:
            while len(out) > 1 and ((out[-1][0] - out[-2][0]) * (q[1] - out[-2][1])
                                    - (out[-1][1] - out[-2][1]) * (q[0] - out[-2][0])) <= 1e-9:
                out.pop()
            out.append(q)
        return out[:-1]
    return half(pts) + half(pts[::-1])


def resample(poly, step=0.4):
    """Outline of a shapely polygon, counterclockwise, as points step apart."""
    ext = orient(poly).exterior
    n = max(32, int(ext.length / step))
    return [ext.interpolate(i / n, normalized=True).coords[0] for i in range(n)]


def grow(pts, d):
    """Counterclockwise ring pushed d outward along each point's normal; exact while
    every inside corner's radius exceeds d."""
    out = []
    for i, (x, y) in enumerate(pts):
        (ax, ay), (bx, by) = pts[i - 1], pts[(i + 1) % len(pts)]
        m = math.hypot(bx - ax, by - ay)
        out.append((x + d * (by - ay) / m, y - d * (bx - ax) / m))
    return out


def drop_slivers(obj, most=50.0):
    """Delete loose pieces under `most` mm3: an open wall's rounded end can leave a
    port's edge standing free."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    seen, gone = set(), []
    for v in bm.verts:
        if v.index in seen:
            continue
        comp, stack = [], [v]
        seen.add(v.index)
        while stack:
            u = stack.pop()
            comp.append(u)
            for e in u.link_edges:
                w = e.other_vert(u)
                if w.index not in seen:
                    seen.add(w.index)
                    stack.append(w)
        faces = {f for u in comp for f in u.link_faces}
        if abs(sum(f.calc_area() * f.normal.dot(f.verts[0].co) for f in faces) / 3) < most:
            gone += comp
    bmesh.ops.delete(bm, geom=gone, context="VERTS")
    bm.to_mesh(obj.data)
    bm.free()


def quarter(n=8):
    """(across, up) on a quarter round of radius 1, from its side to its top."""
    return [(1 - math.sin(math.pi / 2 * i / n), 1 - math.cos(math.pi / 2 * i / n)) for i in range(n + 1)]


def cylinder(cx, cy, r, z0, z1):
    return prism(circle(r, cx, cy), z0, z1)


def keepout_cone(cx, cy, z0, r0, half_angle, z1):
    """Frustum from radius r0 at z0 opening outward (-z) at half_angle to z1."""
    r1 = r0 + (z0 - z1) * math.tan(math.radians(half_angle))
    return loft([[(x, y, z0) for x, y in circle(r0, cx, cy)], [(x, y, z1) for x, y in circle(r1, cx, cy)]])


# Case ------------------------------------------------------------------------

# Module constants as written; a style may override any of them, so each build starts from these.
CONSTANTS = {k: v for k, v in globals().items() if k.isupper()}


def build(name="17e", style="case", **knobs):
    """Every solid this phone, style and knob overrides make, as objects in the
    `case` collection: `part`, and `plate` / `slider` where the knobs make them."""
    global SCRATCH
    base = styles()[style]["knobs"]
    globals().update({**CONSTANTS, **KNOBS, **base, **knobs})
    p = phone(name)
    W, L, T = p["W"], p["L"], p["T"]

    names = {b["name"] for b in p["buttons"]}
    KEYS = tuple(k for k in globals()["KEYS"] if k in names)
    CLOSED = tuple(k for k in globals()["CLOSED"] if k in names)
    assert BACK <= p["max_back"]
    assert WEDGE or CLEAR + WALL <= 1.8   # a wedge case gives up the dock fit for thicker walls
    assert CLEAR <= CLEAR_CORNER < CLEAR + WALL - 0.8, "corner wall under 0.8"
    assert WEDGE or CLEAR < LIP < 1.05
    assert WEDGE or 0 <= LIP_CORNER < CLEAR, "a corner lip past the clearance blocks the phone"
    assert BUTTONS in ("windows", "slot", "notch")
    assert WALLS in ("full", "sides", "corners") and MAGSAFE in (None, "ring", "open")
    assert not set(KEYS) & set(CLOSED)
    assert not (KEYS and WALLS == "corners"), "corner walls leave no wall for a key"
    assert not PLATE or BACK_BAND, "the plate sits in a banded back"
    assert not MAGSAFE or BACK_BAND is None, "magnets and the charger hole need the full back round them"
    assert not RIBS or (BACK_BAND is None and not MAGSAFE), "ribs pocket the full back, magnets need it solid"
    assert not RIBS or BACK - RIBS >= MIN_GAP, "back between the ribs under the glass gap"
    assert RIB_SIDE in ("out", "in")
    assert PORT in ("split", "merged", "notch")
    assert not VENT or (RIBS and RIB_SIDE == "in"), "vents run out of the inner channels"
    assert not (SLIDER and MAGSAFE), "slider rails reach y -52, a charger's top edge is at -45"
    assert not (SLIDER and p["plateau"] == "full"), "the slider can't cover a full-width plateau"
    assert not CIG or CIG_Y - CIG_LEN / 2 > -L, "cigarette clip runs off the bottom"
    assert not MONEY or (BACK_BAND is None and not MAGSAFE and not LEATHER and not RIBS), \
        "the money clip needs the full plain back as its other leaf"
    assert not (FLIP and WALLS == "corners"), "the knuckles stand on the left wall"
    assert not LEATHER or (not RIBS and WALLS == "full" and not BUMPER and not MAGSAFE), \
        "the skin needs the whole outside, plain"
    assert not LEATHER or BACK - LEATHER >= 1.2, "core back under 1.2"
    assert RING or (BACK_BAND is not None and not SLIDER and not LEATHER), "only a banded back leaves the camera open"

    SCRATCH = bpy.data.collections.new("case-scratch")
    bpy.context.scene.collection.children.link(SCRATCH)

    OUT = CLEAR + WALL
    ring = ph.plan_outline(p["corner"], W, L)
    outer = offset(ring, -OUT)

    def eased(corner, straight, ends=False):
        """Outline `straight` in from the phone along the straights and `corner` in round
        the corner arcs, eased over LIP_FALL. With `ends`, across both ends as well."""
        ax, ay = max(x for x, _ in p["corner"]), max(-y for _, y in p["corner"])
        dense = []
        for i, (bx, by) in enumerate(ring):
            x0, y0 = ring[i - 1]
            n = max(1, math.ceil(math.hypot(bx - x0, by - y0)))
            dense += [(x0 + (bx - x0) * k / n, y0 + (by - y0) * k / n) for k in range(1, n + 1)]
        out = []
        for (x, y), a, b in zip(dense, ph.offset_ring(dense, corner), ph.offset_ring(dense, straight)):
            # mm along a straight past the arc's end
            past = min(-y, L + y) - ay
            if not ends:
                past = max(past, min(x, W - x) - ax)
            t = (1 - math.cos(math.pi * min(1.0, max(0.0, past / LIP_FALL)))) / 2
            out.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])))
        return out

    def rim(flare):
        """Front opening. Corner walls stand free of each other and hinge at the back,
        so they keep LIP all round."""
        return eased((LIP if WALLS == "corners" else LIP_CORNER) - flare, LIP - flare, ends=True)

    inner = eased(-CLEAR_CORNER, -CLEAR)

    Z_BACK = -T
    Z_CASE_BACK = Z_BACK - BACK
    Z_LENS = Z_BACK - p["lens_z"]
    Z_RING = min(Z_LENS - GLASS_GAP, Z_CASE_BACK)   # a lens under the back's own gap needs no ring

    def body(z0, z1, back=EDGE_BACK, top=EDGE_FRONT, out=OUT):
        """Outer shape from z0 (back) to z1 (front), out past the phone outline, both edges rounded."""
        rings = [(z0 + back[1] * v, back[0] * a) for a, v in quarter()]
        rings += [(z1 - top * v, top * a) for a, v in quarter()[::-1]]
        rings = [r for i, r in enumerate(rings) if not i or r != rings[i - 1]]
        return loft([[(x, y, z) for x, y in bumped(offset(ring, -out + d))] for z, d in rings])

    def bumped(pts):
        """BUMPER mm pushed out along the normal round each corner, a cosine fade to the sides."""
        if not BUMPER:
            return pts
        out = []
        for i, (x, y) in enumerate(pts):
            (ax, ay), (bx, by) = pts[i - 1], pts[(i + 1) % len(pts)]
            m = math.hypot(bx - ax, by - ay)
            dc = min(math.hypot(x - cx, y - cy) for cx, cy in ((0, 0), (W, 0), (0, -L), (W, -L)))
            t = min(1.0, max(0.0, (dc - BUMP_R) / BUMP_FALL))
            k = BUMPER * 0.5 * (1 + math.cos(math.pi * t)) / m
            out.append((x + k * (by - ay), y - k * (bx - ax)))   # outward for a counterclockwise ring
        return out

    if LEATHER:
        # Core under a glued skin: the outside with the skin on is as wide as the bottom
        # wall allows and as thick as BACK; a full-size band at the rim top covers its edge.
        out_l = min(OUT + LEATHER, 1.8 - 1e-6)
        part = body(Z_CASE_BACK + LEATHER, PROUD, (EDGE_BACK[0] + out_l - OUT - LEATHER, EDGE_BACK[1] - LEATHER),
                    out=out_l - LEATHER)
        part += body(Z_CASE_BACK, PROUD, out=out_l) & span(-10, W + 10, 10, -L - 10, PROUD - LEATHER_BAND, PROUD + 1)
    else:
        part = body(Z_CASE_BACK, PROUD)
    if p["edge"]:
        # Inner wall on the phone's own edge profile, CLEAR off it, from the back face to
        # where the front roll is HUG_LIP in, then straight up to the rim.
        front, back = ([(x, z) for x, z in sorted(h, key=lambda q: q[1])] for h in p["edge"])
        mid = -T / 2

        def inset(z):
            half = front if z >= mid else back
            zs = [q[1] * (T / 2) / half[-1][1] for q in half]
            return float(np.interp(abs(z - mid), zs, [q[0] for q in half]))

        def wall(s):
            return eased(s - CLEAR_CORNER, s - CLEAR)

        levels = [Z_BACK + (mid - Z_BACK) * k / 12 for k in range(12)] + [mid + (0 - mid) * k / 12 for k in range(13)]
        rings = [(wall(inset(z)), z) for z in levels if z < mid or inset(z) - CLEAR < HUG_LIP]
        rings += [(wall(HUG_LIP + CLEAR), z) for z in (rings[-1][1] + 0.05, PROUD - RIM_FLARE)]
        rings += [(wall(HUG_LIP + CLEAR - RIM_FLARE), PROUD + 0.01)]
        rings[0] = (rings[0][0], Z_BACK - 0.01)
        part -= loft([[(x, y, z) for x, y in r] for r, z in rings])
    elif WEDGE:
        pinch = eased(WEDGE - CLEAR_CORNER, WEDGE - CLEAR)
        part -= loft([[(x, y, z) for x, y in r] for r, z in
                      ((inner, Z_BACK), (pinch, 0.0), (pinch, PROUD - RIM_FLARE),
                       (eased(WEDGE - CLEAR_CORNER - RIM_FLARE, WEDGE - CLEAR - RIM_FLARE), PROUD + 0.01))])
    else:
        part -= prism(inner, Z_BACK, 0.0)
        part -= loft([[(x, y, z) for x, y in r] for r, z in
                      ((rim(0), -0.01), (rim(0), PROUD - RIM_FLARE), (rim(RIM_FLARE), PROUD + 0.01))])

    def edge_port(w, h, cx, cz, top, shape=slot):
        """Opening w along x, h along z through the top or bottom wall, with the
        45 deg outside chamfer ADG 5.2.3.1 asks of speaker and mic openings."""
        y_out = OUT if top else -(L + OUT)
        inward = -1 if top else 1
        ch = WALL - PORT_LAND + 1

        def at(poly, t):
            return [(cx + u, y_out - inward + inward * t, cz + v) for u, v in poly]
        hole = loft([at(shape(w, h), 0), at(shape(w, h), WALL + CLEAR + 2)])
        return hole + loft([at(shape(w + 2 * ch, h + 2 * ch), 0), at(shape(w, h), ch)])

    def side_box(side, d0, d1, y0, y1, z0, z1):
        if side == "right":
            return span(W + d0, W + d1, y0, y1, z0, z1)
        return span(-d0, -d1, y0, y1, z0, z1)

    def side_loft(side, cy, cz, rings):
        """Loft through a side wall: rings of (d out from the phone outline, (y, z) offsets)."""
        return loft([[(W + d if side == "right" else -d, cy + u, cz + v) for u, v in r] for d, r in rings])

    def side_pill(side, cy, cz, w, h, d0, d1):
        """Obround pill along y from d0 to d1, its sides at 45 deg, h across at d1."""
        grow_ = abs(d1 - d0)
        return side_loft(side, cy, cz, [(d0 - 0.01 * (d1 - d0) / grow_, slot(w + 2 * grow_, h + 2 * grow_)),
                                        (d0, slot(w + 2 * grow_, h + 2 * grow_)), (d1, slot(w, h))])

    def notch(u0, u1, z0):
        """(u, z) outline of a wall opening u0..u1 from z0 up through the rim, its rim corners rounded."""
        rt = WALL_END_TOP
        q = [(math.cos(t), math.sin(t)) for t in np.linspace(0, math.pi / 2, 9)]
        left = [(u0 - rt, PROUD + 5)] + [(u0 - rt + rt * c, PROUD - rt + rt * s) for c, s in q[::-1]] + [(u0, z0)]
        return left + [(u0 + u1 - u, z) for u, z in left[::-1]]

    def scoop(along, lo, hi, z0, wall):
        """Solid that thins the wall round a notch lo..hi (x for along 0, y for along 1) with its
        bottom at z0, on the wall `wall(x, y)` picks: NOTCH_THIN left at the notch, full WALL
        NOTCH_RAMP away and NOTCH_DROP below, eased, and following the outline round a corner."""
        dense = []
        for i, (bx, by) in enumerate(ring):
            ax_, ay_ = ring[i - 1]
            n = max(1, math.ceil(math.hypot(bx - ax_, by - ay_)))
            dense += [(ax_ + (bx - ax_) * k / n, ay_ + (by - ay_) * k / n) for k in range(1, n + 1)]
        # full stands 0.01 off the outside, so the cut shares no face with the wall
        thin, full = ph.offset_ring(dense, -CLEAR - NOTCH_THIN), bumped(ph.offset_ring(dense, -OUT - 0.01))

        def ease(v):
            return (1 - math.cos(math.pi * v)) / 2

        def at(k):
            out = []
            for q, a, b in zip(dense, thin, full):
                t = min(1.0, max(lo - q[along], q[along] - hi, 0.0) / NOTCH_RAMP) if wall(*q) else 1.0
                e = 1 - (1 - ease(t)) * (1 - ease(k))
                out.append((a[0] + e * (b[0] - a[0]), a[1] + e * (b[1] - a[1])))
            return out
        n = 8
        levels = [(z0 - NOTCH_DROP * k / n, at(k / n)) for k in range(n, -1, -1)] + [(PROUD + 2, at(0))]
        keep = loft([[(x, y, z) for x, y in r] for z, r in levels])
        u0, u1, far = lo - NOTCH_RAMP - 1, hi + NOTCH_RAMP + 1, OUT + 2
        mid = (lo + hi) / 2
        if along == 0:
            box_ = span(u0, u1, -L - far, -L + 5, z0 - NOTCH_DROP + 0.005, PROUD + 1) if wall(mid, -L) else \
                span(u0, u1, far, -5, z0 - NOTCH_DROP + 0.005, PROUD + 1)
        else:
            box_ = span(W + far, W - 5, u0, u1, z0 - NOTCH_DROP + 0.005, PROUD + 1) if wall(W, mid) else \
                span(-far, 5, u0, u1, z0 - NOTCH_DROP + 0.005, PROUD + 1)
        return box_ - keep

    # USB-C connector keepout, grown by CLEAR.
    ux, uz, kw, kh = p["usb"]
    sd, sz, groups = p["speakers"]
    if PORT in ("merged", "notch"):
        # One opening along the bottom from speaker to speaker, chamfered outside, the
        # USB-C part grown by USB_BOOT for a cable boot.
        uw, uh = kw + 2 * (CLEAR + USB_BOOT[0]), kh + 2 * (CLEAR + USB_BOOT[1])
        x0 = min([g[0] for g in groups] + [ux - uw / 2 + PORT_OFFSET]) - PORT_OFFSET
        x1 = max([g[1] for g in groups] + [ux + uw / 2 - PORT_OFFSET]) + PORT_OFFSET
        if PORT == "notch":
            # The bottom wall open from the port up through the rim, no bar over it. The
            # openings stop at the speaker and USB-C keepouts, unchamfered, and the wall thins round them.
            a = OUT + 2
            for w, h, cx, cz, shape in ((x1 - x0, sd + 2 * PORT_OFFSET, (x0 + x1) / 2, sz, slot(x1 - x0, sd + 2 * PORT_OFFSET)),
                                        (uw, uh, ux, uz, rounded(uw, uh, 1.0))):
                part -= loft([[(cx + u, -L + t, cz + v) for u, v in shape] for t in (-a, a)])
            part -= loft([[(u, y, z) for u, z in notch(x0, x1, sz)] for y in (-L + LIP + 1, -L - OUT - 2)])
            part -= scoop(0, x0, x1, sz - sd / 2 - PORT_OFFSET, lambda x, y: y < -L / 2)
        else:
            part -= edge_port(x1 - x0, sd + 2 * PORT_OFFSET, (x0 + x1) / 2, sz, top=False)
            part -= edge_port(uw, uh, ux, uz, top=False)
    else:
        a = WALL + CLEAR + 2
        part -= loft([[(ux + u, -L + t, uz + v) for u, v in slot(kw + 2 * CLEAR, kh + 2 * CLEAR)] for t in (-a, a)])

        # Speaker / mic ports: one opening per group.
        for x0, x1 in groups:
            part -= edge_port(x1 - x0 + 2 * PORT_OFFSET, sd + 2 * PORT_OFFSET, (x0 + x1) / 2, sz, top=False)

    # Receiver: a dip in the top rim, flat over the slot and easing back up to the rim top.
    rw, rz = p["receiver"]
    rec_z0 = rz[1] - RECEIVER_CLEAR
    half_w, n = rw / 2 + RECEIVER_CLEAR, 12
    ease = [(half_w + RECEIVER_BLEND * i / n,
             rec_z0 + (PROUD + 0.02 - rec_z0) * (1 - math.cos(math.pi * i / n)) / 2) for i in range(n + 1)]
    X = half_w + RECEIVER_BLEND + 1
    dip = ([(-X, PROUD + 2), (-X, PROUD + 0.02)] + [(-u, z) for u, z in ease[::-1]]
           + ease + [(X, PROUD + 0.02), (X, PROUD + 2)])
    part -= loft([[(W / 2 + u, y, z) for u, z in dip] for y in (OUT + 1, -LIP - CLEAR - 2)])

    # Buttons: windows, slot, keys, closed.
    bw, zc = p["bx"]
    half = -BUTTON_RAIL - zc
    thru = OUT + 2
    windows = [(b["side"], b["center_y"] + b["length"] / 2, b["center_y"] - b["length"] / 2)
               for b in p["buttons"] if b["name"] not in KEYS + CLOSED]
    if BUTTONS in ("slot", "notch"):
        windows = [(side, max(t for s_, t, _ in windows if s_ == side),
                    min(b for s_, _, b in windows if s_ == side))
                   for side in sorted({s_ for s_, _, _ in windows})]
    for side, top, bot in windows:
        x0, x1 = (W - thru, W + thru) if side == "right" else (thru, -thru)
        length = top - bot + 2 * BUTTON_MARGIN
        part -= loft([[(x, (top + bot) / 2 + u, zc + v) for u, v in slot(length, 2 * half)] for x in (x0, x1)])
        if BUTTONS == "notch":
            u0 = bot - BUTTON_MARGIN
            part -= loft([[(x, u, z) for u, z in notch(u0, u0 + length, zc)][::1 if side == "right" else -1] for x in (x0, x1)])
            part -= scoop(1, u0, u0 + length, zc - half, (lambda x, y: x > W / 2) if side == "right" else (lambda x, y: x < W / 2))
    def nearest(b, u):
        """(gap, neighbour) to the next button on b's side, up (u 1) or down (u -1)."""
        cy, bl = b["center_y"], b["length"]
        near = [(u * (o["center_y"] - cy) - (o["length"] + bl) / 2, o) for o in p["buttons"]
                if o["side"] == b["side"] and o is not b and u * (o["center_y"] - cy) > 0]
        return min(near, key=lambda g: g[0]) if near else (99, None)

    # A key hinges toward the larger gap to the next button on its side.
    hinge_u = {b["name"]: 1 if nearest(b, 1)[0] >= nearest(b, -1)[0] else -1
               for b in p["buttons"] if b["name"] in KEYS}
    for b in p["buttons"]:
        if b["name"] not in KEYS + CLOSED:
            continue
        side, cy, bl = b["side"], b["center_y"], b["length"]
        relief = b["protrusion"] + KEY_GAP
        if b["name"] in CLOSED:
            part -= side_box(side, 0, relief, cy + bl / 2 + 0.5, cy - bl / 2 - 0.5, zc - bw / 2 - 0.3, zc + bw / 2 + 0.3)
            continue
        # The hinge stops KEY_RIB short of the neighbour's cuts: its free-end slot or window,
        # or half the gap when the neighbour's hinge runs into it too.
        u = hinge_u[b["name"]]
        gap, o = nearest(b, u)
        if o is None:
            room = gap
        elif o["name"] in hinge_u and hinge_u[o["name"]] == -u:
            room = (gap - KEY_RIB) / 2
        elif o["name"] in hinge_u:
            room = gap - BUTTON_MARGIN - KEY_SLOT - KEY_RIB
        else:
            room = gap - BUTTON_MARGIN - KEY_RIB
        hinge = min(KEY_HINGE, room - BUTTON_MARGIN)
        free, root = cy - u * (bl / 2 + BUTTON_MARGIN), cy + u * (bl / 2 + BUTTON_MARGIN + hinge)
        part -= side_box(side, 0, relief, free, root, zc - bw / 2 - 0.3, zc + bw / 2 + 0.3)
        # The cut round the tab is an obround rounded at the free end, chamfered outside
        # like the ports, and stopped square at the root.
        th, c = half - KEY_SLOT / 2, KEY_CHAMFER
        far = root + u * (th + KEY_SLOT + c + 1)
        yc, lt = (free + far) / 2, abs(far - free)

        def obround(grow_):
            return slot(lt + 2 * grow_, 2 * th + 2 * grow_)  # noqa: B023 - called only inside this iteration
        outer = side_loft(side, yc, zc, [(-thru, obround(KEY_SLOT)), (OUT - c, obround(KEY_SLOT)),
                                         (OUT + 0.01, obround(KEY_SLOT + c + 0.01)), (thru, obround(KEY_SLOT + c + 0.01))])
        tab = side_loft(side, yc, zc, [(-thru - 1, obround(0)), (OUT - c, obround(0)),
                                       (OUT + 0.01, obround(-c - 0.01)), (thru + 1, obround(-c - 0.01))])
        part -= (outer - tab) & side_box(side, -thru, thru, free - u * (KEY_SLOT + c + 1), root,
                                         zc - half - 2, zc + half + 2)
        nub = min(KEY_NUB_L, bl - 1.0) / 2
        part += side_pill(side, cy, zc, 2 * nub - 2 * KEY_NUB, 2.0 - 2 * KEY_NUB, relief + 0.01, relief - KEY_NUB)
        part += side_pill(side, cy, zc, 2 * nub, KEY_RIDGE_W, OUT - 0.01, OUT + KEY_RIDGE)

    # Wall styles: each opening's ends round into the back and over the rim top.
    def wall_cut(length):
        """(u, z) outline of the opening in a wall `length` long, CORNER_L kept at each end."""
        u0, rt, rb = CORNER_L, WALL_END_TOP, WALL_END_R
        q = [(math.cos(t), math.sin(t)) for t in np.linspace(0, math.pi / 2, 9)]
        left = ([(u0 - rt, PROUD + 5)] + [(u0 - rt + rt * c, PROUD - rt + rt * s) for c, s in q[::-1]]
                + [(u0 + rb - rb * s, Z_BACK + rb - rb * c) for c, s in q])
        return left + [(length - u, z) for u, z in left[::-1]]
    if WALLS in ("sides", "corners"):
        for y0, y1 in ((5, -LIP - 1), (-L + LIP + 1, -L - 5)):
            part -= loft([[(u, y, z) for u, z in wall_cut(W)] for y in (y0, y1)])
    if WALLS == "corners":
        for x0, x1 in ((-5, LIP + 1), (W - LIP - 1, W + 5)):
            part -= loft([[(x, -u, z) for u, z in wall_cut(L)] for x in (x0, x1)])

    # Rear camera: the opening follows the plateau's drawn outline CAM_GAP off, or with no
    # plateau hugs the lenses. It stays CAM_INSET inside the phone's outline.
    feats = p["lenses"] + [f for f in [p["flash"]] if f] + p["others"]
    xs = [v for cx, _, d in feats for v in (cx - d / 2, cx + d / 2)]
    ys = [v for _, cy, d in feats for v in (cy - d / 2, cy + d / 2)]
    if isinstance(p["plateau"], tuple):
        xs += p["plateau"][:2]
        ys += p["plateau"][2:]
    cam_w = max(xs) - min(xs) + 2 * FEATURE_MARGIN
    cam_l = max(ys) - min(ys) + 2 * FEATURE_MARGIN
    cam_x, cam_y = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    Z_FLASH = Z_BACK - p["flash_z"]
    fi_a, fi_d = p["flash_inner"]
    fo_a, fo_d, fo_tr = p["flash_outer"]
    z_tr = Z_FLASH - fo_tr
    lc_a, lc_d = p["lens_cone"]

    def flash_r(z):
        return fo_d / 2 + CLEAR + (z_tr - z) * math.tan(math.radians(fo_a / 2))

    def lens_r(z):
        return lc_d / 2 + CLEAR + (Z_LENS - z) * math.tan(math.radians(lc_a / 2))

    def cone_edges(z):
        """(x, y, r) of every light cone at depth z."""
        out = [(lx, ly, lens_r(z)) for lx, ly, _ in p["lenses"]]
        if p["flash"]:
            out.append((p["flash"][0], p["flash"][1], flash_r(z)))
        return out

    if p["plateau"]:
        edge = p["plateau_edge"]
        if p["plateau"] == "full":
            # the phone's own outline down to the top lens row, the drawn lower edge below it
            top = Polygon(ring) & box(-1, max(cy for _, cy, _ in p["lenses"]), W + 1, 1)
            edge = list(edge) + list(top.exterior.coords)
        elif not edge:   # a pill on the older sheets: round ends
            x0, x1, y0, y1 = p["plateau"]
            edge = rounded(x1 - x0, y1 - y0, min(x1 - x0, y1 - y0) / 2, (x0 + x1) / 2, (y0 + y1) / 2)
        opening = list(Polygon(hull(list(edge))).buffer(CAM_GAP, quad_segs=32).exterior.coords)[:-1]
    else:
        opening = hull([q for cx, cy, d in p["lenses"] for q in circle(d / 2 + FEATURE_MARGIN, cx, cy)])
    if BACK - p["lens_z"] < MIN_GAP:
        # the ring has to stand: open it out to the lens cones at its top, or they cut it away
        opening = Polygon(hull([q for lx, ly, _ in p["lenses"]
                                for q in circle(lens_r(Z_RING) + FEATURE_MARGIN, lx, ly)] + list(opening)))
    opening = (Polygon(opening) & Polygon(offset(ring, CAM_INSET))).buffer(-2).buffer(2)
    # Flash and mic outside it get their own flush hole in the back.
    loose = [f for f in feats[len(p["lenses"]):] if not opening.contains(Point(f[:2]))]
    loose = Polygon(hull([q for cx, cy, d in loose for q in circle(d / 2 + FEATURE_MARGIN, cx, cy)])) if loose else None
    if loose and p["plateau"] and loose.intersects(opening):   # a flash against the plateau (16, 17): one opening, its neck filleted
        opening, loose = (opening | loose).buffer(NECK_FILLET).buffer(-NECK_FILLET), None
    opening = resample(opening)

    def through(pts, z):
        """Cut through the back from the phone side, its outside edge at z rounded out by FLARE."""
        prof = [(Z_BACK + 1, 0)] + [(z + FLARE - FLARE * s, FLARE - FLARE * c) for c, s in
                                    ((math.cos(t), math.sin(t)) for t in np.linspace(0, math.pi / 2, 9))]
        return loft([[(x, y, zz) for x, y in grow(pts, g)] for zz, g in prof + [(z - 1, FLARE)]])

    h = Z_CASE_BACK - Z_RING
    foot = RING_W + h   # ring footprint past the opening

    slider = None
    if SLIDER:
        z_sl = Z_RING - SL_T
        z_lip = z_sl - SL_CLR - RAIL_LIP_T
        sl_top = cam_y + cam_l / 2 + RING_W
        sl_l = cam_l + 2 * RING_W
        open_top = min(cy - r for _, cy, r in cone_edges(z_sl)) - 0.5
        lip_x0 = min(cx - r for cx, _, r in cone_edges(z_lip)) - 0.5
        lip_x1 = max(cx + r for cx, _, r in cone_edges(z_lip)) + 0.5
        sl_x0 = min(cam_x - cam_w / 2 - RING_W, lip_x0 - RAIL_LIP + SL_CLR)
        sl_x1 = max(cam_x + cam_w / 2 + RING_W, lip_x1 + RAIL_LIP - SL_CLR)
        assert sl_x1 + SL_CLR + RAIL_W <= W + OUT, "right rail falls off the case"
        rail_bot = open_top - sl_l - 1.0
        rails = span(sl_x0 - SL_CLR - RAIL_W, sl_x1 + SL_CLR + RAIL_W, sl_top + 1.5, rail_bot,
                     Z_RING, Z_CASE_BACK + 0.5)
        for web0, web1, lip0 in ((sl_x0 - SL_CLR - RAIL_W, sl_x0 - SL_CLR, sl_x0 + RAIL_LIP),
                                 (sl_x1 + SL_CLR + RAIL_W, sl_x1 + SL_CLR, sl_x1 - RAIL_LIP)):
            rails += span(web0, web1, sl_top + 1.5, rail_bot, z_lip, Z_RING + 0.01)
            rails += span(web0, lip0, sl_top + 1.5, rail_bot, z_lip, z_lip + RAIL_LIP_T)
            rails += span(web0, lip0, sl_top + 1.5, sl_top + 0.2, z_lip, Z_RING)
        slider = span(sl_x0, sl_x1, sl_top, sl_top - sl_l, z_sl, Z_RING - 0.05)
        slider += span(sl_x0 + 3, sl_x1 - 3, sl_top - sl_l + 1.0, sl_top - sl_l + 2.0, z_sl - 0.6, z_sl + 0.01)

    # Banded back: what stays is the band, the camera island swept out to the top and
    # nearer side, a slider's spine; every inside
    # corner filleted at BAND_FILLET so each opening is one smooth curve.
    holes = []
    if BACK_BAND is not None:
        keep = box(-50, -L - 50, W + 50, 50) - Polygon(offset(ring, BACK_BAND))
        if RING:
            island = Polygon(grow(opening, foot + ISLAND_W))
            side = -W if island.centroid.x < W / 2 else W
            for dx, dy in ((0, L), (side, 0)):
                keep |= (island | translate(island, dx, dy)).convex_hull
        if SLIDER:
            spine_bot = rail_bot - SPINE_W
            keep |= box(-50, spine_bot, W + 50, 50)
        keep = keep.buffer(BAND_FILLET).buffer(-BAND_FILLET)
        cut = Polygon(offset(ring, BACK_BAND)) - keep
        holes = [resample(g) for g in getattr(cut, "geoms", [cut]) if g.area > 1]
        assert all(not g.interiors for g in getattr(cut, "geoms", [cut])), "band opening with an island inside"
        for pts in holes:
            part -= through(pts, Z_CASE_BACK + (LEATHER or 0))
            if PLATE:
                part -= prism(grow(pts, PLATE_LEDGE), Z_BACK - PLATE_T, Z_BACK)

    # Ring round the opening, as high as the lens needs: a flat top RING_W wide, its
    # outside a round of its own height.
    if RING and h > 0.05:
        prof = [(Z_BACK, foot)] + [(Z_CASE_BACK - h * (1 - a), RING_W + h * (1 - v)) for a, v in quarter()]
        part += loft([[(x, y, z) for x, y in grow(opening, d)] for z, d in prof]) & body(Z_RING, PROUD)
    if LEATHER:
        # Collar flush with the skin round each opening, so no skin edge meets a lens.
        collar = prism(grow(opening, foot + RING_W), Z_CASE_BACK, Z_BACK)
        if loose:
            collar += prism(grow(resample(loose), WINDOW_FLARE + RING_W), Z_CASE_BACK, Z_BACK)
        part += collar & body(Z_CASE_BACK, PROUD, out=out_l)
    if SLIDER:
        part += rails & prism(outer, z_lip - 1, 0)
    def chamfered(pts, z):
        """Straight cut through the back, opening WINDOW_FLARE wider at its outside edge z."""
        return loft([[(x, y, zz) for x, y in grow(pts, g)] for zz, g in
                     ((Z_BACK + 1, 0), (z + WINDOW_FLARE, 0), (z - 0.01, WINDOW_FLARE + 0.01))])
    window = chamfered(opening, Z_RING)
    if loose:
        window += chamfered(resample(loose), Z_CASE_BACK)
    part -= window

    # Light cones past the window edge, grown by CLEAR (ADG 5.7.1).
    Z_OUT = Z_RING - 6
    keepout = None
    cones = [keepout_cone(lx, ly, Z_LENS, lc_d / 2 + CLEAR, lc_a / 2, Z_OUT) for lx, ly, _ in p["lenses"]]
    if p["flash"]:
        fx, fy, _ = p["flash"]
        cones += [keepout_cone(fx, fy, Z_FLASH, fi_d / 2 + CLEAR, fi_a / 2, z_tr),
                  keepout_cone(fx, fy, z_tr, fo_d / 2 + CLEAR, fo_a / 2, Z_OUT)]
    for c in cones:
        keepout = c if keepout is None else keepout + c
    part -= keepout

    # MagSafe (ADG 42.1).
    mx, my = p["magsafe"]
    if MAGSAFE == "ring":
        z0, z1 = Z_CASE_BACK + MS_FLOOR, Z_BACK
        assert z1 - z0 >= MS_T + 0.5, "magnet ends up past 0.55 from the device"
        part -= cylinder(mx, my, 54.10 / 2 + MS_CLR, z0, z1) - cylinder(mx, my, 46.00 / 2 - MS_CLR, z0, z1)
        part -= span(mx - 3 - MS_CLR, mx + 3 + MS_CLR, my - 31.18 + MS_CLR, my - 50.49 - MS_CLR, z0, z1)
    elif MAGSAFE == "open":
        part -= cylinder(mx, my, MS_OPEN_D / 2, Z_BACK - BACK - 1, Z_BACK + BACK + 1)

    # Ribs, RIB_SIDE "out": pockets in the outside of the back leave BACK - RIBS between
    # the ribs; the ribs and the rim keep BACK, so the case still rests at BACK off the table.
    # RIB_SIDE "in": lengthwise channels on the phone side, the outside stays flat. The phone
    # rests on the ribs; each channel runs out into the camera window.
    if RIBS and RIB_SIDE == "in":
        z0 = Z_BACK - RIBS
        n = max(1, round((W - RIB_W) / RIB_PITCH))
        chan = prism(offset(ring, RIB_W), z0, Z_BACK + 0.01)
        for i in range(1, n):
            c0 = RIB_W + i * (W - RIB_W) / n
            chan -= span(c0 - RIB_W, c0, 10, -L - 10, z0 - 1, Z_BACK + 1)
        part -= chan
        if VENT:
            # Channels clear of the corner bumps run out through the bottom wall; one under a
            # merged port opens up into it.
            for i in range(n):
                a = max(RIB_W + i * (W - RIB_W) / n, BUMP_R + BUMP_FALL)
                b = min(RIB_W + (i + 1) * (W - RIB_W) / n - RIB_W, W - BUMP_R - BUMP_FALL)
                if b - a < 3:
                    continue
                top = Z_BACK
                if PORT in ("merged", "notch") and a < ux + uw / 2 and b > ux - uw / 2:
                    top = uz - uh / 2 + 0.05
                part -= span(a, b, -L + 1, -L - OUT - 2, z0, top)
    elif RIBS:
        keep = prism(offset(ring, -1), Z_CASE_BACK - 1, Z_CASE_BACK + RIBS) - prism(offset(ring, RIB_W), Z_CASE_BACK - 1, Z_CASE_BACK + RIBS)
        keep += prism(grow(opening, foot + RIB_W), Z_CASE_BACK - 1, Z_CASE_BACK + RIBS)
        if loose:
            keep += prism(grow(resample(loose), WINDOW_FLARE + RIB_W), Z_CASE_BACK - 1, Z_CASE_BACK + RIBS)
        # Pitch stretched so each side divides evenly: the end ribs land on the rim, no sliver cells.
        for size, along_x in ((W, True), (L, False)):
            n = max(1, round((size - RIB_W) / RIB_PITCH))
            for i in range(1, n):
                c = RIB_W / 2 + i * (size - RIB_W) / n
                keep += (span(c - RIB_W / 2, c + RIB_W / 2, 10, -L - 10, Z_CASE_BACK - 1, Z_CASE_BACK + RIBS) if along_x
                         else span(-10, W + 10, -c + RIB_W / 2, -c - RIB_W / 2, Z_CASE_BACK - 1, Z_CASE_BACK + RIBS))
        part -= prism(offset(ring, RIB_W), Z_CASE_BACK - 1, Z_CASE_BACK + RIBS) - keep

    # Cigarette clip along the right edge of the back.
    if CIG:
        r_in = CIG_D / 2 + 0.2
        r_out = r_in + CIG_WALL
        ccx, ccz = W + OUT - r_out, Z_CASE_BACK - r_out

        def tube_y(r, length):
            return loft([[(ccx + u, CIG_Y + t, ccz + v) for u, v in circle(r)] for t in (length / 2, -length / 2)])
        tube = tube_y(r_out, CIG_LEN)
        tube += span(ccx - r_out * 0.8, W + OUT, CIG_Y + CIG_LEN / 2, CIG_Y - CIG_LEN / 2, ccz, Z_CASE_BACK + 0.5)
        tube -= tube_y(r_in, CIG_LEN + 2)
        tube -= span(ccx - CIG_SNAP * CIG_D / 2, ccx + CIG_SNAP * CIG_D / 2,
                     CIG_Y + CIG_LEN, CIG_Y - CIG_LEN, ccz - r_out - 1, ccz)
        part += tube & prism(outer, Z_CASE_BACK - 30, Z_CASE_BACK + 0.5)

    # Money clip: a U spring whose other leaf is the back, its bend MONEY_DROP under the
    # camera ring. Drawn in (u, s), u from the bend
    # toward the mouth, s out from the back face; the leaf swings down by tilt about the
    # bend centre until its tip sits MONEY_TIP off the back.
    if MONEY:
        r_in, a = MONEY_GAP / 2, math.radians(MONEY_LIP_ANGLE)
        r_out = r_in + MONEY_T
        MONEY_Y = min(y for _, y in opening) - foot - MONEY_DROP - r_out
        assert MONEY_Y - r_in - MONEY_NOTE > -L, "folded note runs off the bottom"
        tilt = math.atan2(r_in, MONEY_LEAF) - math.asin((MONEY_TIP - r_in) / math.hypot(MONEY_LEAF, r_in))

        def arc(r, a0, a1, n=SEG // 4):
            return [(r * math.cos(a0 + (a1 - a0) * i / n), r * math.sin(a0 + (a1 - a0) * i / n)) for i in range(n + 1)]
        end = (MONEY_LEAF + MONEY_LIP * math.cos(a), r_in + MONEY_LIP * math.sin(a))
        upper = (arc(r_out, math.pi + tilt, math.pi / 2)
                 + [(MONEY_LEAF - MONEY_T * math.tan(a / 2), r_out),
                    (end[0] - MONEY_T * math.sin(a), end[1] + MONEY_T * math.cos(a)), end, (MONEY_LEAF, r_in)]
                 + arc(r_in, math.pi / 2, math.pi + tilt))
        c, sn = math.cos(-tilt), math.sin(-tilt)
        upper = [(u * c - v * sn, u * sn + v * c + r_in) for u, v in upper]
        lower = arc(r_out, math.pi - 0.1, 1.5 * math.pi) + arc(r_in, 1.5 * math.pi, math.pi - 0.1)
        lower = [(u, v + r_in) for u, v in lower]

        def bar(pts):
            return loft([[(x, MONEY_Y - u, Z_CASE_BACK - v) for u, v in pts] for x in (W / 2 - MONEY_W / 2, W / 2 + MONEY_W / 2)])
        clip = bar(upper) + bar(lower)
        part += clip & prism(outer, Z_CASE_BACK - 30, Z_CASE_BACK + 0.5)

    # Flip cover hinge along the left edge, axis along y at the rim top.
    cover = None
    if FLIP:
        ax, az = -OUT - FLIP_R - FLIP_GAP, PROUD
        k_top = min(y for x, y in p["corner"] if x < 1e-3) - 1.0
        knuckles = [(k_top, k_top - FLIP_KNUCKLE), (-L - k_top + FLIP_KNUCKLE, -L - k_top)]
        for b in p["buttons"]:
            top, bot = b["center_y"] + b["length"] / 2 + BUTTON_MARGIN, b["center_y"] - b["length"] / 2 - BUTTON_MARGIN
            assert b["side"] != "left" or all(bot > y0 or top < y1 for y0, y1 in knuckles), "knuckle over a left button"

        def axle(r, y0, y1):
            return loft([[(ax + u, y, az + v) for u, v in circle(r)] for y in (y0, y1)])
        for y0, y1 in knuckles:
            k = axle(FLIP_R, y0, y1) + span(ax, -CLEAR - 0.3, y0, y1, az - FLIP_R, az)
            # The open cover lies on this shelf, x < ax, its face on az - FLIP_T.
            k += span(ax - FLIP_R - FLIP_GAP - FLIP_STOP, ax, y0, y1, az - FLIP_T - 1.5, az - FLIP_T)
            part += k
            part -= axle(FLIP_PIN / 2, y0 + 1, y1 - 1)
        b0, b1 = knuckles[0][1] - FLIP_GAP, knuckles[1][0] + FLIP_GAP
        cover = prism(offset(ring, -OUT), az, az + FLIP_T)
        cover += axle(FLIP_R, b0, b1) + span(ax, -OUT + 1, b0, b1, az, az + FLIP_T)
        for y0, y1 in knuckles:
            cover -= axle(FLIP_R + FLIP_GAP, y0 + FLIP_GAP, y1 - FLIP_GAP)
        cover -= axle((FLIP_PIN + FLIP_PIN_FREE) / 2, 10, -L - 10)

    if WALLS != "full":
        drop_slivers(part.obj)

    if COUPON:
        part &= span(W - COUPON, W + COUPON, -L + COUPON, -L - COUPON, Z_CASE_BACK - 30, PROUD + 30)

    plate = None
    if PLATE:
        for pts in holes:
            s = prism(grow(pts, PLATE_LEDGE - PLATE_CLR), Z_BACK - PLATE_T, Z_BACK)
            plate = s if plate is None else plate + s
        plate -= keepout

    col = bpy.data.collections.get("case") or bpy.data.collections.new("case")
    if col.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(col)
    made = {}
    for key, s in (("part", part), ("plate", plate), ("slider", slider), ("cover", cover)):
        if s is None:
            continue
        label = f"case-{name}-{style}" + ("" if key == "part" else f"-{key}")
        old = bpy.data.objects.get(label)
        if old:
            bpy.data.objects.remove(old)
        SCRATCH.objects.unlink(s.obj)
        col.objects.link(s.obj)
        s.obj.name = s.obj.data.name = label
        s.obj["phone"], s.obj["style"], s.obj["knobs"] = name, style, json.dumps({**base, **knobs})
        made[key] = s.obj
    for o in list(SCRATCH.objects):
        bpy.data.objects.remove(o)
    bpy.data.collections.remove(SCRATCH)
    for m in [m for m in bpy.data.meshes if not m.users]:
        bpy.data.meshes.remove(m)

    glass = {
        "front glass": [(x, y, 0.0) for x, y in offset(ring, 1.05)],
        "lens cover": [(lx + d / 2 * math.cos(t), ly + d / 2 * math.sin(t), Z_LENS)
                       for lx, ly, d in p["lenses"] for t in np.linspace(0, 2 * math.pi, 180, endpoint=False)],
        "back glass": [(x, y, Z_BACK) for x in np.linspace(5, W - 5, 30) for y in np.linspace(-5, 5 - L, 60)],
    }
    if not RING:
        del glass["lens cover"]   # an open camera leaves the lens to the phone's own bump
    if not COUPON:
        GLASS[made["part"].name] = glass
    for n in p["notes"]:
        print(f"{name}: {n}")
    return made


# Checks ----------------------------------------------------------------------

def solid_check(obj):
    """(volume mm3, non-manifold edges, loose parts) of a mesh object."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bad = sum(not e.is_manifold for e in bm.edges)
    seen, parts = set(), 0
    for v in bm.verts:
        if v.index in seen:
            continue
        parts += 1
        stack = [v]
        seen.add(v.index)
        while stack:
            for e in stack.pop().link_edges:
                for u in e.verts:
                    if u.index not in seen:
                        seen.add(u.index)
                        stack.append(u)
    vol = bm.calc_volume(signed=True)
    bm.free()
    return vol, bad, parts


def glass_gap(obj, pts):
    """ADG 5.1.1: a flat surface touches the case on a supporting plane, so the gap
    is each glass point's distance to the nearest one, the least over the points.
    Hull facet normals give the planes; each plane's offset is the support over every
    vertex, so an inexact facet still yields a real tangent plane."""
    co = np.array([v.co for v in obj.data.vertices])
    bm = bmesh.new()
    for v in co:
        bm.verts.new(v)
    bmesh.ops.convex_hull(bm, input=bm.verts)
    bm.normal_update()
    n = np.array([f.normal for f in bm.faces if f.calc_area() > 1e-9])
    bm.free()
    n = np.vstack([n, -n])
    d = (co @ n.T).max(axis=0)
    return float((d - np.array(pts) @ n.T).min())


def check(obj, glass=True):
    """True when the mesh is closed, one piece, and every glass point stands at least
    MIN_GAP off any flat surface the case rests on."""
    vol, bad, parts = solid_check(obj)
    line = f"{obj.name}: {vol / 1000:.2f} cm3, {bad} open edges, {parts} solid{'s' * (parts != 1)}"
    ok = bad == 0 and parts == 1 and vol > 0
    if glass and obj.name in GLASS:
        gaps = {k: glass_gap(obj, v) for k, v in GLASS[obj.name].items()}
        line += " | " + ", ".join(f"{k} {g:.3f}" for k, g in gaps.items())
        ok &= all(g >= MIN_GAP - 1e-6 for g in gaps.values())
    print(("ok   " if ok else "FAIL ") + line)
    return ok


# Output ----------------------------------------------------------------------

def only(obj):
    for o in bpy.context.scene.objects:
        o.select_set(o == obj)
        o.hide_render = o != obj and o.type == "MESH"
    bpy.context.view_layer.objects.active = obj


def export_stl(obj, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    only(obj)
    bpy.ops.wm.stl_export(filepath=str(path), export_selected_objects=True, ascii_format=False)


def preview(obj, path, size=900):
    """Back of the case, three-quarter from above the camera corner, orthographic and framed on
    the object. House look: black part on a black ground, lit edges, pale outline. PNG8 through
    ImageMagick when it is installed."""
    path.parent.mkdir(parents=True, exist_ok=True)
    s = bpy.context.scene
    only(obj)
    co = np.array([obj.matrix_world @ v.co for v in obj.data.vertices])
    lo, hi = co.min(axis=0), co.max(axis=0)
    mid = (lo + hi) / 2
    cam = s.camera
    if cam is None:
        cam = bpy.data.objects.new("preview", bpy.data.cameras.new("preview"))
        s.collection.objects.link(cam)
        s.camera = cam
        cam.data.type = "ORTHO"
    look = np.array([0.45, 0.35, -1.0])
    look /= np.linalg.norm(look)
    up = np.array([0.0, 1.0, 0.0]) - look[1] * look      # phone top stays up
    up /= np.linalg.norm(up)
    rot = np.column_stack([np.cross(up, look), up, look])  # camera looks down its -Z
    cam.matrix_world = Matrix.Translation(Vector(mid + look * 400)) @ Matrix(rot.tolist()).to_4x4()
    cam.data.ortho_scale = float(max(hi - lo)) * 1.08
    cam.data.clip_end = 2000
    obj.color = (0.06, 0.06, 0.07, 1)
    s.render.engine = "BLENDER_WORKBENCH"
    sh = s.display.shading
    sh.color_type, sh.light = "OBJECT", "STUDIO"
    sh.show_cavity = sh.show_object_outline = sh.show_specular_highlight = True
    # black part on black ground reads by its lit edges and pale outline alone
    sh.cavity_type, sh.cavity_ridge_factor, sh.curvature_ridge_factor = "BOTH", 2.5, 2.0
    sh.object_outline_color = (0.7, 0.7, 0.72)
    sh.background_type, sh.background_color = "VIEWPORT", (0, 0, 0)
    s.view_settings.view_transform, s.view_settings.look = "Standard", "Medium High Contrast"
    s.render.film_transparent = False
    s.render.resolution_x = s.render.resolution_y = size
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGB"
    s.render.image_settings.compression = 100
    s.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    if shutil.which("magick"):
        subprocess.run(["magick", str(path), "-colors", "96", "-strip", f"PNG8:{path}"], check=True)


def main(args):
    all_styles = styles()
    names = [args[i + 1] for i, a in enumerate(args) if a == "--phone"]
    names = ph.phones() if "--all" in args else names or ["17e"]
    chosen = [a for i, a in enumerate(args) if not a.startswith("--") and (i == 0 or args[i - 1] != "--phone")]
    bad = [st for st in chosen if st not in all_styles]
    if bad:
        raise SystemExit(f"no style named {', '.join(bad)}; styles are {', '.join(all_styles)}")
    chosen = chosen or list(all_styles)
    if len(names) > 1:
        flags = [a for a in args if a in ("--check", "--no-png")]
        failed = [n for n in names
                  if subprocess.run([sys.executable, __file__, *chosen, *flags, "--phone", n], check=False, cwd=ROOT).returncode]
        if failed:
            raise SystemExit(f"failed: {', '.join(failed)}")
        return
    out = None if "--check" in args else ROOT / "out"
    png = None if "--check" in args or "--no-png" in args else ROOT / "previews"
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.unit_settings.system, s.unit_settings.scale_length, s.unit_settings.length_unit = "METRIC", 0.001, "MILLIMETERS"
    failed = []
    for n in names:
        for st in chosen:
            why = rules.why_invalid(n, st)
            if why:
                print(f"skip {n} {st}: {why}")
                continue
            try:
                made = build(n, st)
            except AssertionError as e:
                print(f"FAIL {n} {st}: {e}")
                failed.append(f"{n} {st}")
                continue
            obj = made[all_styles[st]["output"]]
            if not check(obj):
                failed.append(f"{n} {st}")
            if out:
                export_stl(obj, out / n / f"{st}.stl")
            if png:
                preview(obj, png / n / f"{st}.png")
            for o in made.values():
                bpy.data.objects.remove(o)
            for m in [m for m in bpy.data.meshes if not m.users]:
                bpy.data.meshes.remove(m)
    if failed:
        print(f"{len(failed)} failed: {', '.join(failed)}")
        sys.exit(1)


if __name__ == "__main__":
    main(sys.argv[1:])
