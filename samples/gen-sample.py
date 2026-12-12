#!/usr/bin/env python3
"""Write cad.place's showcase sample: an original single-board computer in its case.

  ~/local/venvs/build123d/bin/python gen-sample.py [--out DIR]

Writes DIR/sample-case.stp (the assembly: named parts in four groups, colours per
part) and DIR/sample-panel.dxf (the case's connector-side panel, dimensioned, on
layers). Every number is our own; nothing is a product's outline. Needs build123d
(and the ezdxf it brings) in a venv:
python3 -m venv ~/local/venvs/build123d && ~/local/venvs/build123d/bin/pip install build123d
"""
import argparse
import math
import re
import sys
from pathlib import Path

from build123d import (Align, Axis, Box, Color, Compound, Cylinder, Pos, Rectangle, Rot, Text,
                       export_step, fillet)

MIN = (Align.MIN, Align.MIN, Align.MIN)
CEN_XY = (Align.CENTER, Align.CENTER, Align.MIN)

# ---- the numbers (mm). The case's outside is 100 x 70; z is up from the case's floor ----
CASE_L, CASE_W, BASE_H, LID_H, WALL, FLOOR, TOP = 100.0, 70.0, 16.0, 14.0, 2.0, 3.0, 2.0
BOARD_X0, BOARD_Y0, BOARD_L, BOARD_W, BOARD_T = 5.0, 5.0, 90.0, 60.0, 1.6
STANDOFF_H = 6.0                                 # (two 4 mm screws meet in it with 0.6 mm between them)
BOARD_Z = FLOOR + STANDOFF_H                     # the board's underside
TOPSIDE = BOARD_Z + BOARD_T                      # its top, where the parts sit
HOLES = [(4.0, 4.0), (86.0, 4.0), (4.0, 56.0), (86.0, 56.0)]   # mounting holes, board coordinates
HOLE_D, SCREW_D, HEAD_D, HEAD_H, SCREW_L = 2.7, 2.5, 4.5, 2.0, 4.0
SCREW = 'Screw M2.5x4'


def at(x, y):
    """board coordinates to the case's"""
    return BOARD_X0 + x, BOARD_Y0 + y


def named(shape, label, rgb):
    shape.label = label
    shape.color = Color(*rgb)
    return shape


def group(label, children):
    return Compound(label=label, children=children)


# ---- colours (sRGB 0-1) ----
GRAPHITE, LIGHT, PCB, CHIP, ALU = (0.17, 0.18, 0.20), (0.86, 0.87, 0.89), (0.07, 0.36, 0.22), (0.12, 0.12, 0.13), (0.74, 0.76, 0.79)
STEEL, BRASS, RUBBER, GOLD, WHITE = (0.55, 0.57, 0.60), (0.80, 0.64, 0.28), (0.08, 0.08, 0.08), (0.85, 0.68, 0.25), (0.96, 0.96, 0.96)
BLUE, LED_GREEN, CLEAR, BRAND = (0.12, 0.33, 0.75), (0.20, 0.85, 0.35), (0.80, 0.90, 0.95), (0.898, 0.282, 0.302)

# ---- the connectors: (label, board x0, y0, length x, width y, height, colour) ----
# (they overhang the board's edge by 2 mm, into the case's cut-outs; the right-hand three keep
# 1 mm or more from the M2.5 screw heads at the board's corners: y 6.25 to 53.75 is free; and
# 2 mm or more from each other, so the case keeps a 1 mm rib between their cut-outs)
CONNECTORS = [
    ('USB-A 1', 75.0, 6.5, 17.0, 13.0, 7.0, STEEL),
    ('USB-A 2', 75.0, 21.5, 17.0, 13.0, 7.0, STEEL),
    ('Ethernet', 71.0, 36.5, 21.0, 16.0, 13.5, STEEL),
    ('HDMI', 18.0, -2.0, 15.0, 11.0, 6.0, STEEL),
    ('USB-C', 42.0, -2.0, 9.0, 7.5, 3.2, STEEL),
]
# each one's socket mouth in its outward face: (width across, height, depth, height of its floor
# above the board, corner radius)
MOUTHS = {
    'USB-A 1': (12.0, 5.0, 9.0, 1.0, 0.0),
    'USB-A 2': (12.0, 5.0, 9.0, 1.0, 0.0),
    'Ethernet': (11.0, 8.5, 7.0, 2.0, 0.0),
    'HDMI': (13.0, 4.0, 7.0, 1.0, 0.0),
    'USB-C': (8.2, 2.4, 6.0, 0.4, 1.1),
}
CLEAR_GAP = 0.5        # each cut-out's margin round its connector


def case_box(h):
    outer = Box(CASE_L, CASE_W, h, align=MIN)
    return fillet(outer.edges().filter_by(Axis.Z), 4.0)


def inner_box(h, z0):
    inner = Pos(WALL, WALL, z0) * Box(CASE_L - 2 * WALL, CASE_W - 2 * WALL, h, align=MIN)
    return fillet(inner.edges().filter_by(Axis.Z), 2.0)


def cutouts():
    """each connector's envelope through the wall it faces"""
    out = []
    for _, x0, y0, lx, wy, h, _c in CONNECTORS:
        gx, gy = at(x0, y0)
        if x0 + lx > BOARD_L:          # the right-hand wall
            out.append(Pos(CASE_L - WALL - 1, gy - CLEAR_GAP, TOPSIDE - CLEAR_GAP)
                       * Box(WALL + 2, wy + 2 * CLEAR_GAP, h + 2 * CLEAR_GAP, align=MIN))
        else:                           # the front wall
            out.append(Pos(gx - CLEAR_GAP, -1, TOPSIDE - CLEAR_GAP)
                       * Box(lx + 2 * CLEAR_GAP, WALL + 2, h + 2 * CLEAR_GAP, align=MIN))
    return out


def screw():
    """an M2.5 x 6 cap screw with a hex socket: the head below z 0, the shank above it"""
    head = Pos(0, 0, -HEAD_H) * Cylinder(HEAD_D / 2, HEAD_H, align=CEN_XY)
    hexsock = Pos(0, 0, -HEAD_H - 0.01) * Cylinder(1.0, 1.2, align=CEN_XY)
    shank = Cylinder(SCREW_D / 2, SCREW_L, align=CEN_XY)
    return head + shank - hexsock


def make_case():
    base = case_box(BASE_H) - inner_box(BASE_H, FLOOR)
    for hx, hy in HOLES:                # screw holes and their counterbores, from below
        x, y = at(hx, hy)
        base -= Pos(x, y, -1) * Cylinder(HOLE_D / 2, FLOOR + 2, align=CEN_XY)
        base -= Pos(x, y, -1) * Cylinder(HEAD_D / 2 + 0.3, HEAD_H + 1, align=CEN_XY)
    for c in cutouts():
        base -= c
    base = named(base, 'Base', GRAPHITE)

    lid = Pos(0, 0, BASE_H) * (case_box(LID_H) - inner_box(LID_H - TOP + 1, -1))   # (from 1 below its rim to its top's underside)
    for c in cutouts():
        lid -= c
    fx, fy = FAN_AT
    top = BASE_H + LID_H
    for k in range(6):                  # the vent over the fan: six slots, as long as its circle allows
        y = -8.75 + 3.5 * k
        lid -= Pos(fx, fy + y, top - TOP - 1) * Box(2 * math.sqrt(13.0 ** 2 - y ** 2), 2.0, TOP + 2, align=CEN_XY)
    for dx, dy in FAN_HOLES:
        lid -= Pos(fx + dx, fy + dy, top - TOP - 1) * Cylinder(1.2, TOP + 2, align=CEN_XY)
    lx, ly = at(*LED_AT)
    lid -= Pos(lx, ly, top - TOP - 1) * Cylinder(1.7, TOP + 2, align=CEN_XY)
    lid = named(lid, 'Lid', LIGHT)

    pipe = named(Pos(lx, ly, TOPSIDE + 0.8) * Cylinder(1.5, top - TOPSIDE - 0.8, align=CEN_XY), 'Light pipe', CLEAR)
    foot = Cylinder(4.0, 1.5, align=CEN_XY)
    feet = [named(Pos(x, y, -1.5) * foot, 'Foot', RUBBER) for x, y in ((22, 12), (78, 12), (22, 58), (78, 58))]
    return group('Case', [base, lid, pipe, *feet])


SOC_AT, LED_AT = (32.0, 30.0), (10.0, 50.0)
FAN_AT = at(*SOC_AT)
FAN_HOLES = [(-12.0, -12.0), (12.0, -12.0), (-12.0, 12.0), (12.0, 12.0)]


def make_board():
    pcb = Pos(BOARD_X0, BOARD_Y0, BOARD_Z) * Box(BOARD_L, BOARD_W, BOARD_T, align=MIN)
    for hx, hy in HOLES:
        x, y = at(hx, hy)
        pcb -= Pos(x, y, BOARD_Z - 1) * Cylinder(HOLE_D / 2, BOARD_T + 2, align=CEN_XY)
    pcb = named(pcb, 'PCB', PCB)
    sx, sy = at(*SOC_AT)
    soc = named(Pos(sx, sy, TOPSIDE) * Box(14, 14, 1.2, align=CEN_XY), 'SoC', CHIP)
    rams = [named(Pos(*at(52, y), TOPSIDE) * Box(10, 12, 1.0, align=CEN_XY), f'RAM {i}', CHIP)
            for i, y in ((1, 22.0), (2, 38.0))]
    conns, tongues = [], []
    tongue = Box(8.0, 11.0, 1.8, align=MIN)                  # a USB-A socket's blue tongue, one shape
    for label, x0, y0, lx, wy, h, col in CONNECTORS:
        body = Pos(*at(x0, y0), TOPSIDE) * Box(lx, wy, h, align=MIN)
        mw, mh, md, mz, mr = MOUTHS[label]
        gx, gy = at(x0, y0)
        if x0 + lx > BOARD_L:          # faces +x: the mouth cut in from its right-hand end
            m = Pos(gx + lx - md, gy + (wy - mw) / 2, TOPSIDE + mz) * Box(md + 1, mw, mh, align=MIN)
        else:                           # faces -y
            m = Pos(gx + (lx - mw) / 2, gy - 1, TOPSIDE + mz) * Box(mw, md + 1, mh, align=MIN)
        if mr:
            m = fillet(m.edges().filter_by(Axis.Y), mr)
        conns.append(named(body - m, label, col))
        if label.startswith('USB-A'):
            tongues.append(named(Pos(gx + lx - md, gy + (wy - 11.0) / 2, TOPSIDE + mz + 2.6) * tongue, 'USB tongue', BLUE))
    hdr_x, hdr_y = at(16.0, 51.0)
    header = named(Pos(hdr_x, hdr_y, TOPSIDE) * Box(51, 5, 2.5, align=MIN), 'Header', CHIP)
    # the 40 pins: one pin's shape placed 40 times (one shape in the file, read as 40 instances)
    pin = Box(0.64, 0.64, 9.0, align=CEN_XY)
    pins = group('Header pins', [named(Pos(hdr_x + 1.27 + 2.54 * col, hdr_y + 1.23 + 2.54 * row, TOPSIDE - 0.5) * pin, 'Pin', GOLD)
                                 for col in range(20) for row in range(2)])
    led = named(Pos(*at(*LED_AT), TOPSIDE) * Box(1.6, 0.8, 0.6, align=CEN_XY), 'LED', LED_GREEN)
    # the silkscreen: one flat face on the board's top (a "flat sheet" in the viewer), a white
    # label with the words knocked out of it (the letters' own islands left green)
    plate = Rectangle(21.0, 5.6, align=(Align.MIN, Align.MIN)) - Pos(1.3, 1.2) * Text(
        'cad.place', font_size=3.2, align=(Align.MIN, Align.MIN))
    face = max(plate.faces(), key=lambda f: f.area)
    silk = named(Pos(*at(4.5, 41.0), TOPSIDE + 0.01) * face, 'Silkscreen', WHITE)
    return group('Board', [pcb, soc, *rams, *conns, *tongues, header, pins, led, silk])


def make_cooling():
    fx, fy = FAN_AT
    z = TOPSIDE + 1.2
    hs = Pos(fx, fy, z) * Box(18, 18, 1.5, align=CEN_XY)
    for k in range(7):
        hs += Pos(fx - 7.5 + 2.5 * k, fy, z + 1.5) * Box(1.0, 18, 6.0, align=CEN_XY)
    heatsink = named(hs, 'Heatsink', ALU)
    top = BASE_H + LID_H - TOP
    fz = top - 7.0
    frame = Pos(fx, fy, fz) * Box(30, 30, 7, align=CEN_XY) - Pos(fx, fy, fz - 1) * Cylinder(14, 9, align=CEN_XY)
    for dx, dy in FAN_HOLES:
        frame -= Pos(fx + dx, fy + dy, fz - 1) * Cylinder(1.2, 9, align=CEN_XY)
    rotor = Pos(fx, fy, fz + 1) * Cylinder(5.5, 5, align=CEN_XY)
    for k in range(7):
        blade = Pos(fx, fy, fz + 3.5) * Rot(0, 0, 360 / 7 * k) * Pos(9.0, 0, 0) * Rot(28, 0, 0) * Box(8.5, 5.5, 0.8)
        rotor += blade
    # (two solids, each named: as one shape their bodies had no names, "mesh 63" in the parts list)
    fan = group('Fan', [named(frame, 'Fan frame', CHIP), named(rotor, 'Fan rotor', CHIP)])
    lid_top = BASE_H + LID_H
    fs = Pos(0, 0, lid_top) * Cylinder(2.0, 1.4, align=CEN_XY) + Pos(0, 0, lid_top - 6.0) * Cylinder(1.0, 6.0, align=CEN_XY)
    screws = [named(Pos(fx + dx, fy + dy, 0) * fs, 'Fan screw', STEEL) for dx, dy in FAN_HOLES]
    return group('Cooling', [heatsink, fan, *screws])


def make_hardware():
    # (each one shape placed four or eight times: the file holds it once)
    hexa = Cylinder(2.5 / math.cos(math.pi / 6), STANDOFF_H, align=CEN_XY)
    # (a hexagon: a cylinder cut by three pairs of flats)
    for a in (0, 60, 120):
        for s in (-1, 1):
            hexa -= Rot(0, 0, a) * Pos(s * (2.5 + 5), 0, 0) * Box(10, 20, STANDOFF_H * 3, align=CEN_XY)
    hexa -= Pos(0, 0, -1) * Cylinder(SCREW_D / 2, STANDOFF_H + 2, align=CEN_XY)
    sc = screw()
    parts = [named(Pos(*at(hx, hy), FLOOR) * hexa, 'Standoff', BRASS) for hx, hy in HOLES]
    for hx, hy in HOLES:
        x, y = at(hx, hy)
        parts.append(named(Pos(x, y, HEAD_H) * sc, SCREW, STEEL))                       # up through the floor
        parts.append(named(Pos(x, y, TOPSIDE) * Rot(180, 0, 0) * sc, SCREW, STEEL))    # down through the board
    return group('Hardware', parts)


def panel_dxf(path):
    """the right-hand panel (the connector side) as a dimensioned drawing"""
    import ezdxf
    ezdxf.options.write_fixed_meta_data_for_testing = True   # (no save time or random ids in the header)
    doc = ezdxf.new('R2010', setup=True)
    doc.units = ezdxf.units.MM                    # $INSUNITS 4: millimetres (ezdxf's default is metres)
    doc.header['$MEASUREMENT'] = 1
    # (ezdxf's EZDXF style reads metres as centimetres; here mm, text 2 high, "17" not "17.0")
    ds = {'dimlfac': 1.0, 'dimtxt': 2.0, 'dimasz': 1.5, 'dimexo': 1.0, 'dimexe': 1.5, 'dimgap': 0.8,
          'dimdec': 1, 'dimzin': 8, 'dimtad': 1}
    for name, colour in (('OUTLINE', 7), ('CUTOUTS', 1), ('CENTER', 3), ('DIMS', 5), ('TITLE', 8)):
        doc.layers.add(name, color=colour)
    doc.layers.get('CENTER').dxf.linetype = 'CENTER'
    msp = doc.modelspace()
    W, H = CASE_W, BASE_H + LID_H                # the panel seen from outside: y across, z up
    msp.add_lwpolyline([(0, 0), (W, 0), (W, H), (0, H)], close=True, dxfattribs={'layer': 'OUTLINE'})
    msp.add_line((0, BASE_H), (W, BASE_H), dxfattribs={'layer': 'OUTLINE', 'linetype': 'DASHED'})
    for label, x0, y0, lx, wy, h, _c in CONNECTORS:
        if x0 + lx <= BOARD_L:
            continue
        gy = BOARD_Y0 + y0
        u0, u1 = gy - CLEAR_GAP, gy + wy + CLEAR_GAP   # seen from outside (from +x), y runs left to right
        v0, v1 = TOPSIDE - CLEAR_GAP, TOPSIDE + h + CLEAR_GAP
        msp.add_lwpolyline([(u0, v0), (u1, v0), (u1, v1), (u0, v1)], close=True, dxfattribs={'layer': 'CUTOUTS'})
        msp.add_text(label, height=1.6, dxfattribs={'layer': 'TITLE'}).set_placement(((u0 + u1) / 2, v1 + 1.5), align=ezdxf.enums.TextEntityAlignment.BOTTOM_CENTER)
        dim = msp.add_linear_dim(base=(u0, -6), p1=(u0, v0), p2=(u1, v0), dimstyle='EZDXF', override=ds, dxfattribs={'layer': 'DIMS'})
        dim.render()
        msp.add_line(((u0 + u1) / 2, v0 - 2), ((u0 + u1) / 2, v1 + 2), dxfattribs={'layer': 'CENTER'})
    for base, p1, p2 in (((0, -14), (0, 0), (W, 0)),):
        msp.add_linear_dim(base=base, p1=p1, p2=p2, dimstyle='EZDXF', override=ds, dxfattribs={'layer': 'DIMS'}).render()
    msp.add_linear_dim(base=(W + 8, 0), p1=(W, 0), p2=(W, H), angle=90, dimstyle='EZDXF', override=ds, dxfattribs={'layer': 'DIMS'}).render()
    msp.add_linear_dim(base=(-8, 0), p1=(0, 0), p2=(0, BASE_H), angle=90, dimstyle='EZDXF', override=ds, dxfattribs={'layer': 'DIMS'}).render()
    tb = (0, -34)
    msp.add_lwpolyline([(tb[0], tb[1]), (W, tb[1]), (W, tb[1] + 12), (tb[0], tb[1] + 12)], close=True, dxfattribs={'layer': 'TITLE'})
    msp.add_text('Case, connector side, seen from outside', height=2.2, dxfattribs={'layer': 'TITLE'}).set_placement((2, tb[1] + 7))
    msp.add_text('cad.place sample  |  mm  |  scale 1:1', height=1.6, dxfattribs={'layer': 'TITLE'}).set_placement((2, tb[1] + 2.5))
    doc.saveas(path)


# parts that overlap by design: each pin passes through the header's body and into the board
FITS = {('Header', 'Pin'), ('PCB', 'Pin')}


def interference(model):
    """every pair of solids that overlap by more than 0.001 mm^3, less FITS: [(a, b, mm^3)]"""
    leaves = []

    def walk(s):
        if s.children:
            for c in s.children:
                walk(c)
        elif s.solids():
            leaves.append(s)
    walk(model)
    boxes = [s.bounding_box() for s in leaves]
    out = []
    for i, a in enumerate(leaves):
        for j in range(i + 1, len(leaves)):
            b, ba, bb = leaves[j], boxes[i], boxes[j]
            if any(tuple(ba.min)[k] >= tuple(bb.max)[k] or tuple(bb.min)[k] >= tuple(ba.max)[k] for k in range(3)):
                continue
            if tuple(sorted((a.label, b.label))) in FITS:
                continue
            v = (a & b).volume
            if v > 1e-3:
                out.append((a.label, b.label, round(v, 3)))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--out', default=str(Path(__file__).resolve().parent))
    ap.add_argument('--check', action='store_true', help='only report the parts that overlap (exit 1 if any)')
    a = ap.parse_args()
    out = Path(a.out)
    model = group('Single-board computer in its case', [make_case(), make_board(), make_cooling(), make_hardware()])
    # (a sample that shows CAD must not have parts in each other: checked on every build, about 3 s;
    # it found the fan 1 mm into the lid and two screws meeting in each standoff)
    bad = interference(model)
    for x, y, v in bad:
        print(f'OVERLAP {x} / {y}: {v} mm^3')
    print(f'{len(bad)} overlapping pair(s)')
    if bad or a.check:
        return 1 if bad else 0
    out.mkdir(parents=True, exist_ok=True)
    # (no 2-D copies of each edge on its faces: readers rebuild them, and they were a third of the file)
    export_step(model, str(out / 'sample-case.stp'), write_pcurves=False)
    # (the header's time fixed: a rebuild's diff is the model's own)
    stp = out / 'sample-case.stp'
    stp.write_text(re.sub(r"(FILE_NAME\('[^']*',')[^']*'", r"\g<1>2026-01-01T00:00:00'", stp.read_text(), count=1))
    panel_dxf(str(out / 'sample-panel.dxf'))
    for f in ('sample-case.stp', 'sample-panel.dxf'):
        print(f'wrote {out / f} ({(out / f).stat().st_size:,} bytes)')


if __name__ == '__main__':
    sys.exit(main())
