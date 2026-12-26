#!/usr/bin/env python3
"""Lay a model json over the vector paths of its source drawing and print, per
feature, how far the rebuilt feature sits from the nearest drawn line, in mm.

Each feature is rebuilt from the json alone (outline, circles, slots, ordinate
points), placed in one view of the sheet and sampled every 0.1 mm. A sample's
deviation is its distance to the closest drawn segment within 1.5 mm; the table
gives the worst and the mean per feature, and where the worst sample sits.
Buttons, slots and the SIM tray are measured against their own outer contour: the
drawn loop round the feature's centre, its size within 0.5 mm of the feature's,
both ways (samples to the loop and loop to the feature). A keepout the sheet shows
only as hatching is measured from the hatch ends to the feature. Samples inside a
disc or stadium that the sheet draws over other lines (hall sensors, screw heads, a
camera keepout, a marker circle) are skipped for every other feature of that view and counted.
Overall sizes are read off the drawn lines under the rebuilt outline and set
against the sheet's general tolerance, or shown as a plain difference when the
sheet's tolerance field is empty.

A view is the sheet's drawing form frame plus a plane: an origin in form points
and the form step for 1 mm along each plane axis. A main view's origin is its own
drawn extent: the outline edge for a plan view, the front face for a side or
bottom view. A detail view's origin is set on one feature drawn in it, named in
VIEWS; that feature's position there is not a check, its shape is. A drawing of
several sheets draws each page into a form of its own; each of its views also
names the sheet (page) it is on. Builders exist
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
from shapely import MultiLineString, MultiPolygon, Point, Polygon, unary_union

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))
import pdf_geometry as geom  # noqa: E402
import body_check  # noqa: E402
from phone import plan_outline, spline  # noqa: E402

STEP = 0.1      # mm between samples
WINDOW = 1.5    # mm round a feature in which drawn segments count
SEARCH = 3.0    # mm round a feature's box in which its own contour is looked for
REACH = 15.0    # mm along an opening's sides, which may hold more than one button
GAP = 0.06      # mm, gaps a drawn contour may have and still close
HATCH = 0.6     # mm, shortest drawn 45 degree line taken as hatching
SAG = 0.05      # form units, the most a chord of a flattened curve may stand off the curve
MARK = 5.58     # form units, the size of the 12-corner cross a sheet marks a dimensioned point with
HATCH_ANGLE = {"pdf/iphone-5.pdf": 30, "pdf/iphone-5c.pdf": 30, "pdf/iphone-5s.pdf": 30}   # sheets hatched at another angle, degrees mod 90 in the form


def iphone_views(s, top, front, back, bottom, left, right, details):
    """Third-angle iPhone sheet drawn on its side: form x runs down the product,
    form y across it; bottom is (x, y) where the bottom view is not lined up with the front
    view. Planes: front (x, y), back (x_back, y), bottom (x, z),
    left and right side (z, y); y and z are negative into the product. details maps
    a plane to the sheet's enlarged view of it: (label, scale, origin)."""
    down, across = (-s, 0.0), (0.0, s)
    out = {"front": ((top, front), across, down, "front view"),
           "back": ((top, back), across, down, "back view"),
           "bottom": (bottom if isinstance(bottom, tuple) else (bottom, front), across, (-s, 0.0), "bottom view"),
           "left": ((top, left), (0.0, s), down, "left side"),
           "right": ((top, right), (0.0, -s), down, "right side")}
    for plane, (label, k, o) in details.items():
        out[plane + " detail"] = (o, (0.0, k), (-k, 0.0), label)
    return out


# detail origins set on: X detail A the front sensor keepout centre, E the camera
# island centre, G the lightning opening centre; the 6, 6s and 7 sheets detail J the receiver
# slot centre, A the rear camera centre (the 7 Plus the camera island centre), B the lightning
# opening centre; the 8 detail A the receiver slot centre, C the rear camera centre, F the
# lightning opening centre
VIEWS = {
    "pdf/iphone-x.pdf": iphone_views(0.648474, 168.39, 158.54, 344.232, 316.9, 58.56, 280.0, {
        "front": ("detail A", 1.29695, (102.374, 59.706)),
        "back": ("detail E", 1.29695, (160.02, 474.514)),
        "bottom": ("detail G", 1.29695, (300.40, 255.87))}),
    "pdf/iphone-xr.pdf": iphone_views(0.64846, 165.962, 156.934, 342.632, 316.653, 58.711, 279.748, {
        "front": ("detail A", 1.29692, (97.563, 56.558)),
        "back": ("detail K", 1.29692, (156.688, 469.196)),
        "bottom": ("detail N", 1.29692, (305.757, 268.2395))}),
    "pdf/iphone-xs.pdf": iphone_views(0.648462, 173.26, 145.208, 350.588, 316.223, 61.659, 283.695, {
        "front": ("detail A", 1.296924, (109.685, 51.002)),
        "back": ("detail E", 1.296924, (143.071, 474.121)),
        "bottom": ("detail G", 1.296924, (307.375, 264.836))}),
    "pdf/iphone-xs-max.pdf": iphone_views(0.648467, 145.577, 116.24, 322.503, 308.935, 53.539, 251.891, {
        "front": ("detail P", 0.972701, (88.546, 33.386)),
        "back": ("detail D", 1.945401, (111.027, 457.699)),
        "bottom": ("detail C", 1.296934, (298.293, 235.327))}),
    # 11: detail E set on the receiver slot centre line and the corner profile's 0.00 lines,
    # D on the rear camera 1 centre, C on the lightning opening centre
    "pdf/iphone-11.pdf": iphone_views(0.66699, 171.286, 161.355, 352.357, 326.283, 64.085, 287.677, {
        "front": ("detail E", 1.33398, (100.937, 57.4415)),
        "back": ("detail D", 1.33398, (154.868, 475.925)),
        "bottom": ("detail C", 1.33398, (315.067, 275.835))}),
    # 11 Pro: detail E set on 35.68 and 6.08, the receiver slot centre; D on the outline's 0.00
    # lines; C on the screw centres
    "pdf/iphone-11-pro.pdf": iphone_views(0.667, 154.835, 121.519, 314.2737, 318.21, 49.406, 247.623, {
        "front": ("detail E", 1.0005, (94.878, 33.533)),
        "back": ("detail D", 2.001, (129.322, 449.589)),
        "bottom": ("detail C", 1.33398, (307.055, 251.014))}),
    # 11 Pro Max: detail E set on 38.92 and 6.08, the receiver slot centre; D on rear camera 1;
    # C on the left screw centre
    "pdf/iphone-11-pro-max.pdf": iphone_views(0.667, 150.179, 132.305, 317.675, (314.909, 119.351), 58.302, 257.52, {
        "front": ("detail E", 1.0005, (91.235, 34.063)),
        "back": ("detail D", 2.001, (117.425, 447.732)),
        "bottom": ("detail C", 1.33398, (309.366, 271.333))}),
    "pdf/iphone-6.pdf": iphone_views(0.65537, 165.26, 150.77, 368.57, 307.33, 52.39, 277.03, {
        "front": ("detail J", 1.31074, (97.755, 43.93)),
        "back": ("detail A", 1.31074, (34.162, 261.729)),
        "bottom": ("detail B", 1.31074, (305.03, 261.27))}),
    "pdf/iphone-6-plus.pdf": iphone_views(0.65548, 165.414, 157.958, 368.541, 319.675, 59.243, 292.619, {
        "front": ("detail J", 1.31096, (99.891, 41.764)),
        "back": ("detail A", 1.31096, (33.664, 276.903)),
        "bottom": ("detail B", 1.31096, (311.241, 269.475))}),
    "pdf/iphone-6s.pdf": iphone_views(0.65545, 165.176, 150.683, 368.482, 307.228, 52.413, 276.927, {
        "front": ("detail J", 1.3109, (97.622, 43.793)),
        "back": ("detail A", 1.3109, (38.607, 372.931)),
        "bottom": ("detail B", 1.3109, (304.865, 261.141))}),
    "pdf/iphone-6s-plus.pdf": iphone_views(0.65541, 165.3265, 157.87, 368.453, 319.569, 59.268, 292.513, {
        "front": ("detail J", 1.31082, (99.760, 41.636)),
        "back": ("detail A", 1.31082, (47.642, 348.793)),
        "bottom": ("detail B", 1.31082, (311.154, 269.309))}),
    "pdf/iphone-7.pdf": iphone_views(0.64594, 163.832, 155.528, 370.188, 311.042, 58.674, 279.953, {
        "front": ("detail J", 1.29188, (97.253, 50.184)),
        "back": ("detail A", 1.29188, (41.517, 361.512)),
        "bottom": ("detail B", 1.29188, (301.904, 272.201))}),
    "pdf/iphone-8-plus.pdf": iphone_views(0.6484, 163.6, 144.448, 353.676, 322.969, 70.243, 282.112, {
        "front": ("detail A", 1.2968, (102.307, 41.680)),
        "back": ("detail C", 1.2968, (45.868, 336.655)),
        "bottom": ("detail F", 1.2968, (302.083, 253.782))}),
    "pdf/iphone-8.pdf": iphone_views(0.64845, 163.448, 149.108, 364.598, 311.208, 51.997, 273.994, {
        "front": ("detail A", 1.2969, (106.2315, 42.8877)),
        "back": ("detail C", 1.2969, (33.9476, 349.6664)),
        "bottom": ("detail F", 1.2969, (301.9661, 266.1896))}),
    "pdf/iphone-5s.pdf": {**iphone_views(0.972716, 133.454, 128.869, 318.99, 302.564, 51.064, 248.672, {
        "back": ("detail A", 1.945432, (36.098, 236.048)),
        "bottom": ("detail B", 1.296955, (301.054, 247.186))}),
                          "jack detail": ((300.909, 27.281), (0.0, 1.296955), (-1.296955, 0.0), "detail G"),
                          "home detail": ((157.406, 370.171), (0.0, 1.296955), (-1.296955, 0.0), "detail K"),
                          "top": ((77.49, 128.869), (0.0, 0.972716), (0.972716, 0.0), "top view")},
    "pdf/iphone-5c.pdf": {**iphone_views(0.974871, 170.937, 130.776, 321.321, 340.72, 53.094, 251.144, {
        "back": ("detail H", 1.299828, (78.702, 236.352)),
        "bottom": ("detail B", 1.299828, (339.646, 231.317))}),
                          "jack detail": ((338.631, 42.221), (0.0, 1.299828), (-1.299828, 0.0), "detail G"),
                        "top": ((115.143, 130.776), (0.0, 0.974871), (0.974871, 0.0), "top view")},
    "pdf/iphone-5.pdf": {**iphone_views(0.97479, 171.158, 131.15, 321.676, 340.628, 53.179, 251.209, {
        "back": ("detail A", 1.94958, (73.594, 238.557)),
        "bottom": ("detail B", 1.29972, (339.554, 231.780))}),
                         "top": ((115.074, 131.15), (0.0, 0.97479), (0.97479, 0.0), "top view")},
    "pdf/iphone-7-plus.pdf": iphone_views(0.64594, 163.98, 156.631, 364.18, 321.426, 70.865, 289.334, {
        "front": ("detail J", 1.29188, (101.604, 41.837)),
        "back": ("detail A", 1.29188, (48.617, 338.324)),
        "bottom": ("detail B", 1.29188, (307.707, 266.468))}),
    # upright sheets, form y up, each view on its sheet (page). 18 Pro: detail C set on the
    # screw centres, D on the lens centres, M on the outline's left and top edges
    "pdf/iphone-18-pro.pdf": {
        "front": ((304.364, 542.813), (2.07393, 0.0), (0.0, 2.07393), "front view", 1),
        "back": ((733.393, 542.813), (2.0738, 0.0), (0.0, 2.0738), "back view", 1),
        "left": ((173.341, 542.813), (2.07393, 0.0), (0.0, 2.07393), "left side", 1),
        "right": ((635.334, 542.813), (-2.07393, 0.0), (0.0, 2.07393), "right side", 1),
        "bottom": ((329.200, 110.517), (1.38267, 0.0), (0.0, 1.38267), "bottom view", 1),
        "bottom detail": ((525.903, 113.592), (2.76534, 0.0), (0.0, 2.76534), "detail C", 1),
        "back detail": ((891.610, 687.731), (2.76531, 0.0), (0.0, 2.76531), "detail D", 1),
        "front detail": ((514.303, 325.254), (6.914, 0.0), (0.0, 6.914), "detail M", 3),
        "back antenna": ((58.462, 588.41), (2.7652, 0.0), (0.0, 2.7652), "sheet 4 view 1", 4),
        "back magsafe": ((399.426, 588.41), (2.7652, 0.0), (0.0, 2.7652), "sheet 4 view 2", 4),
        "control typical": ((396.198, 1278.154), (-6.9133, 0.0), (0.0, 6.9133), "sheet 2 detail E, typical keepout", 2),
        "control thin": ((391.589, 880.096), (-6.9133, 0.0), (0.0, 6.9133), "sheet 2 detail E, thin-case keepout", 2)},
    # 14: detail C set on the screw centres, D on its printed ordinates, E on 0.00, 35.76 and
    # the ALS top and bottom, K on the flash and rear camera 2 centres
    # 12: sheet 1 main views at 0.87938 form units a mm; details A, D set on the outline's 0.00 lines,
    # C on the opening's centre line and the front face, E on the top edge and 35.76
    "pdf/iphone-12.pdf": {
        "front": ((196.774, 278.903), (0.87938, 0.0), (0.0, 0.87938), "front view", 1),
        "back": ((379.44, 278.903), (0.87938, 0.0), (0.0, 0.87938), "back view", 1),
        "left": ((86.663, 278.903), (0.87938, 0.0), (0.0, 0.87938), "left side", 1),
        "right": ((355.891, 278.903), (-0.87938, 0.0), (0.0, 0.87938), "right side", 1),
        "bottom": ((196.774, 70.943), (0.87938, 0.0), (0.0, 0.87938), "bottom view", 1),
        "bottom detail": ((352.586, 73.347), (1.75876, 0.0), (0.0, 1.75876), "detail C", 1),
        "back detail": ((570.521, 389.357), (2.19845, 0.0), (0.0, 2.19845), "detail D", 1),
        # sheet 2 drawn on its side, the top to the right: origins on each outline's top end and back left side
        "back antenna": ((227.232, 428.576), (0.0, -1.09923), (1.09923, 0.0), "sheet 2 antenna view", 2),
        "back magsafe": ((227.232, 269.92), (0.0, -1.09923), (1.09923, 0.0), "sheet 2 magsafe view", 2),
        "right antenna": ((227.232, 531.167), (0.0, 1.09923), (1.09923, 0.0), "sheet 2 side view", 2),
        "front corner": ((35.158, 356.177), (1.31919, 0.0), (0.0, 1.31919), "detail A", 1),
        "front detail": ((375.109, 583.273), (0.0, -3.0776), (3.0776, 0.0), "detail E", 2)},
    # 12 mini: as the 12; the bottom view is not lined up with the front view; sheet 2 upright at 1.09923,
    # detail E on the top edge and the keepout's centre line
    "pdf/iphone-12-mini.pdf": {
        "front": ((196.334, 272.209), (0.87938, 0.0), (0.0, 0.87938), "front view", 1),
        "back": ((433.441, 272.209), (0.87938, 0.0), (0.0, 0.87938), "back view", 1),
        "left": ((87.305, 272.209), (0.87938, 0.0), (0.0, 0.87938), "left side", 1),
        "right": ((360.765, 272.209), (-0.87938, 0.0), (0.0, 0.87938), "right side", 1),
        "bottom": ((152.654, 61.997), (0.87938, 0.0), (0.0, 0.87938), "bottom view", 1),
        "front corner": ((35.589, 357.74), (1.31907, 0.0), (0.0, 1.31907), "detail A", 1),
        "bottom detail": ((326.532, 76.392), (1.75876, 0.0), (0.0, 1.75876), "detail C", 1),
        "back detail": ((560.276, 390.554), (2.63814, 0.0), (0.0, 2.63814), "detail D", 1),
        "front detail": ((154.977, 422.956), (2.63814, 0.0), (0.0, 2.63814), "detail E", 2),
        "right antenna": ((175.093, 248.974), (-1.09923, 0.0), (0.0, 1.09923), "sheet 2 side view", 2),
        "back antenna": ((303.316, 248.974), (1.09923, 0.0), (0.0, 1.09923), "sheet 2 antenna view", 2),
        "back magsafe": ((475.787, 248.974), (1.09923, 0.0), (0.0, 1.09923), "sheet 2 magsafe view", 2)},
    # 12 Pro: as the 12; detail J on sheet 2 drawn on its side, set on the outline's 0.00 lines
    "pdf/iphone-12-pro.pdf": {
        "front": ((204.324, 278.898), (0.87938, 0.0), (0.0, 0.87938), "front view", 1),
        "back": ((460.893, 278.898), (0.87938, 0.0), (0.0, 0.87938), "back view", 1),
        "left": ((86.663, 278.898), (0.87938, 0.0), (0.0, 0.87938), "left side", 1),
        "right": ((358.846, 278.898), (-0.87938, 0.0), (0.0, 0.87938), "right side", 1),
        "bottom": ((204.324, 70.943), (0.87938, 0.0), (0.0, 0.87938), "bottom view", 1),
        "front corner": ((34.283, 355.187), (1.31919, 0.0), (0.0, 1.31919), "detail A", 1),
        "bottom detail": ((352.585, 73.348), (1.75876, 0.0), (0.0, 1.75876), "detail C", 1),
        "back detail": ((583.094, 394.854), (2.41815, 0.0), (0.0, 2.41815), "detail D", 1),
        "front detail": ((398.799, 698.419), (0.0, -3.0776), (3.0776, 0.0), "detail E", 2),
        "back antenna": ((214.951, 476.618), (0.0, -1.09923), (1.09923, 0.0), "sheet 2 antenna view", 2),
        "back magsafe": ((214.951, 313.172), (0.0, -1.09923), (1.09923, 0.0), "sheet 2 magsafe view", 2),
        "right antenna": ((214.951, 573.178), (0.0, 1.09923), (1.09923, 0.0), "sheet 2 side view", 2),
        "back keepouts": ((218.291, 151.029), (0.0, -2.41815), (2.41815, 0.0), "detail J", 2)},
    # 12 Pro Max: as the 12 Pro; the left side view drawn 6.39 units higher than the front view
    "pdf/iphone-12-pro-max.pdf": {
        "front": ((190.670, 278.723), (0.87935, 0.0), (0.0, 0.87935), "front view", 1),
        "back": ((445.830, 278.723), (0.87935, 0.0), (0.0, 0.87935), "back view", 1),
        "left": ((86.663, 285.115), (0.87935, 0.0), (0.0, 0.87935), "left side", 1),
        "right": ((355.788, 278.723), (-0.87935, 0.0), (0.0, 0.87935), "right side", 1),
        "bottom": ((190.670, 71.423), (0.87935, 0.0), (0.0, 0.87935), "bottom view", 1),
        "front corner": ((34.059, 363.455), (1.31923, 0.0), (0.0, 1.31923), "detail A", 1),
        "bottom detail": ((346.826, 73.348), (1.7587, 0.0), (0.0, 1.7587), "detail C", 1),
        "back detail": ((572.953, 406.646), (2.19838, 0.0), (0.0, 2.19838), "detail D", 1),
        "front detail": ((410.125, 698.533), (0.0, -3.0776), (3.0776, 0.0), "detail E", 2),
        "back antenna": ((233.015, 468.926), (0.0, -1.09919), (1.09919, 0.0), "sheet 2 antenna view", 2),
        "back magsafe": ((233.015, 295.381), (0.0, -1.09919), (1.09919, 0.0), "sheet 2 magsafe view", 2),
        "right antenna": ((233.015, 565.144), (0.0, 1.09919), (1.09919, 0.0), "sheet 2 side view", 2),
        "back keepouts": ((231.139, 128.06), (0.0, -1.7587), (1.7587, 0.0), "detail J", 2)},
    # 13: sheet 1 at 1.3829 form units a mm, the left side view drawn 10 units higher; details A, D on the
    # outline's 0.00 lines, C on the opening's centre line and the front face; sheet 2 at 1.72864, E on the top edge and 35.76
    "pdf/iphone-13.pdf": {
        "front": ((304.146, 427.515), (1.3829, 0.0), (0.0, 1.3829), "front view", 1),
        "back": ((705.405, 427.515), (1.3829, 0.0), (0.0, 1.3829), "back view", 1),
        "left": ((136.234, 437.564), (1.3829, 0.0), (0.0, 1.3829), "left side", 1),
        "right": ((559.1, 427.515), (-1.3829, 0.0), (0.0, 1.3829), "right side", 1),
        "bottom": ((304.146, 111.469), (1.3829, 0.0), (0.0, 1.3829), "bottom view", 1),
        "front corner": ((60.13, 555.878), (2.0743, 0.0), (0.0, 2.0743), "detail A", 1),
        "bottom detail": ((554.243, 114.673), (2.7658, 0.0), (0.0, 2.7658), "detail C", 1),
        "back detail": ((912.113, 614.027), (3.4572, 0.0), (0.0, 3.4572), "detail D", 1),
        "front detail": ((53.998, 684.782), (4.84012, 0.0), (0.0, 4.84012), "detail E", 2),
        "right antenna": ((271.381, 353.193), (-1.72864, 0.0), (0.0, 1.72864), "sheet 2 side view", 2),
        "back antenna": ((428.574, 353.193), (1.72864, 0.0), (0.0, 1.72864), "sheet 2 antenna view", 2),
        "back magsafe": ((701.487, 353.193), (1.72864, 0.0), (0.0, 1.72864), "sheet 2 magsafe view", 2)},
    # 13 mini: as the 13; the front view drawn 2.36 units higher than the side and back views; the bottom view
    # not lined up with the front view
    "pdf/iphone-13-mini.pdf": {
        "front": ((285.858, 431.317), (1.3829, 0.0), (0.0, 1.3829), "front view", 1),
        "back": ((687.916, 428.956), (1.3829, 0.0), (0.0, 1.3829), "back view", 1),
        "left": ((118.218, 428.956), (1.3829, 0.0), (0.0, 1.3829), "left side", 1),
        "right": ((552.851, 428.956), (-1.3829, 0.0), (0.0, 1.3829), "right side", 1),
        "bottom": ((297.0, 115.918), (1.3829, 0.0), (0.0, 1.3829), "bottom view", 1),
        "front corner": ((56.781, 564.664), (2.07435, 0.0), (0.0, 2.07435), "detail X", 1),
        "bottom detail": ((513.274, 119.464), (2.7658, 0.0), (0.0, 2.7658), "detail Z", 1),
        "back detail": ((909.703, 635.589), (4.1487, 0.0), (0.0, 4.1487), "detail Y", 1),
        "front detail": ((51.536, 672.012), (4.14867, 0.0), (0.0, 4.14867), "detail E", 2),
        "right antenna": ((274.84, 341.831), (-1.72864, 0.0), (0.0, 1.72864), "sheet 2 side view", 2),
        "back antenna": ((471.969, 341.831), (1.72864, 0.0), (0.0, 1.72864), "sheet 2 antenna view", 2),
        "back magsafe": ((724.006, 341.831), (1.72864, 0.0), (0.0, 1.72864), "sheet 2 magsafe view", 2)},
    "pdf/iphone-13-pro.pdf": {
        "front": ((309.217, 437.573), (1.3829, 0.0), (0.0, 1.3829), "front view", 1),
        "back": ((693.789, 437.573), (1.3829, 0.0), (0.0, 1.3829), "back view", 1),
        "left": ((136.234, 437.573), (1.3829, 0.0), (0.0, 1.3829), "left side", 1),
        "right": ((559.265, 437.573), (-1.3829, 0.0), (0.0, 1.3829), "right side", 1),
        "bottom": ((309.217, 110.714), (1.3829, 0.0), (0.0, 1.3829), "bottom view", 1),
        "front corner": ((55.063, 559.093), (2.07435, 0.0), (0.0, 2.07435), "detail A", 1),
        "bottom detail": ((554.24, 114.673), (2.7658, 0.0), (0.0, 2.7658), "detail C", 1),
        "back detail": ((883.557, 622.788), (3.4572, 0.0), (0.0, 3.4572), "detail D", 1),
        "front detail": ((33.182, 647.655), (4.84012, 0.0), (0.0, 4.84012), "detail E", 2),
        "right antenna": ((324.748, 356.339), (-1.72864, 0.0), (0.0, 1.72864), "sheet 2 side view", 2),
        "back antenna": ((486.277, 356.339), (1.72864, 0.0), (0.0, 1.72864), "sheet 2 antenna view", 2),
        "back magsafe": ((735.749, 356.339), (1.72864, 0.0), (0.0, 1.72864), "sheet 2 magsafe view", 2),
        "back keepouts": ((971.045, 354.946), (3.80288, 0.0), (0.0, 3.80288), "detail H", 2)},
    "pdf/iphone-13-pro-max.pdf": {
        "front": ((299.618, 437.29), (1.3829, 0.0), (0.0, 1.3829), "front view", 1),
        "back": ((700.878, 437.29), (1.3829, 0.0), (0.0, 1.3829), "back view", 1),
        "left": ((136.234, 447.343), (1.3829, 0.0), (0.0, 1.3829), "left side", 1),
        "right": ((559.1, 437.29), (-1.3829, 0.0), (0.0, 1.3829), "right side", 1),
        "bottom": ((299.618, 111.469), (1.3829, 0.0), (0.0, 1.3829), "bottom view", 1),
        "front corner": ((53.334, 570.537), (2.07435, 0.0), (0.0, 2.07435), "detail A", 1),
        "bottom detail": ((545.169, 114.673), (2.7658, 0.0), (0.0, 2.7658), "detail C", 1),
        "back detail": ((900.79, 638.458), (3.4572, 0.0), (0.0, 3.4572), "detail D", 1),
        "front detail": ((9.631, 661.098), (4.84012, 0.0), (0.0, 4.84012), "detail E", 2),
        "right antenna": ((271.381, 365.416), (-1.72864, 0.0), (0.0, 1.72864), "sheet 2 side view", 2),
        "back antenna": ((422.913, 365.416), (1.72864, 0.0), (0.0, 1.72864), "sheet 2 antenna view", 2),
        "back magsafe": ((695.828, 365.416), (1.72864, 0.0), (0.0, 1.72864), "sheet 2 magsafe view", 2),
        "back keepouts": ((958.959, 362.462), (2.7658, 0.0), (0.0, 2.7658), "detail J", 2)},
    "pdf/iphone-se-3rd-generation.pdf": {
        "front": ((191.271, 259.327), (0.8797, 0.0), (0.0, 0.8797), "front view", 1),
        "back": ((483.62, 259.327), (0.8797, 0.0), (0.0, 0.8797), "back view", 1),
        "left": ((59.526, 259.261), (0.8797, 0.0), (0.0, 0.8797), "left side", 1),
        "right": ((360.698, 259.327), (-0.8797, 0.0), (0.0, 0.8797), "right side", 1),
        "bottom": ((191.271, 58.869), (0.8797, 0.0), (0.0, 0.8797), "bottom view", 1),
        "bottom detail": ((350.111, 71.408), (1.7594, 0.0), (0.0, 1.7594), "detail F", 1),
        "back detail": ((463.36, 435.015), (1.7594, 0.0), (0.0, 1.7594), "detail C", 1)},
    "pdf/iphone-15.pdf": {
        "front": ((279.596, 509.841), (2.0742, 0.0), (0.0, 2.0742), "front view", 1),
        "back": ((685.072, 509.841), (2.0742, 0.0), (0.0, 2.0742), "back view", 1),
        "left": ((153.695, 509.841), (2.0742, 0.0), (0.0, 2.0742), "left side", 1),
        "right": ((591.779, 509.841), (-2.0742, 0.0), (0.0, 2.0742), "right side", 1),
        "bottom": ((279.596, 76.369), (2.0742, 0.0), (0.0, 2.0742), "bottom view", 1),
        "front corner": ((568.924, 665.41), (2.7656, 0.0), (0.0, 2.7656), "detail D", 1),
        "bottom detail": ((466.098, 117.272), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((937.158, 662.956), (4.1484, 0.0), (0.0, 4.1484), "detail A", 1),
        "front detail": ((92.341, 676.645), (4.1484, 0.0), (0.0, 4.1484), "detail E", 2),
        "back antenna": ((523.522, 409.362), (2.0742, 0.0), (0.0, 2.0742), "sheet 2 antenna view", 2),
        "back magsafe": ((796.458, 409.362), (2.0742, 0.0), (0.0, 2.0742), "sheet 2 magsafe view", 2),
        "left antenna": ((377.773, 409.362), (-2.0742, 0.0), (0.0, 2.0742), "sheet 2 side view", 2),
        "back keepouts": ((279.347, 447.492), (6.9143, 0.0), (0.0, 6.9143), "detail K", 3)},
    "pdf/iphone-15-plus.pdf": {
        "front": ((302.153, 483.196), (1.3829, 0.0), (0.0, 1.3829), "front view", 1),
        "back": ((714.186, 483.196), (1.3829, 0.0), (0.0, 1.3829), "back view", 1),
        "left": ((155.941, 483.196), (1.3829, 0.0), (0.0, 1.3829), "left side", 1),
        "right": ((597.531, 483.196), (-1.3829, 0.0), (0.0, 1.3829), "right side", 1),
        "bottom": ((302.153, 141.646), (1.3829, 0.0), (0.0, 1.3829), "bottom view", 1),
        "front corner": ((517.171, 666.303), (2.7656, 0.0), (0.0, 2.7656), "detail D", 1),
        "bottom detail": ((464.89, 144.456), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((926.426, 677.069), (4.1484, 0.0), (0.0, 4.1484), "detail A", 1),
        "front detail": ((-50.86, 679.157), (6.9143, 0.0), (0.0, 6.9143), "detail E", 2),
        "back antenna": ((507.834, 359.99), (1.3829, 0.0), (0.0, 1.3829), "sheet 2 antenna view", 2),
        "back magsafe": ((746.943, 359.99), (1.3829, 0.0), (0.0, 1.3829), "sheet 2 magsafe view", 2),
        "left antenna": ((351.114, 360.809), (-1.3829, 0.0), (0.0, 1.3829), "sheet 2 side view", 2),
        "back keepouts": ((256.602, 441.963), (6.9143, 0.0), (0.0, 6.9143), "detail K", 3)},
    "pdf/iphone-15-pro.pdf": {
        "front": ((340.865, 459.558), (1.3829, 0.0), (0.0, 1.3829), "front view", 1),
        "back": ((779.711, 459.558), (1.3829, 0.0), (0.0, 1.3829), "back view", 1),
        "left": ((164.897, 459.558), (1.3829, 0.0), (0.0, 1.3829), "left side", 1),
        "right": ((624.615, 459.558), (-1.3829, 0.0), (0.0, 1.3829), "right side", 1),
        "bottom": ((340.865, 109.815), (1.3829, 0.0), (0.0, 1.3829), "bottom view", 1),
        "front corner": ((564.91, 634.33), (2.7656, 0.0), (0.0, 2.7656), "detail A", 1),
        "bottom detail": ((574.44, 144.72), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((918.849, 618.896), (2.7656, 0.0), (0.0, 2.7656), "detail D", 1),
        "front detail": ((3.568, 644.48), (6.9143, 0.0), (0.0, 6.9143), "detail E", 2),
        "back antenna": ((427.373, 295.27), (1.3829, 0.0), (0.0, 1.3829), "sheet 2 antenna view", 2),
        "back magsafe": ((682.55, 295.27), (1.3829, 0.0), (0.0, 1.3829), "sheet 2 magsafe view", 2),
        "left antenna": ((239.119, 295.27), (-1.3829, 0.0), (0.0, 1.3829), "sheet 2 side view", 2),
        "back keepouts": ((314.196, 436.436), (6.9143, 0.0), (0.0, 6.9143), "detail K", 3),
        "sensor detail": ((927.723, 310.228), (2.7656, 0.0), (0.0, 2.7656), "detail F", 2)},
    "pdf/iphone-15-pro-max.pdf": {
        "front": ((360.202, 480.645), (1.3829, 0.0), (0.0, 1.3829), "front view", 1),
        "back": ((763.856, 480.645), (1.3829, 0.0), (0.0, 1.3829), "back view", 1),
        "left": ((173.954, 480.645), (1.3829, 0.0), (0.0, 1.3829), "left side", 1),
        "right": ((637.016, 480.645), (-1.3829, 0.0), (0.0, 1.3829), "right side", 1),
        "bottom": ((372.744, 111.069), (1.3829, 0.0), (0.0, 1.3829), "bottom view", 1),
        "front corner": ((567.588, 666.971), (2.7656, 0.0), (0.0, 2.7656), "detail D", 1),
        "bottom detail": ((567.575, 140.933), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((930.089, 607.949), (2.7656, 0.0), (0.0, 2.7656), "detail A", 1),
        "front detail": ((-13.779, 690.18), (6.9143, 0.0), (0.0, 6.9143), "detail E", 2),
        "back antenna": ((447.206, 317.028), (1.3829, 0.0), (0.0, 1.3829), "sheet 2 antenna view", 2),
        "back magsafe": ((670.803, 317.028), (1.3829, 0.0), (0.0, 1.3829), "sheet 2 magsafe view", 2),
        "left antenna": ((306.786, 317.028), (-1.3829, 0.0), (0.0, 1.3829), "sheet 2 side view", 2),
        "back keepouts": ((318.18, 535.45), (6.9143, 0.0), (0.0, 6.9143), "detail K", 3),
        "sensor detail": ((901.936, 304.809), (2.7656, 0.0), (0.0, 2.7656), "detail F", 2)},
    "pdf/iphone-16.pdf": {
        "front": ((245.856, 509.841), (2.0742, 0.0), (0.0, 2.0742), "front view", 1),
        "back": ((647.128, 509.841), (2.0742, 0.0), (0.0, 2.0742), "back view", 1),
        "left": ((153.695, 509.841), (2.0742, 0.0), (0.0, 2.0742), "left side", 1),
        "right": ((567.495, 509.841), (-2.0742, 0.0), (0.0, 2.0742), "right side", 1),
        "bottom": ((282.637, 84.244), (2.0742, 0.0), (0.0, 2.0742), "bottom view", 1),
        "front corner": ((568.924, 665.41), (2.7656, 0.0), (0.0, 2.7656), "detail A", 1),
        "bottom detail": ((541.36, 97.219), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((895.029, 674.732), (4.1484, 0.0), (0.0, 4.1484), "detail D", 1),
        "front detail": ((540.221, 419.897), (6.9143, 0.0), (0.0, 6.9143), "detail O", 3),
        "back antenna": ((85.544, 645.77), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 antenna view", 4),
        "back magsafe": ((471.807, 645.79), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 magsafe view", 4),
        "back keepouts": ((851.18, 645.79), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 keepout view", 4),
        "control typical": ((544.806, 1234.212), (-6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E, typical keepout", 2),
        "control thin": ((544.806, 869.172), (-6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E, thin-case keepout", 2)},
    "pdf/iphone-17.pdf": {
        "front": ((246.042, 511.885), (2.0742, 0.0), (0.0, 2.0742), "front view", 1),
        "back": ((647.314, 511.885), (2.0742, 0.0), (0.0, 2.0742), "back view", 1),
        "left": ((153.835, 511.885), (2.0742, 0.0), (0.0, 2.0742), "left side", 1),
        "right": ((567.354, 511.885), (-2.0742, 0.0), (0.0, 2.0742), "right side", 1),
        "bottom": ((282.825, 84.384), (2.0742, 0.0), (0.0, 2.0742), "bottom view", 1),
        "front corner": ((569.19, 668.142), (2.7656, 0.0), (0.0, 2.7656), "detail A", 1),
        "bottom detail": ((541.595, 97.406), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((892.623, 676.02), (4.1484, 0.0), (0.0, 4.1484), "detail D", 1),
        "front detail": ((540.84, 426.721), (6.9143, 0.0), (0.0, 6.9143), "detail O", 3),
        "back antenna": ((85.791, 648.497), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 antenna view", 4),
        "back magsafe": ((472.056, 648.52), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 magsafe view", 4),
        "back keepouts": ((851.427, 648.52), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 keepout view", 4),
        "control typical": ((544.338, 1240.997), (-6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E, typical keepout", 2),
        "control thin": ((544.338, 875.96), (-6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E, thin-case keepout", 2)},
    "pdf/iphone-17-pro.pdf": {
        "front": ((304.426, 542.833), (2.0742, 0.0), (0.0, 2.0742), "front view", 1),
        "back": ((733.494, 542.833), (2.0742, 0.0), (0.0, 2.0742), "back view", 1),
        "left": ((173.388, 542.833), (2.0742, 0.0), (0.0, 2.0742), "left side", 1),
        "right": ((635.434, 542.833), (-2.0742, 0.0), (0.0, 2.0742), "right side", 1),
        "bottom": ((329.262, 110.487), (1.3829, 0.0), (0.0, 1.3829), "bottom view", 1),
        "front corner": ((590.174, 662.975), (2.7656, 0.0), (0.0, 2.7656), "detail A", 1),
        "bottom detail": ((525.993, 113.563), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((891.758, 687.767), (2.7656, 0.0), (0.0, 2.7656), "detail D", 1),
        "front detail": ((514.4, 325.248), (6.9143, 0.0), (0.0, 6.9143), "detail M", 3),
        "back antenna": ((58.501, 588.435), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 antenna view", 4),
        "back magsafe": ((399.486, 588.435), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 magsafe view", 4),
        "back keepouts": ((744.27, 588.435), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 keepout view", 4),
        "control typical": ((396.272, 1278.279), (-6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E, typical keepout", 2),
        "control thin": ((391.662, 880.174), (-6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E, thin-case keepout", 2)},
    "pdf/iphone-17-pro-max.pdf": {
        "front": ((298.071, 556.741), (2.0742, 0.0), (0.0, 2.0742), "front view", 1),
        "back": ((723.191, 556.741), (2.0742, 0.0), (0.0, 2.0742), "back view", 1),
        "left": ((173.388, 556.741), (2.0742, 0.0), (0.0, 2.0742), "left side", 1),
        "right": ((635.434, 556.741), (-2.0742, 0.0), (0.0, 2.0742), "right side", 1),
        "bottom": ((325.024, 110.487), (1.3829, 0.0), (0.0, 1.3829), "bottom view", 1),
        "front corner": ((581.701, 681.526), (2.7656, 0.0), (0.0, 2.7656), "detail A", 1),
        "bottom detail": ((517.516, 113.563), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((884.413, 691.651), (2.7656, 0.0), (0.0, 2.7656), "detail D", 1),
        "front detail": ((494.94, 350.878), (6.9143, 0.0), (0.0, 6.9143), "detail M", 3),
        "back antenna": ((53.389, 610.476), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 antenna view", 4),
        "back magsafe": ((394.372, 610.476), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 magsafe view", 4),
        "back keepouts": ((739.159, 610.476), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 keepout view", 4),
        "control typical": ((396.272, 1324.696), (-6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E, typical keepout", 2),
        "control thin": ((391.662, 981.906), (-6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E, thin-case keepout", 2)},
    "pdf/iphone-18-pro-max.pdf": {
        "front": ((298.009, 556.719), (2.07393, 0.0), (0.0, 2.07393), "front view", 1),
        "back": ((723.079, 556.719), (2.07393, 0.0), (0.0, 2.07393), "back view", 1),
        "left": ((173.34, 556.719), (2.07393, 0.0), (0.0, 2.07393), "left side", 1),
        "right": ((635.333, 556.719), (-2.07393, 0.0), (0.0, 2.07393), "right side", 1),
        "bottom": ((324.969, 110.515), (1.38267, 0.0), (0.0, 1.38267), "bottom view", 1),
        "front corner": ((581.701, 681.526), (2.76534, 0.0), (0.0, 2.76534), "detail A", 1),
        "bottom detail": ((517.433, 113.591), (2.76534, 0.0), (0.0, 2.76534), "detail C", 1),
        "back detail": ((884.275, 691.623), (2.76534, 0.0), (0.0, 2.76534), "detail D", 1),
        "front detail": ((494.871, 350.878), (6.914, 0.0), (0.0, 6.914), "detail M", 3),
        "back antenna": ((53.361, 610.448), (2.76534, 0.0), (0.0, 2.76534), "sheet 4 antenna view", 4),
        "back magsafe": ((394.289, 610.448), (2.76534, 0.0), (0.0, 2.76534), "sheet 4 magsafe view", 4),
        "back keepouts": ((739.076, 610.448), (2.76534, 0.0), (0.0, 2.76534), "sheet 4 keepout view", 4),
        "control typical": ((396.203, 1324.627), (-6.914, 0.0), (0.0, 6.914), "sheet 2 detail E, typical keepout", 2),
        "control thin": ((391.593, 981.906), (-6.914, 0.0), (0.0, 6.914), "sheet 2 detail E, thin-case keepout", 2)},
    "pdf/iphone-16e.pdf": {
        "front": ((305.153, 510.739), (2.0742, 0.0), (0.0, 2.0742), "front view", 1),
        "back": ((748.699, 510.739), (2.0742, 0.0), (0.0, 2.0742), "back view", 1),
        "left": ((159.176, 510.739), (2.0742, 0.0), (0.0, 2.0742), "left side", 1),
        "right": ((624.337, 510.739), (-2.0742, 0.0), (0.0, 2.0742), "right side", 1),
        "bottom": ((305.153, 80.746), (2.0742, 0.0), (0.0, 2.0742), "bottom view", 1),
        "front corner": ((609.317, 678.455), (4.1484, 0.0), (0.0, 4.1484), "detail A", 1),
        "bottom detail": ((606.504, 113.948), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((927.565, 649.658), (4.1484, 0.0), (0.0, 4.1484), "detail D", 1),
        "front detail": ((-63.32, 663.015), (6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E", 2),
        "back antenna": ((294.673, 274.527), (1.3829, 0.0), (0.0, 1.3829), "sheet 2 antenna view", 2),
        "back magsafe": ((648.929, 274.214), (1.3829, 0.0), (0.0, 1.3829), "sheet 2 camera and magsafe view", 2)},
    "pdf/iphone-17e.pdf": {
        "front": ((305.153, 510.739), (2.0742, 0.0), (0.0, 2.0742), "front view", 1),
        "back": ((748.699, 510.739), (2.0742, 0.0), (0.0, 2.0742), "back view", 1),
        "left": ((159.176, 510.739), (2.0742, 0.0), (0.0, 2.0742), "left side", 1),
        "right": ((624.337, 510.739), (-2.0742, 0.0), (0.0, 2.0742), "right side", 1),
        "bottom": ((305.153, 80.746), (2.0742, 0.0), (0.0, 2.0742), "bottom view", 1),
        "front corner": ((609.317, 678.455), (4.1484, 0.0), (0.0, 4.1484), "detail A", 1),
        "bottom detail": ((606.504, 113.948), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((927.565, 649.658), (4.1484, 0.0), (0.0, 4.1484), "detail D", 1),
        "front detail": ((-63.32, 663.015), (6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E", 2),
        "back antenna": ((294.673, 274.527), (1.3829, 0.0), (0.0, 1.3829), "sheet 2 antenna view", 2),
        "back magsafe": ((648.929, 274.214), (1.3829, 0.0), (0.0, 1.3829), "sheet 2 camera and magsafe view", 2)},
    "pdf/iphone-duo.pdf": {
        "front": ((416.615, 521.73), (2.12461, 0.0), (0.0, 2.12461), "front view, folded", 1),
        "bottom": ((282.315, 130.367), (2.12461, 0.0), (0.0, 2.12461), "bottom view, folded", 1),
        "bottom detail": ((693.651, 124.774), (2.8329, 0.0), (0.0, 2.8329), "detail C", 1),
        "front corner": ((542.93, 683.238), (2.8329, 0.0), (0.0, 2.8329), "detail A", 1),
        "hinge corner": ((1035.36, 278.95), (14.1643, 0.0), (0.0, 14.1643), "detail AY", 1),
        "back detail": ((898.436, 685.172), (2.8329, 0.0), (0.0, 2.8329), "detail D", 1),
        "open": ((328.82, 347.879), (2.8329, 0.0), (0.0, 2.8329), "sheet 4 inner display, open", 4)},
    "pdf/iphone-air.pdf": {
        "front": ((301.460, 549.219), (2.0742, 0.0), (0.0, 2.0742), "front view", 1),
        "back": ((740.154, 549.219), (2.0742, 0.0), (0.0, 2.0742), "back view", 1),
        "left": ((170.160, 549.219), (2.0742, 0.0), (0.0, 2.0742), "left side", 1),
        "right": ((638.648, 549.219), (-2.0742, 0.0), (0.0, 2.0742), "right side", 1),
        "bottom": ((327.289, 108.334), (1.3828, 0.0), (0.0, 1.3828), "bottom view", 1),
        "bottom detail": ((522.044, 109.260), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "front corner": ((586.212, 671.496), (2.7656, 0.0), (0.0, 2.7656), "detail A", 1),
        "back detail": ((913.321, 671.504), (2.7656, 0.0), (0.0, 2.7656), "detail D", 1),
        "front detail": ((504.517, 346.559), (6.91398, 0.0), (0.0, 6.91398), "sheet 3 detail M", 3),
        "back antenna": ((117.703, 640.241), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 antenna view", 4),
        "back magsafe": ((469.850, 640.241), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 magsafe view", 4),
        "back keepouts": ((817.049, 640.241), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 keepout view", 4),
        "control typical": ((407.016, 1299.580), (-6.91398, 0.0), (0.0, 6.91398), "sheet 2 detail E, typical keepout", 2),
        "control thin": ((407.016, 917.341), (-6.91398, 0.0), (0.0, 6.91398), "sheet 2 detail E, thin-case keepout", 2)},
    "pdf/iphone-16-plus.pdf": {
        "front": ((253.051, 523.579), (2.0742, 0.0), (0.0, 2.0742), "front view", 1),
        "back": ((677.818, 523.579), (2.0742, 0.0), (0.0, 2.0742), "back view", 1),
        "left": ((153.695, 523.579), (2.0742, 0.0), (0.0, 2.0742), "left side", 1),
        "right": ((591.779, 523.579), (-2.0742, 0.0), (0.0, 2.0742), "right side", 1),
        "bottom": ((320.52, 76.369), (2.0742, 0.0), (0.0, 2.0742), "bottom view", 1),
        "front corner": ((560.514, 682.713), (2.7656, 0.0), (0.0, 2.7656), "detail A", 1),
        "bottom detail": ((570.608, 93.419), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((931.709, 679.372), (4.1484, 0.0), (0.0, 4.1484), "detail D", 1),
        "front detail": ((508.224, 390.053), (6.9143, 0.0), (0.0, 6.9143), "detail O", 3),
        "back antenna": ((113.24, 654.014), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 antenna view", 4),
        "back magsafe": ((476.167, 652.717), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 magsafe view", 4),
        "back keepouts": ((820.523, 652.722), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 keepout view", 4),
        "control typical": ((523.644, 1336.276), (-6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E, typical keepout", 2),
        "control thin": ((523.644, 957.617), (-6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E, thin-case keepout", 2)},
    "pdf/iphone-16-pro.pdf": {
        "front": ((293.081, 565.078), (2.0742, 0.0), (0.0, 2.0742), "front view", 1),
        "back": ((750.007, 565.078), (2.0742, 0.0), (0.0, 2.0742), "back view", 1),
        "left": ((185.425, 573.069), (2.0742, 0.0), (0.0, 2.0742), "left side", 1),
        "right": ((620.283, 565.078), (-2.0742, 0.0), (0.0, 2.0742), "right side", 1),
        "bottom": ((378.944, 118.885), (1.3829, 0.0), (0.0, 1.3829), "bottom view", 1),
        "front corner": ((564.09, 680.45), (2.7656, 0.0), (0.0, 2.7656), "detail A", 1),
        "bottom detail": ((607.34, 121.629), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((943.807, 670.952), (2.7656, 0.0), (0.0, 2.7656), "detail D", 1),
        "front detail": ((454.468, 296.092), (6.9143, 0.0), (0.0, 6.9143), "detail O", 3),
        "sensor detail": ((153.296, 648.863), (2.7656, 0.0), (0.0, 2.7656), "detail P", 3),
        "back antenna": ((146.313, 630.228), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 antenna view", 4),
        "back magsafe": ((478.954, 628.408), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 magsafe view", 4),
        "back keepouts": ((816.527, 628.408), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 keepout view", 4),
        "control typical": ((405.172, 1271.06), (-6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E, typical keepout", 2),
        "control thin": ((405.172, 884.72), (-6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E, thin-case keepout", 2)},
    "pdf/iphone-16-pro-max.pdf": {
        "front": ((298.486, 556.327), (2.0742, 0.0), (0.0, 2.0742), "front view", 1),
        "back": ((737.18, 556.327), (2.0742, 0.0), (0.0, 2.0742), "back view", 1),
        "left": ((172.87, 556.327), (2.0742, 0.0), (0.0, 2.0742), "left side", 1),
        "right": ((635.952, 556.327), (-2.0742, 0.0), (0.0, 2.0742), "right side", 1),
        "bottom": ((325.307, 110.141), (1.3829, 0.0), (0.0, 1.3829), "bottom view", 1),
        "front corner": ((582.252, 680.977), (2.7656, 0.0), (0.0, 2.7656), "detail A", 1),
        "bottom detail": ((518.069, 112.872), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((941.86, 658.522), (2.7656, 0.0), (0.0, 2.7656), "detail D", 1),
        "front detail": ((482.857, 315.87), (6.9143, 0.0), (0.0, 6.9143), "detail O", 3),
        "sensor detail": ((197.665, 632.906), (2.7656, 0.0), (0.0, 2.7656), "detail P", 3),
        "back antenna": ((113.732, 649.717), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 antenna view", 4),
        "back magsafe": ((465.887, 649.712), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 magsafe view", 4),
        "back keepouts": ((813.088, 649.712), (2.7656, 0.0), (0.0, 2.7656), "sheet 4 keepout view", 4),
        "control typical": ((400.778, 1348.938), (-6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E, typical keepout", 2),
        "control thin": ((400.778, 962.085), (-6.9143, 0.0), (0.0, 6.9143), "sheet 2 detail E, thin-case keepout", 2)},
    "pdf/iphone-14-plus.pdf": {
        "front": ((371.816, 481.318), (1.3829, 0.0), (0.0, 1.3829), "front view", 1),
        "back": ((762.926, 481.318), (1.3829, 0.0), (0.0, 1.3829), "back view", 1),
        "left": ((173.64, 481.318), (1.3829, 0.0), (0.0, 1.3829), "left side", 1),
        "right": ((637.333, 481.318), (-1.3829, 0.0), (0.0, 1.3829), "right side", 1),
        "bottom": ((371.816, 123.875), (1.3829, 0.0), (0.0, 1.3829), "bottom view", 1),
        "front corner": ((565.722, 668.32), (2.7656, 0.0), (0.0, 2.7656), "detail D", 1),
        "bottom detail": ((549.533, 150.918), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((958.188, 638.56), (2.7656, 0.0), (0.0, 2.7656), "detail A", 1),
        "front detail": ((-39.87, 670.44), (6.9105, 0.0), (0.0, 6.9105), "detail E", 2),
        "back antenna": ((446.278, 317.71), (1.3829, 0.0), (0.0, 1.3829), "sheet 2 antenna view", 2),
        "back magsafe": ((669.871, 317.71), (1.3829, 0.0), (0.0, 1.3829), "sheet 2 magsafe view", 2),
        "left antenna": ((307.1, 317.71), (-1.3829, 0.0), (0.0, 1.3829), "sheet 2 side view", 2),
        "back keepouts": ((213.19, 380.71), (6.9143, 0.0), (0.0, 6.9143), "detail K", 3)},
    "pdf/iphone-14-pro.pdf": {
        "front": ((340.277, 423.1), (1.3829, 0.0), (0.0, 1.3829), "front view", 1),
        "back": ((753.656, 423.1), (1.3829, 0.0), (0.0, 1.3829), "back view", 1),
        "left": ((153.062, 423.1), (1.3829, 0.0), (0.0, 1.3829), "left side", 1),
        "right": ((592.214, 423.1), (-1.3829, 0.0), (0.0, 1.3829), "right side", 1),
        "bottom": ((308.991, 93.328), (1.3829, 0.0), (0.0, 1.3829), "bottom view", 1),
        "front corner": ((563.72, 612.35), (2.7656, 0.0), (0.0, 2.7656), "detail A", 1),
        "bottom detail": ((554.741, 125.639), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((937.211, 593.533), (2.7656, 0.0), (0.0, 2.7656), "detail D", 1),
        "front detail": ((0.73, 647.374), (6.9105, 0.0), (0.0, 6.9105), "detail E", 2),
        "back antenna": ((426.787, 295.86), (1.3829, 0.0), (0.0, 1.3829), "sheet 2 antenna view", 2),
        "back magsafe": ((681.959, 295.86), (1.3829, 0.0), (0.0, 1.3829), "sheet 2 magsafe view", 2),
        "left antenna": ((239.398, 295.86), (-1.3829, 0.0), (0.0, 1.3829), "sheet 2 side view", 2),
        "back keepouts": ((311.27, 439.374), (6.9143, 0.0), (0.0, 6.9143), "detail K", 3),
        "sensor detail": ((926.547, 311.403), (2.7656, 0.0), (0.0, 2.7656), "detail F", 2)},
    "pdf/iphone-14-pro-max.pdf": {
        "front": ((372.156, 481.23), (1.38284, 0.0), (0.0, 1.38284), "front view", 1),
        "back": ((763.266, 481.23), (1.38284, 0.0), (0.0, 1.38284), "back view", 1),
        "left": ((173.675, 481.23), (1.38284, 0.0), (0.0, 1.38284), "left side", 1),
        "right": ((637.299, 481.23), (-1.38284, 0.0), (0.0, 1.38284), "right side", 1),
        "bottom": ((372.156, 123.91), (1.38284, 0.0), (0.0, 1.38284), "bottom view", 1),
        "front corner": ((566.4, 668.15), (2.7656, 0.0), (0.0, 2.7656), "detail A", 1),
        "bottom detail": ((550.237, 150.987), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((929.996, 652.819), (2.7656, 0.0), (0.0, 2.7656), "detail D", 1),
        "front detail": ((-18.05, 665.32), (6.9105, 0.0), (0.0, 6.9105), "detail E", 2),
        "back antenna": ((446.618, 317.617), (1.38284, 0.0), (0.0, 1.38284), "sheet 2 antenna view", 2),
        "back magsafe": ((670.213, 317.617), (1.38284, 0.0), (0.0, 1.38284), "sheet 2 magsafe view", 2),
        "left antenna": ((307.065, 317.617), (-1.38284, 0.0), (0.0, 1.38284), "sheet 2 side view", 2),
        "back keepouts": ((309.23, 488.49), (6.9143, 0.0), (0.0, 6.9143), "detail K", 3),
        "sensor detail": ((900.761, 305.985), (2.7656, 0.0), (0.0, 2.7656), "detail F", 2)},
    "pdf/iphone-14.pdf": {
        "front": ((340.228, 422.575), (1.38286, 0.0), (0.0, 1.38286), "front view", 1),
        "back": ((753.607, 422.575), (1.38286, 0.0), (0.0, 1.38286), "back view", 1),
        "left": ((153.027, 422.575), (1.38286, 0.0), (0.0, 1.38286), "left side", 1),
        "right": ((592.248, 422.575), (-1.38286, 0.0), (0.0, 1.38286), "right side", 1),
        "bottom": ((308.936, 93.296), (1.38288, 0.0), (0.0, 1.38288), "bottom view", 1),
        "bottom detail": ((554.634, 125.575), (2.7656, 0.0), (0.0, 2.7656), "detail C", 1),
        "back detail": ((937.12, 592.485), (2.7656, 0.0), (0.0, 2.7656), "detail D", 1),
        "front detail": ((-77.9175, 648.36), (6.9105, 0.0), (0.0, 6.9105), "detail E", 2),
        "back antenna": ((417.083, 295.334), (1.38286, 0.0), (0.0, 1.38286), "sheet 2 antenna view", 2),
        "back magsafe": ((689.765, 295.334), (1.38286, 0.0), (0.0, 1.38286), "sheet 2 magsafe view", 2),
        "left antenna": ((239.433, 295.334), (-1.38286, 0.0), (0.0, 1.38286), "sheet 2 side view", 2),
        "back keepouts": ((324.307, 392.052), (6.9143, 0.0), (0.0, 6.9143), "detail K", 3)},
    # upright form, y up. detail A plane (x from the dome edge, z); side (x from the
    # left edge, z); bottom and keepout views (x, y) about the outer circle's centre
    "pdf/airtag.pdf": {"detail A": ((359.56, 157.175), (7.0362, 0.0), (0.0, 7.0362), "detail A"),
                       "side": ((55.70, 91.61), (4.396, 0.0), (0.0, 4.396), "side view"),
                       "bottom": ((606.93, 372.855), (4.396, 0.0), (0.0, 4.396), "bottom view"),
                       "keepout": ((125.755, 241.605), (4.396, 0.0), (0.0, 4.396), "top view")},
}


# features each sheet draws as hatching, with no outline or a dashed one
HATCHED = {"pdf/iphone-x.pdf": {"connector keepout"}, "pdf/iphone-6-plus.pdf": {"connector keepout"},
           "pdf/iphone-6s.pdf": {"connector keepout"}, "pdf/iphone-6s-plus.pdf": {"connector keepout"},
           "pdf/iphone-7.pdf": {"connector keepout"}, "pdf/iphone-7-plus.pdf": {"connector keepout"},
           "pdf/iphone-8.pdf": {"connector keepout"}, "pdf/iphone-8-plus.pdf": {"connector keepout"},
           "pdf/iphone-5.pdf": {"connector keepout", "camera keepout, as a stadium"},
           "pdf/iphone-5c.pdf": {"connector keepout", "camera keepout, round camera and flash", "audio jack connector keepout"},
           "pdf/iphone-5s.pdf": {"connector keepout", "camera keepout, round camera and flash", "audio jack connector keepout",
                                 "home button keepout at the surface"},
           "pdf/iphone-xr.pdf": {"connector keepout", "camera turret keepout"},
           "pdf/iphone-xs.pdf": {"connector keepout"},
           "pdf/iphone-xs-max.pdf": {"connector keepout"}, "pdf/iphone-14.pdf": {"connector keepout"},
           "pdf/iphone-11.pdf": {"compass", "connector keepout"},
           "pdf/iphone-11-pro.pdf": {"compass", "connector keepout", "hall sensor upper", "hall sensor lower"},
           "pdf/iphone-11-pro-max.pdf": {"compass", "connector keepout", "hall sensor upper", "hall sensor lower"},
           "pdf/iphone-12.pdf": {"connector keepout"}, "pdf/iphone-13.pdf": {"connector keepout"},
           "pdf/iphone-12-mini.pdf": {"connector keepout"}, "pdf/iphone-12-pro.pdf": {"connector keepout"},
           "pdf/iphone-12-pro-max.pdf": {"connector keepout"}, "pdf/iphone-13-mini.pdf": {"connector keepout"},
           "pdf/iphone-13-pro.pdf": {"connector keepout"}, "pdf/iphone-13-pro-max.pdf": {"connector keepout"},
           "pdf/iphone-se-3rd-generation.pdf": {"connector keepout", "camera keepout, round both ends"},
           "pdf/iphone-14-plus.pdf": {"connector keepout"}, "pdf/iphone-14-pro.pdf": {"connector keepout"},
           "pdf/iphone-14-pro-max.pdf": {"connector keepout"}, "pdf/iphone-16e.pdf": {"connector keepout, drawn height"},
           "pdf/iphone-17e.pdf": {"connector keepout, drawn height"}}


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


def rounded_rect(c, length, width, r, vertical=False):
    """Rectangle with corner radius r: length along its axis, width across."""
    hx, hy = length / 2 - r, width / 2 - r
    pts = [(cx + r * math.cos(a), cy + r * math.sin(a))
           for cx, cy, a0 in ((hx, hy, 0), (-hx, hy, math.pi / 2), (-hx, -hy, math.pi), (hx, -hy, 1.5 * math.pi))
           for a in np.linspace(a0, a0 + math.pi / 2, max(4, int(math.pi / 2 * r / STEP)))]
    pts = path(pts, closed=True)
    return [(c[0] + y, c[1] + x) if vertical else (c[0] + x, c[1] + y) for x, y in pts]


def rounded_box(xs, ys, radii):
    """Box over xs by ys with its own radius at each corner, top left first and on
    clockwise, as a closed point list (last point not repeated)."""
    (x0, x1), (y0, y1) = sorted(xs), sorted(ys)
    tl, tr, br, bl = radii
    pts = []
    for cx, cy, r, a0 in ((x0 + tl, y1 - tl, tl, math.pi), (x1 - tr, y1 - tr, tr, math.pi / 2),
                          (x1 - br, y0 + br, br, 0.0), (x0 + bl, y0 + bl, bl, -math.pi / 2)):
        pts += [(cx + r * math.cos(a), cy + r * math.sin(a))
                for a in np.linspace(a0, a0 - math.pi / 2, max(2, int(math.pi / 2 * r / STEP) + 1))]
    return pts


def flat_box(xs, ys, radii, flats):
    """Box over xs by ys, its corners top left first and on clockwise; a corner with a flat
    is two 45 degree arcs of its radius joined by a straight of that length."""
    (x0, x1), (y0, y1) = sorted(xs), sorted(ys)
    pts = []
    for (ox, oy), rot, r, f in zip(((x0, y1), (x1, y1), (x1, y0), (x0, y0)), (2, 1, 0, 3), radii, flats):
        e = r + f / math.sqrt(2)   # the bottom right corner, inside to -x and +y; turned for the others
        n = max(2, int(math.pi / 4 * r / STEP) + 1)
        loc = ([(-r + r * math.cos(a), e + r * math.sin(a)) for a in np.linspace(0, -math.pi / 4, n)]
               + [(-e + r * math.cos(a), r + r * math.sin(a)) for a in np.linspace(-math.pi / 4, -math.pi / 2, n)])
        for _ in range(rot):
            loc = [(-v, u) for u, v in loc]
        pts += [(ox + u, oy + v) for u, v in loc]
    return pts


def rect_sides(x0, x1, y0, y1, keep=0.0):
    """The four sides of a box, each cut back by keep at both ends so an undimensioned
    corner radius is left out."""
    (x0, x1), (y0, y1) = sorted((x0, x1)), sorted((y0, y1))
    return (line((x0 + keep, y0), (x1 - keep, y0)) + line((x0 + keep, y1), (x1 - keep, y1))
            + line((x0, y0 + keep), (x0, y1 - keep)) + line((x1, y0 + keep), (x1, y1 - keep)))


# ---- builders: [(feature name, view, points, kind)], kind "line", "points", "contour"
# (closed, against its own outer contour) or "contour sides" (two sides of an opening
# whose length is not dimensioned, against the contour round it, sized across only) or
# "contour, centre lines left out" (as contour, where a centre line is drawn through it);
# hide: [(view, centre, diameter, feature name)] discs drawn over other lines in that view;
# a centre may be two end centres, for a stadium

def iphone(s, views):
    """Features of an se-3.json-shaped phone file. Features near the sensors, the
    camera and the connector go in the sheet's enlarged view of that plane where it
    has one."""
    if "states" in s:   # a hinged phone: bodies and states of its own
        return duo(s, views)
    b, out, hide = s["body"], [], []
    W, L, T = b["width"], b["length"], b["thickness"]
    add = lambda name, view, pts, kind="line": out.append((name, view, pts, kind))
    near = lambda plane: plane + " detail" if plane + " detail" in views else plane
    part = lambda plane, what: f"{plane} {what}" if f"{plane} {what}" in views else plane
    cs = s.get("button_cross_section", {})
    w = cs.get("width_across_thickness", cs.get("opening_width"))

    # outline: left out where the front view draws a side button or the connector
    # opening through the edge; those are measured in the side and bottom views
    corner = [tuple(p) for p in b["corner"]["dimensioned_points"]]
    spans = [((None, 0) if bt["side"] == "top" else (0 if bt["side"] == "left" else W, None),
              (bt["center_x"] if bt["side"] == "top" else bt["center_y"], bt["length"] / 2 + w))
             for bt in s.get("buttons", [])]
    ln = s.get("bottom_edge", {}).get("lightning") or s.get("bottom_edge", {}).get("usb_c")
    if ln:
        x0, x1 = ln["opening_x"]
        spans.append(((None, -L), ((x0 + x1) / 2, (x1 - x0) / 2 + ln["opening_height"])))
    on = lambda p, edge, mid, half: (abs(p[0] - edge[0]) < 1e-6 and abs(p[1] - mid) < half if edge[1] is None
                                     else abs(p[1] - edge[1]) < 1e-6 and abs(p[0] - mid) < half)
    traced = b["corner"].get("polyline")   # the corner traced off the drawing, where given
    edge = plan_outline(traced or spline(corner), W, L)
    ring = [p for p in path(edge, closed=True)
            if not any(on(p, edge, *m) for edge, m in spans)]
    ov = b.get("outline_view", "front")   # outline_view, where given: a back view, where the front view leaves corners undrawn
    add("outline, buttons and connector left out", ov, [(W - x, y) for x, y in ring] if ov.startswith("back") else ring)
    if corner:   # a sheet with no corner profile prints no points
        add("corner points", b["corner"].get("view", "front"), corner, "points")   # view, where given: the corner detail
    g = s.get("glass", {})
    if "front_glass_width" in g:
        gx, gy = (W - g["front_glass_width"]) / 2, (L - g.get("drawn_front_glass_length", g["front_glass_length"])) / 2   # drawn length, where given
        sides = rect_sides(gx, W - gx, -gy, -L + gy, 15)
        rs = s.get("top_edge", {}).get("receiver_slot") or {}
        if "center_x" in rs:   # the top edge bends round the receiver slot
            sides = [p for p in sides if not (abs(p[1] + gy) < 1e-6 and abs(p[0] - rs["center_x"]) < rs["width"] / 2)]
        add("front glass sides", "front", sides)
    d = s.get("display", {})
    if "top_to_active_area" in d:
        x0, y0 = d["side_to_active_area"], -d["top_to_active_area"]
        x1, y1 = x0 + d["active_area_width"], y0 - d["active_area_length"]
        sides = rect_sides(x0, x1, y0, y1, 10)
        if "cutout_width" in d:   # the top edge stops at the cutout and its fillets
            c0, c1 = W / 2 - d["cutout_width"] / 2 - d["cutout_radii"][0], W / 2 + d["cutout_width"] / 2 + d["cutout_radii"][0]
            sides = [p for p in sides if not (abs(p[1] - y0) < 1e-6 and c0 < p[0] < c1)]
        add("display active area sides", "front", sides)
    elif "housing_edge_to_active_area" in d:   # the same margin all round
        m = d["housing_edge_to_active_area"]
        sides = rect_sides(m, m + d["active_area_width"], -m, -m - d["active_area_length"],
                           d.get("drawn_corner_extent", 10))   # drawn_corner_extent, where given: how far the drawn corners run along each side
        nt = d.get("notch")
        if nt:   # the top edge stops at the notch and its fillets
            c0, c1 = W / 2 - nt["width"] / 2 - nt["corner_radii"][0], W / 2 + nt["width"] / 2 + nt["corner_radii"][0]
            sides = [p for p in sides if not (abs(p[1] + m) < 1e-6 and c0 < p[0] < c1)]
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
    nt = d.get("notch")
    if nt:   # corner_radii: the fillets at the active area's edge, then the notch's own corners
        y0, (r0, r1) = -d["housing_edge_to_active_area"], nt["corner_radii"]
        x0, x1, yb = W / 2 - nt["width"] / 2, W / 2 + nt["width"] / 2, y0 - nt["height"]
        add("display notch walls and floor", "front", line((x0, y0 - r0), (x0, yb + r1)) + line((x0 + r1, yb), (x1 - r1, yb))
            + line((x1, y0 - r0), (x1, yb + r1)))
    co = d.get("cutout")
    if isinstance(co, dict) and "y_top" in co and not co.get("type", "").startswith("notch"):   # an island inside the active area, drawn with round ends
        add("display island cutout, as a stadium", "front",
            obround((sum(co["x"]) / 2, (co["y_top"] + co["y_bottom"]) / 2), co["width"], co["depth"]))
    hb = s.get("home_button")
    if hb:   # drawn_diameter, where given, is the ring the sheet draws
        add("home button", "front", circle(hb["center"], hb.get("drawn_diameter", hb["diameter"])))
        if "keepout_at_surface_diameter" in hb and "home detail" in views:
            add("home button keepout at the surface", "home detail", circle(hb["center"], hb["keepout_at_surface_diameter"]))
    fs = s.get("front_sensors", {})
    rs = fs.get("receiver_slot")
    if rs:
        cx = rs.get("center_x", rs.get("right_end_x", 0) - rs["width"] / 2)
        add("receiver slot", near("front"), obround((cx, rs["center_y"]), rs["width"], rs["height"]))
    for key, owner in (("receiver_slot", s), ("receiver_keepout", fs)):   # outline, where given: [x, y] points traced off
        tro = owner.get(key)                                              # the drawing, where its ends are no simple shape
        if isinstance(tro, dict) and "outline" in tro and "view" in tro:
            add(f"{key.replace('_', ' ')}, traced outline", tro["view"], path([tuple(q) for q in tro["outline"]]))
    tr = s.get("receiver_slot")
    if isinstance(tr, dict) and "center" in tr and "view" in tr and "bottom_corner_radius" in tr:   # flat on the glass line:
        (cx, cy), r = tr["center"], tr["bottom_corner_radius"]   # its sides and rounded bottom, clear of the fillets at the top
        tw = tr.get("drawn_width", tr["width"])   # drawn_width, where given: the slot drawn below the glass line
        box = rounded_box((cx - tw / 2, cx + tw / 2), (cy + tr["height"] / 2, cy - tr["height"] / 2), (0.0, 0.0, r, r))
        add("receiver slot, sides and bottom", tr["view"],
            [p for p in path(box, closed=True) if p[1] < cy + tr["height"] / 2 - 0.3])
    elif isinstance(tr, dict) and "center" in tr and "view" in tr:   # drawn_width, where given: the slot the sheet draws
        add("receiver slot" + (", drawn width" if "drawn_width" in tr else ""), tr["view"],
            obround(tuple(tr["center"]), tr.get("drawn_width", tr["width"]), tr["height"]))
    rk = fs.get("receiver_keepout")
    if isinstance(rk, dict) and "top_y" in rk and "bottom_corner_radius" in rk:   # flat on the glass line, as the slot
        cy, r = rk["top_y"] - rk["height"] / 2, rk["bottom_corner_radius"]
        box = rounded_box((rk["center_x"] - rk["width"] / 2, rk["center_x"] + rk["width"] / 2), (rk["top_y"], cy - rk["height"] / 2), (0.0, 0.0, r, r))
        clip = rk.get("sampled_below_top", 0.3)   # sampled_below_top, where given: how far under the glass line the sides are sampled
        add("receiver keepout, sides and bottom", near("front"), [p for p in path(box, closed=True) if p[1] < rk["top_y"] - clip])
    ko = fs.get("camera_and_sensors_keepout")
    if ko:
        add("front sensor keepout", near("front"), obround((ko["center_x"], ko["center_y"]), ko["length"], ko["end_diameter"]))
    for key in ("proximity", "als"):
        f = fs.get(key, {})
        if "at_surface_view" in f:   # the sensor's cone at the surface, drawn in the given view
            add(f"{key.replace('als', 'ALS')} at the surface", f["at_surface_view"], circle(f["center"], f["at_surface"]))
    di = s.get("display", {}).get("dynamic_island")
    if isinstance(di, dict) and "view" in di:   # the cutout in the active area, a stadium, in the given view
        add("dynamic island, as a stadium", di["view"], obround(tuple(di.get("drawn_center", di["center"])), di["width"], di["height"]))   # drawn_center, where given: where the sheet draws it
    pr = fs.get("proximity_sensor", {})
    if "end_circles" in pr:   # two round ends of their own sizes joined by tangents
        hull = unary_union([Point(x, y).buffer(r, 64) for x, y, r in pr["end_circles"]]).convex_hull
        add("proximity keepout, round both ends", near("front"), path(list(hull.exterior.coords)[:-1], closed=True))
    fk = fs.get("front_camera_keepout", {})
    if "height" in fk and "corner_radius" in fk:
        add("front camera keepout", near("front"), rounded_rect(fk["center"], fk.get("drawn_width", fk["width"]), fk["height"],   # drawn_width and
                                                               fk.get("drawn_corner_radius", fk["corner_radius"])))   # drawn_corner_radius, where given: as the sheet draws it
    fo = fs.get("front_sensor", {})
    if "center_y" in fo:
        add("front sensor", near("front"), circle((fo["center_x"], fo["center_y"]), 2 * fo["radius"]))
    al = fs.get("als", {})
    if "end_radius" in al and "center_x" in al:   # a slot with round ends
        add("ALS keepout, as a stadium", near("front"), obround((al["center_x"], al["center_y"]), al["keepout_width"], al["keepout_height"]))
    if "top_y" in al and "left_x" in al:   # a rectangle hung from top_y
        x0, y0 = al["left_x"], al["top_y"]
        add("ALS keepout sides", near("front"), rect_sides(x0, x0 + al["keepout_width"], y0, y0 - al["keepout_height"]))
    if "keepout_height" in al and "center_y" in al and "corner_radius" in al:   # a rounded rectangle, drawn over the camera keepout
        c, aw = (al["center_x"], al["center_y"]), al.get("keepout_width", al.get("keepout_size"))
        add("ALS keepout", near("front"), rounded_rect(c, aw, al["keepout_height"], al["corner_radius"]))
        hide.append((near("front"), c, max(aw, al["keepout_height"]), "ALS keepout"))
    fc = fs.get("front_camera", {})
    if "fov_at_surface" in fc:
        add("front camera view at the surface", near("front"), circle(fc["center"], fc["fov_at_surface"]))

    xb = lambda c: (W - c[0], c[1])     # front-frame centre to the back plane
    rc = s.get("rear_camera", {})
    for f in rc.get("lenses", []):
        # drawn_diameter, where given: the outer ring the sheet draws, where it prints none or another size
        add(f["name"].replace("_", " "), near("back"), circle(xb(f["center"]), f.get("drawn_diameter") or f["diameter"]))
    lens = rc.get("lens", [])
    for f in [lens] if isinstance(lens, dict) else lens:   # the lens's outer ring; one lens may stand alone, not in a list
        add(f.get("name", "rear camera").replace("_", " "), near("back"), circle(xb(f["center"]), f["outer_diameter"]))
    for key in ("plateau", "plateau_glass", "turret_keepout"):   # square outlines whose corners are not arcs
        pl = rc.get(key)
        if isinstance(pl, dict) and "x_back" in pl:
            (x0, x1), (y0, y1) = sorted(pl["x_back"]), sorted(pl["y"])
            if "outline" in pl:   # [x_back, y] points traced off the drawing, where the drawn outline is no simple shape
                pts = path([tuple(q) for q in pl["outline"]], closed=True)
                if pl.get("outline_traced") == "far bottom corner":   # the others are its mirror: the phone's frame hides the near one
                    pts = [q for q in pts if q[0] >= (x0 + x1) / 2 and q[1] <= (y0 + y1) / 2]
                    add(f"camera {key.replace('_', ' ')}, middle of each side", near("back"), rect_sides(x0, x1, y0, y1, min(x1 - x0, y1 - y0) / 3))
                add(f"camera {key.replace('_', ' ')}, traced outline", pl.get("outline_view") or near("back"), pts)
            elif pl.get("shape") == "pill":   # a stadium, its round ends top and bottom
                add(f"camera {key.replace('_', ' ')}, as a stadium", near("back"),
                    obround(((x0 + x1) / 2, (y0 + y1) / 2), y1 - y0, x1 - x0, vertical=True))
            elif "corner_extent" in pl:   # the straight run of each side, corner_extent clear of each corner
                add(f"camera {key.replace('_', ' ')}, straight sides", near("back"), rect_sides(x0, x1, y0, y1, pl["corner_extent"]))
            else:   # the middle third of each side
                add(f"camera {key.replace('_', ' ')}, middle of each side", near("back"), rect_sides(x0, x1, y0, y1, min(x1 - x0, y1 - y0) / 3))
    if "plateau_lower_edge" in rc:   # a full-width plateau; its view where the detail cuts it off
        add("camera plateau lower edge, traced", rc.get("plateau_lower_edge_view") or near("back"), path([tuple(q) for q in rc["plateau_lower_edge"]]))
    ko = rc.get("turret", {}).get("keepout_diameters")
    if isinstance(ko, dict) and rc.get("lenses"):   # the back view draws the keepout's camera end over other lines
        hide.append(("back", xb(rc["lenses"][0]["center"]), ko["camera_end"], "camera keepout, camera end"))
    tu = rc.get("turret", {})
    if "camera_end_x_back" in tu:   # the keepout's camera end drawn round two centres, over the band edge
        ends = [(x, tu["camera_end_center_y"]) for x in tu["camera_end_x_back"]]
        name = "camera keepout, camera end, as a stadium"
        pts = obround(((ends[0][0] + ends[1][0]) / 2, ends[0][1]), ends[1][0] - ends[0][0] + ko["camera_end"], ko["camera_end"])
        if "flash_end_x_back" in tu:   # drawn as one outline round the camera end and the flash end circle
            name = "camera keepout, round both ends"
            hull = Polygon(pts + circle((tu["flash_end_x_back"], ends[0][1]), ko["flash_end"])).convex_hull
            pts = path(list(hull.exterior.coords)[:-1], closed=True)
        add(name, near("back"), pts)
        hide.append(("back", ends, ko["camera_end"], name))
    if "keepout_diameter" in tu:   # one round keepout round the turret
        add("camera turret keepout", near("back"), circle(xb(tu["center"]), tu["keepout_diameter"]))
    cb = rc.get("keepout_cones", {}).get("rear_camera", {})
    if "base_center" in cb:   # the keepout cone's base, drawn as a circle round the camera
        add("rear camera keepout cone base", near("back"), circle(xb(cb["base_center"]), cb["base_diameter"]))
    for key in ("note_8_marker", "compass"):
        mk = rc.get(key)
        if mk:
            c, name = (mk["x_back"], mk.get("center_y", mk.get("drawn_center_y"))), key.replace("_", " ")
            add(name, "back", circle(c, mk["drawn_diameter"]))
            hide.append(("back", c, mk["drawn_diameter"], name))
    for key in ("flash", "rear_mic", "rear_sensor"):
        if key in rc:   # drawn_diameter, drawn_x_back and view, where given: the circle the sheet draws, and where
            f = rc[key]
            c = (f["drawn_x_back"], f["center"][1]) if "drawn_x_back" in f else xb(f["center"])
            if "outline" in f:   # [x_back, y] points traced off the drawing, where the drawn outline is no simple shape
                add(key.replace("_", " ") + ", traced outline", f.get("view", near("back")), path([tuple(q) for q in f["outline"]], closed=True))
            elif "length" in f and "corner_radius" in f:   # a rounded rectangle: length across unless axis y
                add(key.replace("_", " "), f.get("view", near("back")),
                    rounded_rect(c, f["length"], f["width"], f["corner_radius"], vertical=f.get("axis") == "y"))
            elif "length" in f:   # a slot: length across, width down the product; with axis y, length down the product
                add(key.replace("_", " ") + ", as a stadium", f.get("view", near("back")),
                    obround(c, f["length"], f["width"], vertical=f.get("axis") == "y"))
            else:
                add(key.replace("_", " "), f.get("view", near("back")), circle(c, f.get("drawn_diameter", f["diameter"])))
    if "island" in rc:
        i = rc["island"]
        v = i.get("axis", "y") == "y"   # long axis down the product unless given as x
        ln, wd = i.get("drawn_length", i["length"]), i.get("drawn_width", i["width"])
        add("camera island, as a stadium", near("back"), obround(xb(i["center"]), ln, wd, vertical=v))
        for k in ("inner", "outer"):
            o = rc.get("keepout", {}).get(k)
            if o:
                add(f"camera keepout {k}, centred on the island", near("back"),
                    obround(xb(i["center"]), o["length"], o["end_diameter"], vertical=v))
    ko = rc.get("keepout", {})
    if ko.get("shape") == "stadium":   # one stadium round camera, flash and mic, ends and sides given
        c = (sum(ko["x_back"]) / 2, sum(ko["y"]) / 2)
        add("camera keepout, as a stadium", near("back"), obround(c, ko["length"], ko["width"]))
        for e in zip(edge, edge[1:] + edge[:1]):   # its hatching also stops on the outline, mirrored to the back
            hide.append((near("back"), [(W - x, y) for x, y in e], 0.0, "outline"))
    if ko.get("shape") in ("two circles", "three circles"):   # the hull of circles round the camera and the flash
        hull = MultiPolygon([Polygon(circle((c["x_back"], c["y"]), 2 * c["radius"])) for c in ko["circles"]]).convex_hull
        add("camera keepout, round camera and flash", near("back"), [tuple(q) for q in hull.exterior.coords[:-1]])
        for e in zip(edge, edge[1:] + edge[:1]):   # its hatching also stops on the outline, mirrored to the back
            hide.append((near("back"), [(W - x, y) for x, y in e], 0.0, "outline"))
    for h in s.get("hall_sensors", []):
        if "drawn_diameter" in h:
            name = f"hall sensor {h['name']}"
            add(name, "back", circle(xb(h["center"]), h["drawn_diameter"]))
            hide.append(("back", xb(h["center"]), h["drawn_diameter"], name))
    wc = s.get("wireless_charging")
    if wc:
        add("wireless charging", "back", circle((W - wc["center_x"], wc["center_y"]), wc["diameter"]))
    ms = s.get("magsafe")
    if ms:
        c = xb(ms["center"])
        iz = ms["inner_zone"]
        if "side_flats" in iz:   # the circle cut by straight sides, x_back and y of the flats
            (fa, fb), (ya, yb) = sorted(iz["side_flats"]["x_back"]), sorted(iz["side_flats"]["y"])
            add("magsafe inner zone, flat sides", part("back", "magsafe"),
                [p for p in circle(c, iz["diameter"]) if fa < p[0] < fb] + line((fa, ya), (fa, yb)) + line((fb, ya), (fb, yb)))
        elif "drawn_below_y" in iz:   # the circle drawn only below the band's top edge, where it crosses it
            add("magsafe inner zone, below the band edge", part("back", "magsafe"),
                [p for p in circle(c, iz["diameter"]) if p[1] < iz["drawn_below_y"] - 0.05])
        else:
            add("magsafe inner zone", part("back", "magsafe"), circle(c, iz["diameter"]))
        oz = ms.get("outer_zone") or {}
        if "arc_center" in oz:   # only the arc below the full width band, inside the product
            ac = xb(oz["arc_center"])
            add("magsafe outer zone arc", part("back", "magsafe"),
                [p for p in circle(ac, 2 * oz["radius"]) if p[1] < ac[1] and 0.05 < p[0] < W - 0.05])
    cp = s.get("compass")
    if isinstance(cp, dict) and "drawn_diameter" in cp:   # the circle the sheet draws, in the given back view
        add("compass", part("back", cp.get("view", "")), circle(xb(cp["center"]), cp["drawn_diameter"]))
    ck = s.get("camera_keepout_region")
    if ck and "x_back" in ck:   # its sides inside the product
        (x0, x1), (y0, y1) = sorted(ck["x_back"]), sorted(ck["y"])
        add("camera keepout region edges", part("back", "magsafe"),
            [p for p in rect_sides(x0, x1, y0, y1, 1.0) if 0.05 < p[0] < W - 0.05 and -L + 0.05 < p[1] < -0.05])
    for k in s.get("rear_glass_keepouts") or []:
        if "edges" in k:   # [x_back, y] end pairs: the straight runs the sheet draws, in the given back view
            add(f"rear glass {k['name'].replace('_', ' ')} straight edges", part("back", k.get("view", "keepouts")),
                [p for a, b in k["edges"] for p in line(tuple(a), tuple(b))])
            continue
        if "corner_flats" in k:   # a corner with a flat: two 45 degree arcs of its radius joined by a straight of that length
            (cx, cy), w2, h2 = (k.get("drawn_x_back", k["x_back"]), k["center"][1]), k["width"] / 2, k["height"] / 2
            add(f"rear glass {k['name'].replace('_', ' ')}", part("back", "keepouts"),
                path(flat_box((cx - w2, cx + w2), (cy - h2, cy + h2), k.get("corner_radii") or [k["corner_radius"]] * 4, k["corner_flats"]),
                     closed=True))
            continue
        add(f"rear glass {k['name'].replace('_', ' ')}", part("back", "keepouts"),
            rounded_rect((k.get("drawn_x_back", k["x_back"]), k["center"][1]), k["width"], k["height"], k["corner_radius"]))   # drawn_x_back, where given: the centre line the sheet draws
    uz, zone = s.get("uniform_thickness_zone") or {}, None
    if "blocks" in uz:   # overlapping rounded boxes, drawn as the outline of their union
        zone = unary_union([Polygon(rounded_box(bk["x_back"], bk["y"], bk["corner_radii"])) for bk in uz["blocks"]])
        for z in getattr(zone, "geoms", [zone]):   # blocks that do not touch make an outline each
            add("uniform thickness zone outline", part("back", "antenna"), path(list(z.exterior.coords)[:-1], closed=True))
    regions = s.get("antenna_keepouts", {}).get("regions", [])
    boxes = [(sorted(r["x_back"]), sorted(r["y"])) for r in regions if "x_back" in r]
    for reg in regions:
        if "outline" in reg:   # a stepped outline, [x_back, y] corners: its sides inside the product, less where the zone covers them
            covered = zone.buffer(STEP) if zone is not None else None
            fillets = [(q[:2], q[2]) for q in reg["outline"] if len(q) > 2]   # [x_back, y, r]: a filleted corner, left out within r
            pts = [p for p in path([tuple(q[:2]) for q in reg["outline"]], closed=True)
                   if 0.05 < p[0] < W - 0.05 and -L + 0.05 < p[1] < -0.05 and not (covered is not None and covered.contains(Point(p)))
                   and not any(math.dist(p, c) < r for c, r in fillets)]
            add(f"antenna {reg['name'].replace('_', ' ')} outline", part("back", "antenna"), pts)
            continue
        if "edges" in reg:   # [x_back, y] end pairs: the straight runs the sheet draws, clear of what covers them
            add(f"antenna {reg['name'].replace('_', ' ')} edges", part("back", "antenna"),
                [p for a, b in reg["edges"] for p in line(tuple(a), tuple(b))])
            continue
        if "x_back" not in reg:
            y = [v for v in reg["y"] if -L < v < 0][0]
            add(f"antenna {reg['name'].replace('_', ' ')} edge", "back", line((10, y), (W - 10, y)))
            continue
        # the region's sides inside the product, cut back by its largest corner radius (1 mm where none is given), less where another region covers them
        (x0, x1), (y0, y1) = sorted(reg["x_back"]), sorted(reg["y"])
        inside = lambda p, bx: bx[0][0] + 0.05 < p[0] < bx[0][1] - 0.05 and bx[1][0] + 0.05 < p[1] < bx[1][1] - 0.05
        pts = [p for p in rect_sides(x0, x1, y0, y1, max(reg.get("corner_radii") or [1.0]))
               if 0.05 < p[0] < W - 0.05 and -L + 0.05 < p[1] < -0.05 and not any(inside(p, bx) for bx in boxes)]
        if pts:
            add(f"antenna {reg['name'].replace('_', ' ')} edges", part("back", "antenna"), pts)

    sa = s.get("side_antenna_keepout")
    if sa:   # in the side view: depth across the thickness, centred centre_from_front_glass in from the front
        z = -sa["centre_from_front_glass"]
        add("side antenna keepout sides", part(sa["side"], "antenna"),
            rect_sides(z - sa["depth"] / 2, z + sa["depth"] / 2, sa["center_y"] - sa["length"] / 2, sa["center_y"] + sa["length"] / 2, 0.5))

    be = s.get("bottom_edge", {})
    p = be.get("ports")
    if p:
        for g in ("left_group", "right_group"):
            x0, x1 = p[g]["x_span"]
            for z in p.get("rows_z", [p.get("centre_z")]):   # rows_z, where given: one row of holes at each
                dia = p[g].get("diameter", p.get("diameter"))   # a group's own hole size, where given
                for x in np.linspace(x0 + dia / 2, x1 - dia / 2, p[g]["count"]):
                    add(f"ports, {g.replace('_', ' ')}", p[g].get("view", "bottom"), circle((x, z), dia))   # view, where given: another view of the bottom
    sp = be.get("speaker_ports", {})
    for x in sp.get("centres", []):   # drawn_diameter, where given, is the ring the sheet draws
        add("speaker ports and mics", "bottom", circle((x, sp["centre_z"]), sp.get("drawn_diameter", sp["diameter"])))
    sc = be.get("screws")
    if sc:
        z, name = (sc["centre_z"], "screws") if "centre_z" in sc else (-T / 2, "screws, at the midplane")
        for x in sc["x"]:   # depth, where not given: the midplane, as the ports
            add(name, "bottom", circle((x, z), sc["diameter"]))
            for v in {"bottom", near("bottom")}:   # drawn in the bottom view and its detail
                hide.append((v, (x, z), sc["diameter"], name))
    ln = be.get("lightning")
    if ln:
        x0, x1 = ln.get("drawn_opening_x", ln["opening_x"])   # the drawn opening, where given
        add("lightning opening", near("bottom"), obround(((x0 + x1) / 2, ln["opening_centre_z"]), x1 - x0, ln["opening_height"]))
        k = ln["recommended_connector_keepout"]
        if "center_x" in k:
            c = (k["center_x"], -k["center_z_from_front"])
            add("connector keepout", near("bottom"), rounded_rect(c, k["width"], k["height"], k["corner_radius"])
                if "corner_radius" in k else obround(c, k["width"], k["height"]))
    uc = be.get("usb_c")
    if uc:
        x0, x1 = uc["opening_x"]
        c = ((x0 + x1) / 2, uc["opening_centre_z"])
        add("usb-c opening, as a stadium", near("bottom"), obround(c, x1 - x0, uc["opening_height"]))
        k = uc["recommended_connector_keepout"]   # centred on the opening unless placed
        c = (k.get("center_x", c[0]), -k["center_z_from_front"] if "center_z_from_front" in k else c[1])
        add("connector keepout" + (", drawn size" if "drawn_width" in k else ", drawn height" if "drawn_height" in k else ""), near("bottom"),
            rounded_rect(c, k.get("drawn_width", k["width"]), k.get("drawn_height", k["height"]), k["corner_radius"]))   # drawn_width and drawn_height, where given: as the sheet draws it
    if "audio_jack" in be:
        j = be["audio_jack"]
        add("audio jack", "bottom", circle((j["center_x"], -(T - j["center_from_back"])), j["diameter"]))
        if "connector_keepout_diameter" in j and "jack detail" in views:
            add("audio jack connector keepout", "jack detail",
                circle((j["center_x"], -(T - j["center_from_back"])), j["connector_keepout_diameter"]))
    ep = b.get("edge_profile")
    for x in (0.0, W) if ep and ep.get("pairing") else ():
        sgn = 1 if x == 0 else -1   # [x offset, z from the midplane] pairs
        add("edge profile points", "bottom", [(x + sgn * o, -T / 2 + z) for o, z in ep["pairing"]], "points")
    for x in (0.0, W) if ep and "front_half" in ep else ():
        sgn = 1 if x == 0 else -1
        z0 = -ep.get("datum_from_front", T / 2)   # z measured from this datum, where given; else the midplane
        add("edge profile points", "bottom", [(x + sgn * o, z0 + z) for o, z in ep["front_half"]]
            + [(x + sgn * o, z0 - z) for o, z in ep["back_half"]], "points")
    f0, f1 = b.get("drawn_face_x", (10, W - 10))   # where the bottom view draws the faces straight, where given
    add("front and back faces", "bottom", line((f0, 0), (f1, 0)) + line((f0, -T), (f1, -T)))

    for bt in s.get("buttons", []):
        name, y = bt["name"].replace("_", " "), bt.get("center_y")
        if bt["side"] == "top":   # in the top view: x along the edge, z into the body
            add(f"{name}, as a stadium", "top", obround((bt["center_x"], bt["center_z"]), bt["length"], bt["height"]), "contour")
        elif bt.get("round"):
            add(f"{name}, as a circle", bt["side"], circle((cs["centre_z"], y), bt["length"]), "contour")
        elif bt["name"] == "ring_silent_switch" and "switch_pocket" in cs:   # the pocket the switch sits in
            pk = cs["switch_pocket"]   # drawn_centre_from_front, where given: where the sheet draws it
            c = (-pk.get("drawn_centre_from_front", pk["centre_from_front"]), y)
            if "drawn_corner_radius" in pk:   # the corners the sheet draws, where given; drawn_width, drawn_length: the outline drawn round the printed size
                add(f"{name} pocket", bt["side"], rounded_rect(c, pk.get("drawn_length", bt["length"]), pk.get("drawn_width", pk["width"]),
                                                               pk["drawn_corner_radius"], vertical=True),
                    "contour, centre lines left out")
            else:
                add(f"{name} pocket, as a stadium", bt["side"], obround(c, bt["length"], pk["width"], vertical=True), "contour")
        elif bt["name"] == "ring_silent_switch":
            sw = cs["switch"]
            z0, z1 = [-v for v in sw.get("slot_z_drawn", sw["slot_z_from_face"])]   # the drawn slot, where given
            c = ((z0 + z1) / 2, y)
            if sw.get("drawn_joined_to_extension_lines"):   # no loop of its own to find: each sample to the nearest drawn line
                add(f"{name} slot, to the nearest drawn line", bt["side"],
                    rounded_rect(c, bt["length"], z0 - z1, sw["slot_corner_radius"], vertical=True))
            elif "slot_corner_radius" in sw:
                add(f"{name} slot", bt["side"], rounded_rect(c, bt["length"], z0 - z1, sw["slot_corner_radius"], vertical=True), "contour")
            else:
                add(f"{name} slot, as a stadium", bt["side"], obround(c, bt["length"], z0 - z1, vertical=True), "contour")
        elif "width_across_thickness" in cs:
            lead = bt.get("drawn_joined_to_leader")   # the leader arrow touches the outline: each sample to the nearest drawn line
            add(f"{name}, as a stadium" + (", to the nearest drawn line" if lead else ""), bt.get("view", bt["side"]),   # view, where given: another view of that side
                obround((cs["centre_z"], y), bt.get("drawn_length", bt["length"]),   # drawn_length, where given: the outline the sheet draws
                        bt.get("width_across_thickness", w), vertical=True), "line" if lead else "contour")
        else:   # the width is the opening's, the length the button's: the opening's sides only
            h = bt["length"] / 2 - w / 2
            add(f"{name} opening sides", bt["side"], line((cs["centre_z"] + w / 2, y + h), (cs["centre_z"] + w / 2, y - h))
                + line((cs["centre_z"] - w / 2, y + h), (cs["centre_z"] - w / 2, y - h)), "contour sides")
    cc = s.get("camera_control") or {}
    if "center_zy" in cc:   # its keepouts, in the side views of their own: z across, y down the product
        c, tk, th = tuple(cc["center_zy"]), cc.get("typical_keepout", {}), cc.get("thin_case_keepout", {})
        if "view" in tk:
            add("camera control typical keepout", tk["view"], rounded_rect(c, tk["length"], tk["width"], tk["corner_radius"], vertical=True))
        if "view" in th:
            for part_ in ("outer", "inner"):
                add(f"camera control thin-case keepout, {part_}, as a stadium", th["view"],
                    obround(c, th[part_]["length"], th[part_]["width"], vertical=True))
    st = s.get("sim_tray")
    if st:   # depth, where not given: the midplane; drawn_y, where given, is the drawn tray's ends
        y0, y1 = st.get("drawn_y", (st["center_y"] + st["length"] / 2, st["center_y"] - st["length"] / 2))
        c = (st.get("centre_z", -T / 2), (y0 + y1) / 2)
        if st.get("drawn_joined_to_leader"):   # the leader arrow touches the outline: each sample to the nearest drawn line
            add("sim tray, as a stadium, to the nearest drawn line" + ("" if "centre_z" in st else " at the midplane"), st["side"],
                obround(c, y0 - y1, st["width"], vertical=True))
        elif "corner_radius" in st:
            add("sim tray, as a rounded rectangle" + ("" if "centre_z" in st else " at the midplane"), st["side"],
                rounded_rect(c, y0 - y1, st["width"], st["corner_radius"], vertical=True), "contour")
        else:
            add("sim tray, as a stadium" + ("" if "centre_z" in st else " at the midplane"), st["side"],
                obround(c, y0 - y1, st.get("width", st.get("width_across_thickness")), vertical=True), "contour")
    overall = [("width", W, ov, "outline, buttons and connector left out", 0),
               ("length", L, ov, "outline, buttons and connector left out", 1),
               ("thickness", T, "bottom", "front and back faces", 1)]
    return out, overall, hide


def duo(s, views):
    """Features of a hinged phone file (states and bodies, duo.json-shaped): the folded front,
    bottom and back views, the corner details and the open inner display."""
    out, hide = [], []
    add = lambda name, view, pts, kind="line": out.append((name, view, pts, kind))
    fo, op = s["states"]["folded"], s["states"]["open"]
    W, L = fo.get("drawn_width", fo["width"]), fo.get("drawn_length", fo["length"])   # drawn sizes, where given: the outline the sheet draws
    # folded outline: the hinge edge at x 0, the free corners off detail A set against the drawn free edge;
    # the hinge corners are left out here and checked by their marks in detail AY
    fc = [(fo["width"] - x, y) for x, y in s["free_corner"]["dimensioned_points"]][::-1]
    arc = spline(fc)
    ru, rv = max(u for u, _ in fc), min(v for _, v in fc)
    hx, hy = s["hinge"]["corner"]["dimensioned_points"][-1][0], s["hinge"]["corner"]["dimensioned_points"][0][1]
    ring = (line((hx, 0), (W - ru, 0)) + path([(W - u, v) for u, v in arc][::-1]) + line((W, rv), (W, -L - rv))
            + path([(W - u, -L - v) for u, v in arc]) + line((W - ru, -L), (hx, -L)) + line((0, -L - hy), (0, hy)))
    add("folded outline, hinge corners left out", "front", ring)
    add("free corner points", s["free_corner"]["view"], [tuple(q) for q in s["free_corner"]["dimensioned_points"]], "marks")
    add("hinge corner points", s["hinge"]["corner"]["view"], [tuple(q) for q in s["hinge"]["corner"]["dimensioned_points"]], "marks")
    g, d = s["glass"], s["outer_display"]
    m = g["housing_to_glass"]   # glass and display margins are measured from the free edge, the top and the bottom
    add("glass sides", "front", rect_sides(W - m - g["width"], W - m, -m, -m - g["length"], 15))
    m = d["housing_to_active_area"]
    add("outer display active area sides", "front",
        rect_sides(d["hinge_to_active_area"], d["hinge_to_active_area"] + d["active_area_width"], -m, -m - d["active_area_length"], 10))
    m = d["housing_to_max_case_occlusion"]
    add("max case occlusion sides", "front", rect_sides(d["hinge_to_max_case_occlusion"], W - m, -m, -L + m, 10))
    fcam = s["front_camera"]
    add("front camera", "front", circle(fcam["center"], fcam["diameter"]))

    be = s["bottom_edge"]
    p = be["ports"]
    for gname in ("left_group", "right_group"):   # drawn_diameter, where given: the ring the sheet draws
        for x in p[gname]["x"]:
            add(f"ports, {gname.replace('_', ' ')}", "bottom", circle((x, p["centre_z"]), p[gname].get("drawn_diameter", p["diameter"])))
    sc = be["screws"]
    for z in sc["rows_z"]:
        for x in sc["x"]:
            add("screws", "bottom", circle((x, z), sc["diameter"]))
    uc = be["usb_c"]
    x0, x1 = uc["opening_x"]
    add("usb-c opening, as a stadium", "bottom detail",
        obround(((x0 + x1) / 2, uc["opening_centre_z"]), x1 - x0, uc.get("drawn_opening_height", 0)))
    k = uc["recommended_connector_keepout"]
    add("connector keepout, as a stadium, drawn size", "bottom detail",
        obround(((x0 + x1) / 2, k.get("drawn_center_z", uc["opening_centre_z"])), k.get("drawn_width", k["width"]), k.get("drawn_height", k["height"])))
    for c in [((x, z), sc["diameter"]) for z in sc["rows_z"] for x in sc["x"]]:   # screw heads are drawn over the keepout's hatching
        hide.append(("bottom detail", c[0], c[1], "screws"))
    h = fo.get("drawn_half_thickness", fo["half_thickness"])
    f0, f1 = 10.0, W - 10.0
    add("front and back faces", "bottom", line((f0, h), (f1, h)) + line((f0, -h), (f1, -h)))

    rc = s["rear_camera"]
    for f in rc["lenses"]:
        add(f["name"].replace("_", " "), "back detail", circle(f["center_back"], f["diameter"]))
    add("flash", "back detail", circle(rc["flash"]["center_back"], rc["flash"]["diameter"]))
    mic = rc["rear_mic"]
    add("rear mic, as a stadium", "back detail", obround(tuple(mic["center_back"]), mic["length"], mic["width"]))
    il = rc["island"]
    (a0, a1), (y0, y1) = il.get("drawn_straight_x_back", il["x_back"]), sorted(il["y"])
    add("camera island, straight sides", "back detail", line((a0, y0), (a1, y0)) + line((a0, y1), (a1, y1)))
    add("camera island end marks", "back detail", [(il["x_back"][1], rc["end_marks_drawn_y"]), (rc["island_outer_end_x_back"], rc["end_marks_drawn_y"])], "marks")

    OW, OL = op.get("drawn_width", op["width"]), op.get("drawn_length", op["length"])
    cx = s["hinge"]["centers_of_rotation"]["x"]   # the hinge where the halves meet, between the centres of rotation, left out
    add("open outline, straight sides, hinge left out", "open",
        [q for q in rect_sides(0, OW, 0, OL, 15) if not min(cx) < q[0] - OW / 2 < max(cx)])
    di = s["inner_display"]
    m = di.get("drawn_housing_to_active_area", di["housing_to_active_area"])
    add("inner display active area sides", "open", rect_sides(m, OW - m, m, OL - m, 15))
    add("inner front camera", "open", circle(di["front_camera"]["center"], di["front_camera"]["diameter"]))
    overall = [("folded width", fo["width"], "front", "folded outline, hinge corners left out", 0),
               ("folded length", fo["length"], "front", "folded outline, hinge corners left out", 1),
               ("thickness of the two halves", 2 * fo["half_thickness"], "bottom", "front and back faces", 1),
               ("open width", op["width"], "open", "open outline, straight sides, hinge left out", 0),
               ("open length", op["length"], "open", "open outline, straight sides, hinge left out", 1)]
    return out, overall, hide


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
    return out, overall, []


BUILDERS = {"iphone": iphone, "airtag": airtag}


# ---- measuring

PAGE = 10000.0   # form units each later sheet of a many-sheet drawing is moved along form x


def flatten(segs):
    """Curves as polylines of 12 chords, doubled until no chord's middle is more than SAG
    off the curve."""
    out = []
    for s in segs:
        n = 12
        while True:
            part = body_check.flatten([s], n)
            if s[0] == "l":
                break
            m = np.array([q[1] for q in body_check.flatten([s], 2 * n)[1::2]])   # the curve halfway along each chord
            a, b = np.array([q[1] for q in part]), np.array([q[2] for q in part])
            if dist(m, a, b).max() <= SAG:
                break
            n *= 2
        out += part
    return out


def drawing_segments(pdf, sheets=None):
    """The drawing's segments: of its largest stream, or with sheets, of the form each
    of those pages draws, sheet n moved n * PAGE along form x."""
    doc = geom.load(str(pdf))
    if sheets is None:
        return flatten(geom.segments(doc, geom.streams(doc)[0]))
    out = []
    for n in sheets:
        for xref, *_ in doc[n].get_xobjects():
            out += [(k, *[(x + n * PAGE, y) for x, y in pts]) for k, *pts in flatten(geom.segments(doc, xref))]
    return out


class Sheet:
    """views: name to (origin, u, v, label), or (origin, u, v, label, sheet) on a
    drawing of several sheets, sheet the page number its form is on."""
    def __init__(self, segs, views, hatch=45):
        self.hatch = hatch
        self.a = np.array([s[1] for s in segs], float)
        self.b = np.array([s[2] for s in segs], float)
        self.views = {k: (np.array(v[0], float) + (v[4] * PAGE if len(v) > 4 else 0.0, 0.0), np.array(v[1:3], float).T)
                      for k, v in views.items()}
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

    def own_contour(self, view, pts, axes, reach=(SEARCH, SEARCH), centre_lines=False):
        """The outer loop the sheet draws round a feature, as plane points: drawn segments
        wholly inside the feature's box widened by reach, grouped by shared endpoints;
        of the groups round the feature's centre whose size on axes is within 0.5 mm of
        the feature's, the largest, joined with the other groups that touch it within GAP
        while the size stays within 0.5 mm; its outermost edge. None when no group
        qualifies. centre_lines: segments that lie on the feature's centre lines are left out."""
        p = np.asarray(pts, float)
        lo, hi = p.min(0), p.max(0)
        c, pad = (lo + hi) / 2, np.array(reach)
        a, b = self.to_plane(view, self.a), self.to_plane(view, self.b)
        inside = (np.minimum(a, b) >= lo - pad).all(1) & (np.maximum(a, b) <= hi + pad).all(1)
        if centre_lines:
            inside &= ~((abs(a - c) < 0.01) & (abs(b - c) < 0.01)).any(1)
        k = np.where(inside)[0]
        segs = [("l", tuple(self.a[i]), tuple(self.b[i])) for i in k]
        if not segs:
            return None
        _, index = geom.components(segs)
        group = np.array([index[geom._key(s[1])] for s in segs])
        dots = leader_dots(a, b, k, group)
        best = None
        for g in np.unique(group):
            if g in dots:
                continue
            m = k[group == g]
            q = np.vstack([a[m], b[m]])
            size = q.max(0) - q.min(0)
            if (q.min(0) < c).all() and (q.max(0) > c).all() and all(abs(size[i] - (hi - lo)[i]) <= 0.5 for i in axes):
                if best is None or np.prod(size) > best[0]:
                    best = (np.prod(size), m)
        if best is None:
            return None
        shape = lambda m: MultiLineString([[tuple(u), tuple(v)] for u, v in zip(a[m], b[m])]).buffer(GAP)
        m, lines = best[1], shape(best[1])
        pieces = {g: shape(k[group == g]) for g in np.unique(group) if g not in dots}
        grown = True
        while grown:
            grown = False
            for g, piece in list(pieces.items()):
                if np.isin(k[group == g], m).all() or not piece.intersects(lines):
                    continue
                joined = lines.union(piece)
                x0, y0, x1, y1 = joined.bounds
                size = np.array([x1 - x0, y1 - y0]) - 2 * GAP
                if all(abs(size[i] - (hi - lo)[i]) <= 0.5 for i in axes):
                    m, lines, grown = np.concatenate([m, k[group == g]]), joined, True
                del pieces[g]
        lines = max(getattr(lines, "geoms", [lines]), key=lambda g: g.area)
        inner = Polygon(lines.exterior).buffer(-GAP)
        ring = max(getattr(inner, "geoms", [inner]), key=lambda g: g.area).exterior.segmentize(STEP)
        return np.asarray(ring.coords)

    def mark_centres(self, view, pts):
        """Centres, plane mm, of the point marks within the window of a feature: crosses drawn as
        12-corner outlines of short axis lines (MARK long and wide in form units), found by their
        short pieces alone, so lines the cross sits on do not join them."""
        p = np.asarray(pts, float)
        lo, hi = p.min(0) - WINDOW, p.max(0) + WINDOW
        a, b = self.to_plane(view, self.a), self.to_plane(view, self.b)
        d = self.b - self.a
        ln = np.hypot(d[:, 0], d[:, 1])
        k = np.flatnonzero((np.minimum(a, b) >= lo).all(1) & (np.maximum(a, b) <= hi).all(1)
                           & (ln >= 0.3) & (ln <= 3.0) & ((abs(d[:, 0]) < 1e-3) | (abs(d[:, 1]) < 1e-3)))
        if not len(k):
            return np.zeros((0, 2))
        segs = [("l", tuple(self.a[i]), tuple(self.b[i])) for i in k]
        _, index = geom.components(segs)
        group = np.array([index[geom._key(sg[1])] for sg in segs])
        out = []
        for g in np.unique(group):
            m = k[group == g]
            q = np.vstack([self.a[m], self.b[m]])
            size = q.max(0) - q.min(0)
            if len(m) >= 6 and (abs(size - MARK) < 0.25 * MARK).all():
                out.append((q.min(0) + q.max(0)) / 2)
        return self.to_plane(view, np.array(out)) if out else np.zeros((0, 2))

    def hatch_ends(self, view, pts):
        """Ends of the sheet's hatch lines (45 degrees unless set) within the window of a feature, plane mm."""
        p = np.asarray(pts, float)
        lo, hi = p.min(0) - WINDOW, p.max(0) + WINDOW
        a, b = self.to_plane(view, self.a), self.to_plane(view, self.b)
        d = b - a
        angle = np.degrees(np.arctan2(d[:, 1], d[:, 0])) % 90
        k = ((np.minimum(a, b) >= lo).all(1) & (np.maximum(a, b) <= hi).all(1)
            & (np.hypot(d[:, 0], d[:, 1]) >= HATCH) & (abs(angle - self.hatch) < 2))
        # a hatch line stands alone: a segment that meets another end to end at a slight bend is part of a drawn curve
        near = (np.minimum(a, b) >= lo - 1).all(1) & (np.maximum(a, b) <= hi + 1).all(1)
        ends, turn = np.vstack([a[near], b[near]]), np.tile(np.degrees(np.arctan2(d[near, 1], d[near, 0])) % 180, 2)
        for i in np.flatnonzero(k):
            own = np.degrees(np.arctan2(d[i, 1], d[i, 0])) % 180
            for e in (a[i], b[i]):
                j = np.hypot(*(ends - e).T) < 1e-3
                bend = abs((turn[j] - own + 90) % 180 - 90)
                if ((bend > 2) & (bend < 20)).any():
                    k[i] = False
            # nor is it the base of an arrowhead: two equal, longer sides joining its ends at a tip
            ln, sa, sb = np.hypot(d[i, 0], d[i, 1]), a[near], b[near]
            for p, q in ((sa, sb), (sb, sa)):
                at = np.hypot(*(p - a[i]).T) < 1e-3
                for tip in q[at]:
                    side = np.hypot(*(tip - a[i]))
                    back = np.hypot(*(np.vstack([sa, sb]) - b[i]).T) < 1e-3
                    other = np.vstack([sb, sa])[back]
                    if side > ln and (np.hypot(*(other - tip).T) < 1e-3).any() and abs(np.hypot(*(tip - b[i])) - side) < 0.02 * side:
                        k[i] = False
        # a hatch line broken for a moment, where a centre line crosses it, does not end there:
        # ends with a collinear piece's end within 0.1 mm are left out
        ends, seg = np.vstack([a[k], b[k]]), np.tile(np.arange(int(k.sum())), 2)
        u = np.tile(d[k] / np.hypot(d[k, 0], d[k, 1])[:, None], (2, 1))
        keep = np.ones(len(ends), bool)
        for i, e in enumerate(ends):
            w = ends - e
            j = (np.hypot(*w.T) < 0.1) & (seg != seg[i]) & (abs(u[i, 0] * w[:, 1] - u[i, 1] * w[:, 0]) < 0.01)
            if j.any():
                keep[i] = False
        return ends[keep]

    def measure(self, view, pts, kind):
        """Deviations in mm and where each was taken, plane points, by kind."""
        p = np.asarray(pts, float)
        if kind in ("line", "points"):
            return self.deviation(view, p), p
        if kind == "marks":   # each point to the centre of the cross the sheet marks it with
            c = self.mark_centres(view, p)
            d = np.hypot(*(p[:, None, :] - c[None, :, :]).transpose(2, 0, 1)).min(1) if len(c) else np.full(len(p), np.inf)
            return np.where(d <= WINDOW, d, np.inf), p
        closed = np.vstack([p, p[:1]])
        if kind == "hatch":
            ends = self.hatch_ends(view, p)
            d = dist(ends, closed[:-1], closed[1:])
            return d[d <= WINDOW], ends[d <= WINDOW]
        sides = kind == "contour sides"
        ring = self.own_contour(view, p, (0,) if sides else (0, 1), (SEARCH, REACH) if sides else (SEARCH, SEARCH),
                                kind == "contour, centre lines left out")
        if ring is None:
            return np.full(len(p), np.inf), p
        d = dist(p, ring[:-1], ring[1:])
        if sides:
            return d, p
        return np.concatenate([d, dist(ring, closed[:-1], closed[1:])]), np.vstack([p, ring])

    def extent(self, view, pts, axis):
        """Size along a plane axis of the drawn lines under the samples: each sample's
        closest drawn point, within the window, taken in the plane."""
        q, a, b = self.nearby(view, pts)
        foot, d = dist(q, a, b, feet=True)
        foot = self.to_plane(view, foot[d / self.scale(view) <= WINDOW])
        return float(np.ptp(foot[:, axis])) if len(foot) > 1 else None


def leader_dots(a, b, k, group):
    """Groups that draw a filled leader dot: closed circles, five or more about one
    centre, each within 0.11 mm of the next in radius from the outer ring in to one within
    0.3 mm of the centre; and the dot's outer ring where the leader line joins it."""
    circles = []
    for g in np.unique(group):
        m = k[group == g]
        q = np.vstack([a[m], b[m]])
        c = q.mean(0)
        r = np.hypot(*(q - c).T)
        if len(m) >= 8 and r.max() - r.min() < 0.005 and r.mean() > 0:
            circles.append((g, c, r.mean()))
    out = set()
    for g, c, r in circles:
        ring = sorted(rr for _, cc, rr in circles if np.hypot(*(cc - c)) < 0.01)
        desc, n = ring[::-1], 1   # from the outer ring in; inner rings may be cut by a centre line
        while n < len(desc) and desc[n - 1] - desc[n] <= 0.11:
            n += 1
        if n >= 5 and desc[n - 1] <= 0.3:
            out.add(g)
    rims = {}   # each dot's centre and outer ring
    for g, c, r in circles:
        if g in out:
            key = tuple(np.round(c, 2))
            rims[key] = (c, max(r, rims.get(key, (c, 0.0))[1]))
    for g in np.unique(group):   # the dot's outer ring where the leader line joins it: mostly on one circle just outside
        if g in out or not rims:
            continue
        q = np.vstack([a[k[group == g]], b[k[group == g]]])
        for c, rim in rims.values():
            d = np.hypot(*(q - c).T)
            R = np.median(d)
            if rim < R <= rim + 0.11 and (abs(d - R) < 0.005).mean() >= 0.8:
                out.add(g)
                break
    return out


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
        if kind in ("points", "marks"):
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
    feats, overall, hide = BUILDERS[path.parent.name](s, views)
    feats = [(n, v, p, "hatch" if n in HATCHED.get(src, ()) else k) for n, v, p, k in feats]
    if args.shift:
        name, dx, dy = args.shift[0], float(args.shift[1]), float(args.shift[2])
        assert any(f[0] == name for f in feats), f"no feature named {name}"
        feats = [(n, v, [(x + dx, y + dy) for x, y in p] if n == name else p, k) for n, v, p, k in feats]
    pages = sorted({v[4] for v in views.values() if len(v) > 4})
    sheet = Sheet(drawing_segments(ROOT / src, pages or None), views, HATCH_ANGLE.get(src, 45))

    tol = s.get("general_tolerance")
    tol = tol[0]["tol"] if isinstance(tol, list) else tol
    why = "sheet tolerance" if tol is not None else "--limit, the sheet has none"
    if isinstance(tol, dict):   # a tolerance by decimal places: the overall sizes are printed to two
        tol, limit, why = tol["x.xx"], args.limit, "--limit, the sheet's tolerance goes by decimal places"
    else:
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
        d, p, n = rows.setdefault((name, view), ([], [], [0]))
        dev, at = sheet.measure(view, pts, kind)
        hidden = np.zeros(len(at), bool)
        for plane, c, dia, owner in hide:
            if owner != name and view == plane:   # c a centre, or the two end centres of a stadium
                a, b = np.reshape(np.asarray(c, float), (-1, 2))[[0, -1]]
                hidden |= dist(at, a[None], b[None]) < dia / 2 + STEP
        d.extend(dev[~hidden].tolist())
        p.extend(at[~hidden].tolist())
        n[0] += int(hidden.sum())
    print(f"\n{'feature':<48}{'view':<12}{'max':>7}{'mean':>7}  {'worst at':<17}samples")
    for (name, view), (d, p, (hid,)) in rows.items():
        d = np.array(d)
        if not len(d):
            print(f"  {name:<46}{sheet.label[view]:<12}  nothing to measure")
            worst.append((name, math.inf))
            continue
        if np.isinf(d).all():
            print(f"  {name:<46}{sheet.label[view]:<12}  nothing drawn within {WINDOW} mm")
            worst.append((name, math.inf))
            continue
        miss = int(np.isinf(d).sum())
        fin = np.where(np.isfinite(d), d, -1)
        at = p[int(fin.argmax())]
        over = "   over limit" if d.max() > limit else ""
        print(f"  {name:<46}{sheet.label[view]:<12}{fin.max():7.3f}{d[np.isfinite(d)].mean():7.3f}  "
              f"{at[0]:7.2f} {at[1]:8.2f} {len(d)}" + (f", {miss} with nothing drawn near" if miss else "")
              + (f", {hid} hidden" if hid else "") + over)
        worst.append((name, float(d.max())))
    bad = [n for n, v in worst if v > limit]
    print(f"\nlimit {limit} mm ({why}); "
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
