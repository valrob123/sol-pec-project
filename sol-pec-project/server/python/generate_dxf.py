#!/usr/bin/env python3
"""
generate_dxf.py
----------------
Generates an AutoCAD-compatible DXF drawing containing both the Schedule of
Loads (SOL) panel schedule table AND a professional Single Line Diagram
(SLD) for the panelboard, compliant with PEC 2017 presentation conventions.

Usage:
    python generate_dxf.py <input_json_path> <output_dxf_path>

Column arrangement — single-phase panel:
    Ckt# | Description | Qty | HP | VA | Voltage | AMP | OCPD[AT, AF, KAIC,
    Type, Pole] | Wire | Ground | Conduit

Column arrangement — three-phase panel:
    Ckt# | Description | Qty | HP | VA | Voltage | AMPERE[AN, BN, CN, 3-PH]
    | OCPD[AT, AF, KAIC, Type, Pole] | Wire | Ground | Conduit

"AMPERE" (3-phase only) and "OCPD" (Overcurrent Protective Device) are each
drawn as merged group headers spanning their sub-columns, exactly like a
real panel schedule.

The Single Line Diagram shows, top to bottom: service entrance -> meter ->
main circuit breaker -> panelboard bus -> branch circuits. Odd-numbered
circuits branch to the left of the bus, even-numbered circuits branch to
the right — the standard physical layout convention for a panelboard.

The input JSON is expected to have the shape produced by the SOL-PEC React
frontend (see client/src/services/api.js -> exportToDXF payload). Key
fields used here: projectName, panelName, voltage, phase, loads[] (each
with circuitNo, description, quantity, hp, isMotor, connectedVA,
voltageLabel, current, currentA/B/C, current3P, breakerSize, ampFrame,
kaic, breakerType, pole, wireSize, groundSize, conduitSize), totalQty,
totalConnectedVA, totalDemandCurrent, mainCBCurrent, mainCBRecommended,
mainAmpFrame, mainKAIC, mainBreakerType, feederConductor, feederGround,
feederConduit, phaseLoadVA, calculationSheet{mainSteps}.

This script has no external dependencies beyond `ezdxf` (see
server/requirements.txt) and never raises silently: all failures print a
clear message to stderr and exit with a non-zero status so the calling
Node.js process can surface a meaningful error to the user.
"""

import json
import re
import sys
import os

try:
    import ezdxf
    from ezdxf.enums import TextEntityAlignment
except ImportError:
    print(
        "ERROR: The 'ezdxf' package is not installed. Run: pip install -r requirements.txt",
        file=sys.stderr,
    )
    sys.exit(1)

# ---------------------------------------------------------------------------
# Layout constants (drawing units = millimeters, A3 landscape reference grid)
# ---------------------------------------------------------------------------

FIXED_COLUMNS_LEFT = [
    ("CKT#", 18),
    ("DESCRIPTION", 64),
    ("QTY", 12),
    ("HP", 14),
    ("VA", 26),
    ("VOLT", 26),
]

# Three-phase only: per-leg current breakdown, grouped under "AMPERE".
AMPERE_COLUMNS = [
    ("AN", 16),
    ("BN", 16),
    ("CN", 16),
    ("3-PH", 16),
]

# Single-phase only: a single standalone current column (no group header).
AMP_COLUMN = ("AMP", 18)

# The OCPD (Overcurrent Protective Device) group — drawn as one merged
# header cell spanning these five sub-columns, matching a standard panel
# schedule layout.
OCPD_COLUMNS = [
    ("AT", 16),
    ("KAIC", 16),
    ("TYPE", 20),
    ("POLE", 14),
]

FIXED_COLUMNS_RIGHT = [
    ("WIRE", 24),
    ("GROUND", 24),
    ("CONDUIT", 46),
]

ROW_HEIGHT = 11
TITLE_HEIGHT = 12
SUBTITLE_HEIGHT = 8
HEADER_TEXT_HEIGHT = 2.9
BODY_TEXT_HEIGHT = 2.8
CELL_PADDING = 2.0

AVG_CHAR_WIDTH_FACTOR = 0.58

LAYER_BORDER = "SOL_BORDER"
LAYER_HEADER = "SOL_HEADER"
LAYER_TEXT = "SOL_TEXT"
LAYER_TOTALS = "SOL_TOTALS"
LAYER_TITLE = "SOL_TITLE"
LAYER_SLD_WIRE = "SLD_WIRE"
LAYER_SLD_MARK = "SLD_MARK"

TEXT_STYLE_NAME = "SOL_ARIAL"


def fail(message: str, code: int = 1):
    print(f"ERROR: {message}", file=sys.stderr)
    sys.exit(code)


def load_input(input_path: str) -> dict:
    if not os.path.exists(input_path):
        fail(f"Input JSON file not found: {input_path}")
    try:
        with open(input_path, "r", encoding="utf-8") as f:
            return json.load(f)
    except json.JSONDecodeError as exc:
        fail(f"Invalid JSON in input file: {exc}")
    except OSError as exc:
        fail(f"Could not read input file: {exc}")


def safe_str(value, default="") -> str:
    if value is None or value == "":
        return default
    return str(value)


def fmt_number(value, decimals=1) -> str:
    try:
        return f"{float(value):,.{decimals}f}"
    except (TypeError, ValueError):
        return "0"


def fit_text(text: str, column_width: float, height: float) -> str:
    text = str(text)
    available_width = max(column_width - (2 * CELL_PADDING), height)
    max_chars = max(1, int(available_width / (height * AVG_CHAR_WIDTH_FACTOR)))

    if len(text) <= max_chars:
        return text
    if max_chars <= 1:
        return text[:1]
    return text[: max_chars - 1].rstrip() + "…"


def fit_height_for_header(label: str, column_width: float, base_height: float) -> float:
    available_width = max(column_width - (2 * CELL_PADDING), 1.0)
    required_width = len(label) * base_height * AVG_CHAR_WIDTH_FACTOR
    if required_width <= available_width:
        return base_height
    scale = available_width / required_width
    return max(base_height * scale, 1.4)


def get_wire_count(pole_or_phase) -> int:
    """
    Number of current-carrying line conductors: a 3-Pole circuit (or a
    3-phase main feeder) runs 4 wires (3 phase + 1 neutral); everything
    else (1P/2P circuits, or a single-phase main feeder) runs 2. Ground is
    tracked separately and not included in this count.
    """
    return 4 if pole_or_phase in ("3P", 3) else 2


def format_wire_label(wire_size, pole_or_phase, sets: int = 1) -> str:
    """Formats a wire size with its conductor-count prefix, e.g. '2 - 3.5
    mm²' for a single-phase circuit or '4 - 3.5 mm²' for a 3-phase one —
    matching standard PEC panel-schedule wire callout convention. When a
    circuit needs multiple parallel conductor sets (current >= 400A), the
    conductor count is multiplied by the number of sets."""
    return f"{get_wire_count(pole_or_phase) * sets} - {wire_size}"


def build_columns(is_three_phase: bool):
    """
    Returns the ordered list of (label, width, group) tuples for the full
    table. `group` is None for standalone columns, or a group name
    ("AMPERE" / "OCPD") for columns that should be drawn under a merged
    group header.
    """
    columns = [(label, width, None) for label, width in FIXED_COLUMNS_LEFT]
    if is_three_phase:
        columns += [(label, width, "AMPERE") for label, width in AMPERE_COLUMNS]
    else:
        columns.append((AMP_COLUMN[0], AMP_COLUMN[1], None))
    columns += [(label, width, "OCPD") for label, width in OCPD_COLUMNS]
    columns += [(label, width, None) for label, width in FIXED_COLUMNS_RIGHT]
    return columns


def setup_document():
    doc = ezdxf.new(dxfversion="R2010", setup=True)
    doc.units = ezdxf.units.MM

    doc.layers.add(LAYER_BORDER, color=7)
    doc.layers.add(LAYER_HEADER, color=5)
    doc.layers.add(LAYER_TEXT, color=7)
    doc.layers.add(LAYER_TOTALS, color=3)
    doc.layers.add(LAYER_TITLE, color=1)
    doc.layers.add(LAYER_SLD_WIRE, color=4)  # cyan
    doc.layers.add(LAYER_SLD_MARK, color=1)  # red
    # Heavier line weight for power conductors and energized bus/breaker
    # marks, matching real one-line drafting convention where the power
    # path reads visually bolder than reference/dimension lines.
    doc.layers.get(LAYER_SLD_WIRE).dxf.lineweight = 30
    doc.layers.get(LAYER_SLD_MARK).dxf.lineweight = 35

    if TEXT_STYLE_NAME not in doc.styles:
        doc.styles.add(TEXT_STYLE_NAME, font="Arial.ttf")

    return doc


def draw_text(msp, text, insert, height, layer, alignment=TextEntityAlignment.MIDDLE_LEFT):
    msp.add_text(
        text,
        height=height,
        dxfattribs={"layer": layer, "style": TEXT_STYLE_NAME},
    ).set_placement(insert, align=alignment)


def draw_cell_border(msp, x, top_y, width, height, layer):
    msp.add_lwpolyline(
        [
            (x, top_y),
            (x + width, top_y),
            (x + width, top_y - height),
            (x, top_y - height),
            (x, top_y),
        ],
        dxfattribs={"layer": layer},
    )


def draw_header(msp, columns, header_top_y):
    """
    Draws the two-row header: standalone columns span both header rows
    (one tall cell, vertically-centered label), while columns belonging to
    a group (e.g. "AMPERE" or "OCPD") get a merged group-name cell across
    the top row and their own individual sub-headers in the bottom row.
    Returns the per-column left-x positions (plus one trailing position for
    the right edge) and the y-coordinate where body rows should start.
    """
    header_height = ROW_HEIGHT * 2
    header_bottom_y = header_top_y - header_height

    x_cursor = 0.0
    col_x_positions = []
    group_spans = {}

    for label, width, group in columns:
        col_x_positions.append(x_cursor)

        if group is None:
            draw_cell_border(msp, x_cursor, header_top_y, width, header_height, LAYER_HEADER)
            draw_text(
                msp,
                label,
                (x_cursor + CELL_PADDING, header_top_y - header_height / 2),
                fit_height_for_header(label, width, HEADER_TEXT_HEIGHT),
                LAYER_HEADER,
            )
        else:
            if group not in group_spans:
                group_spans[group] = [x_cursor, x_cursor + width]
            else:
                group_spans[group][1] = x_cursor + width
            draw_cell_border(msp, x_cursor, header_top_y - ROW_HEIGHT, width, ROW_HEIGHT, LAYER_HEADER)
            draw_text(
                msp,
                label,
                (x_cursor + CELL_PADDING, header_top_y - ROW_HEIGHT - ROW_HEIGHT / 2),
                fit_height_for_header(label, width, HEADER_TEXT_HEIGHT),
                LAYER_HEADER,
            )

        x_cursor += width

    col_x_positions.append(x_cursor)

    for group_name, (start_x, end_x) in group_spans.items():
        group_width = end_x - start_x
        draw_cell_border(msp, start_x, header_top_y, group_width, ROW_HEIGHT, LAYER_HEADER)
        draw_text(
            msp,
            group_name,
            (start_x + group_width / 2, header_top_y - ROW_HEIGHT / 2),
            HEADER_TEXT_HEIGHT,
            LAYER_HEADER,
            alignment=TextEntityAlignment.MIDDLE_CENTER,
        )

    return col_x_positions, header_bottom_y


def build_load_row_cells(load, idx, is_three_phase, voltage):
    is_motor = bool(load.get("isMotor"))
    cells = [
        safe_str(load.get("circuitNo"), str(idx + 1)),
        safe_str(load.get("description"), "-"),
        safe_str(load.get("quantity"), "-"),
        f"{load.get('hp')} HP" if is_motor and load.get("hp") is not None else "-",
        fmt_number(load.get("connectedVA"), 1),
        re.sub(
            r"\s*L-[NL]\s*$",
            "",
            safe_str(load.get("voltageLabel"), f"{safe_str(load.get('loadVoltage'), voltage)}V"),
        ),
    ]
    if is_three_phase:
        for key in ("currentA", "currentB", "currentC", "current3P"):
            val = load.get(key, 0) or 0
            cells.append(fmt_number(val, 2) if val > 0 else "-")
    else:
        cells.append(fmt_number(load.get("current"), 2))
    cells.extend(
        [
            f"{safe_str(load.get('breakerSize'), '-')} AT",
            f"{safe_str(load.get('kaic'), '10')} kA",
            safe_str(load.get("breakerType"), "-"),
            safe_str(load.get("pole"), "1P"),
            format_wire_label(
                safe_str(load.get("wireSize"), "-"), safe_str(load.get("pole"), "1P"), load.get("wireSets", 1)
            ),
            safe_str(load.get("groundSize"), "-"),
            safe_str(load.get("conduitSize"), "-"),
        ]
    )
    return cells


def build_grand_total_cells(data, is_three_phase, voltage):
    feeder = data.get("feederConductor") or {}
    feeder_sets = feeder.get("sets", 1)
    feeder_line_count = get_wire_count(3 if is_three_phase else 1)
    feeder_label = (
        f"{feeder_sets} sets of {feeder_line_count}-{safe_str(feeder.get('size'), 'N/A')}"
        if feeder_sets and feeder_sets > 1
        else f"{feeder_line_count} - {safe_str(feeder.get('size'), 'N/A')}"
    )
    main_at = data.get("mainCBRecommended")

    cells = [
        "-",
        "GRAND TOTAL",
        fmt_number(data.get("totalQty"), 0),
        "-",
        fmt_number(data.get("totalConnectedVA"), 1),
        f"{voltage}V",
    ]
    if is_three_phase:
        current_by_leg = data.get("currentByLeg") or {}
        three_phase_current = current_by_leg.get("threePhase", 0)
        cells.extend(
            [
                fmt_number(current_by_leg.get("A", 0), 2),
                fmt_number(current_by_leg.get("B", 0), 2),
                fmt_number(current_by_leg.get("C", 0), 2),
                fmt_number(three_phase_current, 2) if three_phase_current > 0 else "-",
            ]
        )
    else:
        cells.append(fmt_number(data.get("totalDemandCurrent"), 2))
    cells.extend(
        [
            f"{safe_str(main_at, '-')} AT",
            f"{safe_str(data.get('mainKAIC'), '10')} kA",
            safe_str(data.get("mainBreakerType"), "MCCB"),
            "3P" if is_three_phase else "-",
            feeder_label,
            safe_str(data.get("feederGround"), "N/A"),
            safe_str(data.get("feederConduit"), "N/A"),
        ]
    )
    return cells


def draw_row(msp, columns, col_x_positions, cells, row_top_y, layer):
    for col_idx, (label, width, _group) in enumerate(columns):
        x = col_x_positions[col_idx]
        draw_cell_border(msp, x, row_top_y, width, ROW_HEIGHT, layer)
        cell_text = fit_text(cells[col_idx], width, BODY_TEXT_HEIGHT)
        draw_text(
            msp,
            cell_text,
            (x + CELL_PADDING, row_top_y - ROW_HEIGHT / 2),
            BODY_TEXT_HEIGHT,
            LAYER_TEXT if layer == LAYER_BORDER else LAYER_TOTALS,
        )


def draw_table(msp, data: dict, start_y: float = 0.0):
    loads = data.get("loads", [])
    is_three_phase = data.get("phase") == 3
    columns = build_columns(is_three_phase)
    total_width = sum(width for _, width, _ in columns)

    table_top_y = start_y
    title_y = table_top_y
    subtitle_y = title_y - TITLE_HEIGHT
    header_top_y = subtitle_y - SUBTITLE_HEIGHT

    project_name = safe_str(data.get("projectName"), "Untitled Project")
    panel_name = safe_str(data.get("panelName"), "N/A")
    voltage = data.get("voltage", 230)
    phase = data.get("phase", 1)

    draw_text(
        msp,
        f"SCHEDULE OF LOADS - {project_name.upper()}",
        (0, title_y - TITLE_HEIGHT / 2),
        3.2,
        LAYER_TITLE,
    )
    draw_text(
        msp,
        f"PANEL: {panel_name}   |   SYSTEM: {voltage}V, {phase}-PHASE   |   PER PEC 2017",
        (0, subtitle_y - SUBTITLE_HEIGHT / 2),
        2.0,
        LAYER_TITLE,
    )

    col_x_positions, row_y = draw_header(msp, columns, header_top_y)

    for idx, load in enumerate(loads):
        cells = build_load_row_cells(load, idx, is_three_phase, voltage)
        draw_row(msp, columns, col_x_positions, cells, row_y, LAYER_BORDER)
        row_y -= ROW_HEIGHT

    grand_total_cells = build_grand_total_cells(data, is_three_phase, voltage)
    draw_row(msp, columns, col_x_positions, grand_total_cells, row_y, LAYER_TOTALS)
    row_y -= ROW_HEIGHT

    totals_y = row_y
    msp.add_lwpolyline(
        [
            (0, title_y),
            (total_width, title_y),
            (total_width, totals_y),
            (0, totals_y),
            (0, title_y),
        ],
        dxfattribs={"layer": LAYER_BORDER},
    )

    calc_sheet = data.get("calculationSheet") or {}
    calc_bottom_y = draw_calculation_sheet(msp, calc_sheet, total_width, totals_y)
    calc_bottom_y = draw_pump_calculation_sheet(msp, calc_sheet, total_width, calc_bottom_y)

    sld_bottom_y = draw_single_line_diagram(msp, data, calc_bottom_y, total_width)
    sld_bottom_y = draw_fire_pump_system_sld(msp, data.get("firePumpSystem"), sld_bottom_y, total_width)

    return total_width, title_y, sld_bottom_y


CALC_FORMULA_HEIGHT = 2.8
CALC_SUB_HEIGHT = 2.5
CALC_RESULT_HEIGHT = 2.8
CALC_LINE_GAP = 4.0
CALC_BLOCK_GAP = 7.0
CALC_SECTION_GAP = 10.0


def draw_calc_step(msp, step, x, y, width):
    cursor_y = y
    label = safe_str(step.get("label"), "-")
    formula = safe_str(step.get("formula"), "-")
    draw_text(
        msp,
        fit_text(f"{label}:  {formula}", width, CALC_FORMULA_HEIGHT),
        (x, cursor_y),
        CALC_FORMULA_HEIGHT,
        LAYER_TITLE,
    )
    cursor_y -= CALC_LINE_GAP
    draw_text(
        msp,
        fit_text(safe_str(step.get("substitution"), "-"), width, CALC_SUB_HEIGHT),
        (x, cursor_y),
        CALC_SUB_HEIGHT,
        LAYER_TEXT,
    )
    cursor_y -= CALC_LINE_GAP
    draw_text(
        msp,
        fit_text(f"-> {safe_str(step.get('result'), '-')}", width, CALC_RESULT_HEIGHT),
        (x, cursor_y),
        CALC_RESULT_HEIGHT,
        LAYER_HEADER,
    )
    return cursor_y - CALC_BLOCK_GAP


def draw_calculation_sheet(msp, calc_sheet, total_width, start_y):
    """Draws the Main CB & Main Feeder calculation sheet as its own
    bordered section. Fire Pump / Jockey Pump calculations are drawn
    separately by draw_pump_calculation_sheet, in their own section, so the
    two are never visually mixed into one shared template."""
    main_steps = calc_sheet.get("mainSteps") or []
    if not main_steps:
        return start_y

    y = start_y - CALC_SECTION_GAP
    section_top_y = y

    draw_text(
        msp,
        "ENGINEERING CALCULATION SHEET — MAIN CB & MAIN FEEDER",
        (0, y),
        3.4,
        LAYER_TITLE,
    )
    y -= 7.0

    draw_text(msp, "MAIN CB & MAIN FEEDER — PANEL TOTAL", (0, y), 3.0, LAYER_HEADER)
    y -= 6.0
    for step in main_steps:
        y = draw_calc_step(msp, step, 4.0, y, total_width - 8.0)

    bottom_y = y - 2.0

    msp.add_lwpolyline(
        [
            (total_width, section_top_y + 3.0),
            (total_width, bottom_y),
            (0, bottom_y),
            (0, section_top_y + 3.0),
        ],
        dxfattribs={"layer": LAYER_BORDER},
    )

    return bottom_y


def draw_pump_calculation_sheet(msp, calc_sheet, total_width, start_y):
    """Draws the Fire Pump / Jockey Pump calculation sheet as its own,
    separately-bordered section — a distinct template from the Main CB &
    Main Feeder sheet above it, not a continuation of the same box."""
    pump_sheets = calc_sheet.get("pumpSheets") or []
    if not pump_sheets:
        return start_y

    y = start_y - CALC_SECTION_GAP * 1.5
    section_top_y = y

    draw_text(
        msp,
        "ENGINEERING CALCULATION SHEET — FIRE PUMP / JOCKEY PUMP",
        (0, y),
        3.4,
        LAYER_TITLE,
    )
    y -= 7.0

    for sheet in pump_sheets:
        load_label = safe_str(sheet.get("loadDescription"), "Pump")
        ckt_no = sheet.get("circuitNo")
        title = f"{load_label} (Ckt {ckt_no})" if ckt_no is not None else load_label
        draw_text(msp, fit_text(title.upper(), total_width - 8.0, 3.0), (0, y), 3.0, LAYER_HEADER)
        y -= 6.0
        for block in sheet.get("blocks") or []:
            draw_text(msp, safe_str(block.get("title"), "-"), (2.0, y), 2.6, LAYER_TITLE)
            y -= 5.0
            for step in block.get("steps") or []:
                y = draw_calc_step(msp, step, 4.0, y, total_width - 8.0)
            y -= 2.0
        y -= 4.0

    bottom_y = y - 2.0

    msp.add_lwpolyline(
        [
            (total_width, section_top_y + 3.0),
            (total_width, bottom_y),
            (0, bottom_y),
            (0, section_top_y + 3.0),
        ],
        dxfattribs={"layer": LAYER_BORDER},
    )

    return bottom_y


SLD_SECTION_GAP = 14.0
SLD_ROW_HEIGHT = 14.0
SLD_BREAKER_R = 4.0
SLD_CKT_CIRCLE_R = 5.5
SLD_BREAKER_OFFSET = 30.0
SLD_GAP_BEFORE_CKT = 11.0
SLD_CONDUCTOR_RUN_LENGTH = 20.0  # extra run length between breaker and circuit circle/arrow
SLD_METER_RADIUS = 6.5
SLD_MAIN_LOOP_R = 7.5
SLD_GROUND_W = 10.0
SLD_MAIN_FEEDER_RUN = 38.0
SLD_BUS_DROP = 6.0


def draw_ground_symbol(msp, x, top_y, layer, width=SLD_GROUND_W):
    """Draws the standard electrical ground symbol: a vertical stub ending
    in three horizontal bars of decreasing width."""
    stub_bottom = top_y - 4.0
    msp.add_line((x, top_y), (x, stub_bottom), dxfattribs={"layer": layer})
    bar_y = stub_bottom
    for scale in (1.0, 0.65, 0.35):
        half = (width * scale) / 2.0
        msp.add_line((x - half, bar_y), (x + half, bar_y), dxfattribs={"layer": layer})
        bar_y -= 2.2
    return bar_y


def draw_breaker_horizontal(msp, x, y, layer, radius=SLD_BREAKER_R):
    """
    Standard ANSI/IEEE one-line circuit-breaker symbol for a horizontal
    conductor run: the line is broken at (x, y) and bridged by a small
    semicircular arc bulging upward over the gap. Returns (left_x, right_x)
    — the two stub endpoints the caller should connect its line segments to,
    leaving the gap itself untouched so the arc reads as the break.
    """
    msp.add_arc(
        center=(x, y), radius=radius, start_angle=0, end_angle=180,
        dxfattribs={"layer": layer},
    )
    return x - radius, x + radius


def draw_breaker_vertical(msp, x, y, layer, radius=SLD_BREAKER_R):
    """
    Same symbol, oriented for a vertical conductor run: the line is broken
    at (x, y) and bridged by a semicircular arc bulging to the right.
    Returns (top_y, bottom_y) stub endpoints.
    """
    msp.add_arc(
        center=(x, y), radius=radius, start_angle=-90, end_angle=90,
        dxfattribs={"layer": layer},
    )
    return y + radius, y - radius


def draw_arrowhead(msp, tip_x, tip_y, direction, layer, size=2.6):
    """
    Draws a small solid-looking triangular arrowhead at (tip_x, tip_y),
    pointing in `direction` (-1 = left, +1 = right) along the x-axis — used
    at the load end of each branch circuit to show the conductor terminating
    at the load, matching standard professional one-line drafting practice.
    """
    msp.add_lwpolyline(
        [
            (tip_x, tip_y),
            (tip_x - direction * size, tip_y + size * 0.55),
            (tip_x - direction * size, tip_y - size * 0.55),
            (tip_x, tip_y),
        ],
        dxfattribs={"layer": layer},
    )


def draw_arrowhead_vertical(msp, tip_x, tip_y, direction, layer, size=2.6):
    """
    Draws a small solid-looking triangular arrowhead at (tip_x, tip_y),
    pointing in `direction` (-1 = down, +1 = up) along the y-axis — for a
    vertical conductor run terminating at a load below (or above) it.
    """
    msp.add_lwpolyline(
        [
            (tip_x, tip_y),
            (tip_x + size * 0.55, tip_y - direction * size),
            (tip_x - size * 0.55, tip_y - direction * size),
            (tip_x, tip_y),
        ],
        dxfattribs={"layer": layer},
    )


def draw_fire_pump_tap(msp, load, center_x, tap_y, side):
    """
    Draws a Fire Pump's connection as a branch tapped directly off the main
    conductor — AHEAD of (parallel to) the Main CB — per PEC 2017 695.3: a fire
    pump must keep running even if the building's main disconnect is
    opened, so it is never fed downstream through the panelboard like an
    ordinary branch circuit. Returns the leftmost x-coordinate used, so the
    caller can widen the diagram's bounding box to fit the label.
    """
    breaker_x = center_x + side * 28.0
    label_x = center_x + side * 48.0

    # Tap point directly on the main conductor.
    msp.add_circle((center_x, tap_y), 1.2, dxfattribs={"layer": LAYER_SLD_MARK})

    left_x, right_x = draw_breaker_horizontal(msp, breaker_x, tap_y, LAYER_SLD_MARK, radius=SLD_BREAKER_R)
    near_x, far_x = (right_x, left_x) if side < 0 else (left_x, right_x)
    msp.add_line((center_x, tap_y), (near_x, tap_y), dxfattribs={"layer": LAYER_SLD_WIRE})
    msp.add_line((far_x, tap_y), (label_x, tap_y), dxfattribs={"layer": LAYER_SLD_WIRE})
    draw_arrowhead(msp, label_x, tap_y, side, LAYER_SLD_MARK)

    at = safe_str(load.get("breakerSize"), "-")
    pole = safe_str(load.get("pole"), "3P")
    draw_text(
        msp, f"{at}A,{pole}", (breaker_x, tap_y + SLD_BREAKER_R + 3.0), 2.0, LAYER_SLD_WIRE,
        alignment=TextEntityAlignment.MIDDLE_CENTER,
    )

    align = TextEntityAlignment.MIDDLE_LEFT if side > 0 else TextEntityAlignment.MIDDLE_RIGHT
    label_text_x = label_x + side * 2.0
    desc = fit_text(safe_str(load.get("description"), "FIRE PUMP"), 50, 2.2)
    draw_text(msp, desc, (label_text_x, tap_y + 2.0), 2.2, LAYER_SLD_MARK, alignment=align)
    draw_text(
        msp, "(AHEAD OF MAIN CB \u2014 PEC 2017 695.3)", (label_text_x, tap_y - 2.0), 1.6, LAYER_SLD_WIRE,
        alignment=align,
    )

    desc_width = len(desc) * 2.2 * AVG_CHAR_WIDTH_FACTOR
    farthest_x = label_text_x + side * desc_width
    return farthest_x


def draw_wire_label_block(msp, segment, x, y, align=TextEntityAlignment.MIDDLE_LEFT):
    """Draws the conductor callout for one fire-pump-system segment, in the
    exact wording convention of the reference one-line diagram:
        N - SIZE (PHASE)
        GND: SIZE
        IN CONDUIT_SIZE PVC CONDUIT
    """
    pole = safe_str(segment.get("pole"), "3P")
    sets = segment.get("sets", 1) or 1
    wire_size = safe_str(segment.get("wireSize"), "-")
    wire_count = get_wire_count(pole) * sets
    ground = safe_str(segment.get("groundSize"), "-")
    conduit = safe_str(segment.get("conduitSize"), "-")
    lines = [
        f"{wire_count} - {wire_size} (PHASE)",
        f"GND: {ground}",
        f"IN {conduit} PVC CONDUIT",
    ]
    cursor_y = y
    for line in lines:
        draw_text(msp, line, (x, cursor_y), 2.0, LAYER_SLD_WIRE, alignment=align)
        cursor_y -= 3.2
    return cursor_y


def draw_ac_source_symbol(msp, x, y, radius):
    """Draws the standard AC source symbol: a circle with a sine wave
    inside, used for the Normal (Transformer) source."""
    msp.add_circle((x, y), radius, dxfattribs={"layer": LAYER_SLD_WIRE})
    pts = []
    import math as _math
    for i in range(17):
        t = i / 16.0
        px = x - radius * 0.6 + t * radius * 1.2
        py = y + (radius * 0.4) * _math.sin(t * 2 * _math.pi)
        pts.append((px, py))
    msp.add_lwpolyline(pts, dxfattribs={"layer": LAYER_SLD_WIRE})


def draw_genset_source_symbol(msp, x, y, radius):
    """Draws the standard Genset source symbol: a circle with a 'G'
    inside, used for the Genset (Emergency) source."""
    msp.add_circle((x, y), radius, dxfattribs={"layer": LAYER_SLD_WIRE})
    draw_text(msp, "G", (x, y), 3.6, LAYER_SLD_MARK, alignment=TextEntityAlignment.MIDDLE_CENTER)


def draw_fire_pump_system_sld(msp, fp_system, start_y, table_width):
    """
    Draws the dedicated Fire Pump power system One-Line Diagram, matching
    standard NFPA 20 / PEC 2017 695.3 dual-source convention exactly:

        NORMAL (TRANSFORMER)        GENSET (EMERGENCY)
                  \\                       /
                [ATS — AUTOMATIC TRANSFER SWITCH, N/E terminals]
                          |
                  /                   \\
        [FIRE PUMP CONTROLLER]   [JOCKEY PUMP CONTROLLER]
                  |                       |
              FIRE PUMP              JOCKEY PUMP

    The ATS branches IMMEDIATELY into two separate, independently-rated
    controllers — each sized to its own pump's own breaker, not a shared
    Panel box. Jockey Pump Controller is only drawn when a Jockey Pump
    load exists. Returns the bottom y-coordinate used.
    """
    if not fp_system:
        return start_y

    center_x = table_width / 2.0
    y = start_y - SLD_SECTION_GAP * 2.0
    section_top_y = y + 5.0

    draw_text(msp, "FIRE PUMP POWER SYSTEM \u2014 ONE-LINE DIAGRAM", (0, y), 3.6, LAYER_TITLE)
    y -= 14.0

    # ---- Dual sources: Normal (Transformer) and Genset (Emergency) ----
    src_radius = 7.0
    source_offset = 60.0
    normal_x = center_x - source_offset
    genset_x = center_x + source_offset
    source_y = y - src_radius

    draw_text(
        msp, "NORMAL (TRANSFORMER)", (normal_x, source_y + src_radius + 5.0), 2.4, LAYER_SLD_MARK,
        alignment=TextEntityAlignment.MIDDLE_CENTER,
    )
    draw_text(
        msp, "GENSET (EMERGENCY)", (genset_x, source_y + src_radius + 5.0), 2.4, LAYER_SLD_MARK,
        alignment=TextEntityAlignment.MIDDLE_CENTER,
    )
    draw_ac_source_symbol(msp, normal_x, source_y, src_radius)
    draw_genset_source_symbol(msp, genset_x, source_y, src_radius)

    # ---- ATS — Automatic Transfer Switch ----
    ats_w, ats_h = 74.0, 42.0
    ats_top_y = source_y - src_radius - 14.0
    ats_bottom_y = ats_top_y - ats_h
    n_x, e_x = center_x - 12.0, center_x + 12.0
    n_y = ats_top_y - 9.0

    msp.add_line((normal_x, source_y - src_radius), (normal_x, n_y), dxfattribs={"layer": LAYER_SLD_WIRE})
    msp.add_line((normal_x, n_y), (n_x, n_y), dxfattribs={"layer": LAYER_SLD_WIRE})
    msp.add_line((genset_x, source_y - src_radius), (genset_x, n_y), dxfattribs={"layer": LAYER_SLD_WIRE})
    msp.add_line((genset_x, n_y), (e_x, n_y), dxfattribs={"layer": LAYER_SLD_WIRE})

    draw_wire_label_block(
        msp, fp_system["normalSource"], normal_x - 4.0, source_y - src_radius - 3.0,
        align=TextEntityAlignment.MIDDLE_RIGHT,
    )
    draw_wire_label_block(
        msp, fp_system["gensetSource"], genset_x + 4.0, source_y - src_radius - 3.0,
        align=TextEntityAlignment.MIDDLE_LEFT,
    )

    # Dashed ATS enclosure.
    ats_corners = [
        (center_x - ats_w / 2, ats_top_y), (center_x + ats_w / 2, ats_top_y),
        (center_x + ats_w / 2, ats_bottom_y), (center_x - ats_w / 2, ats_bottom_y),
        (center_x - ats_w / 2, ats_top_y),
    ]
    msp.add_lwpolyline(
        ats_corners, dxfattribs={"layer": LAYER_SLD_WIRE, "linetype": "DASHED"},
    )

    # N / E terminal contacts and the transfer-switch arm symbol.
    term_r = 1.4
    msp.add_circle((n_x, n_y), term_r, dxfattribs={"layer": LAYER_SLD_MARK})
    msp.add_circle((e_x, n_y), term_r, dxfattribs={"layer": LAYER_SLD_MARK})
    draw_text(msp, "N", (n_x, n_y + 4.0), 2.2, LAYER_SLD_MARK, alignment=TextEntityAlignment.MIDDLE_CENTER)
    draw_text(msp, "E", (e_x, n_y + 4.0), 2.2, LAYER_SLD_MARK, alignment=TextEntityAlignment.MIDDLE_CENTER)

    arm_y = n_y - 9.0
    msp.add_line((n_x, n_y - term_r), (center_x, arm_y), dxfattribs={"layer": LAYER_SLD_MARK})
    msp.add_line((e_x, n_y - term_r), (center_x, arm_y), dxfattribs={"layer": LAYER_SLD_MARK, "linetype": "DASHED"})
    msp.add_circle((center_x, arm_y), term_r, dxfattribs={"layer": LAYER_SLD_MARK})

    ats_out_y = arm_y - 8.0
    msp.add_line((center_x, arm_y - term_r), (center_x, ats_out_y), dxfattribs={"layer": LAYER_SLD_WIRE})
    msp.add_circle((center_x, ats_out_y), term_r, dxfattribs={"layer": LAYER_SLD_WIRE})
    msp.add_line((center_x, ats_out_y), (center_x, ats_bottom_y), dxfattribs={"layer": LAYER_SLD_WIRE})

    box_text_x = center_x - ats_w / 2 + 3.0
    draw_text(msp, "ATS", (box_text_x, ats_top_y - 8.0), 3.0, LAYER_SLD_MARK)
    draw_text(msp, "AUTOMATIC", (box_text_x, ats_top_y - 14.0), 2.0, LAYER_TEXT)
    draw_text(msp, "TRANSFER", (box_text_x, ats_top_y - 17.5), 2.0, LAYER_TEXT)
    draw_text(msp, "SWITCH", (box_text_x, ats_top_y - 21.0), 2.0, LAYER_TEXT)
    # ATS rating is the Fire Pump's own locked-rotor OCPD — carried by the
    # source segments (normalSource/gensetSource), not atsToController
    # (which now represents the Controller's own combined rating below).
    rating = fp_system["normalSource"]
    draw_text(
        msp,
        f"{safe_str(rating.get('breakerSize'), '-')} AT, {safe_str(rating.get('pole'), '3P')}",
        (center_x + 10.0, ats_top_y - 17.0),
        2.4,
        LAYER_SLD_MARK,
    )

    # ---- ATS branches IMMEDIATELY into separate Fire Pump Controller and
    # Jockey Pump Controller paths — each independently rated to its own
    # pump's own breaker, not a shared Panel box. ----
    has_jockey = bool(fp_system.get("jockeyPumpController"))
    branch_offset = 55.0
    fp_x = center_x - branch_offset if has_jockey else center_x
    jp_x = center_x + branch_offset

    branch_top_y = ats_bottom_y - 10.0
    msp.add_line((center_x, ats_bottom_y), (center_x, branch_top_y), dxfattribs={"layer": LAYER_SLD_WIRE})
    if has_jockey:
        msp.add_line((fp_x, branch_top_y), (jp_x, branch_top_y), dxfattribs={"layer": LAYER_SLD_WIRE})

    def draw_controller(branch, branch_x, controller_label, code_label, full_label):
        ctrl_w, ctrl_h = 60.0 if has_jockey else 74.0, 26.0
        msp.add_line((branch_x, branch_top_y), (branch_x, branch_top_y - 8.0), dxfattribs={"layer": LAYER_SLD_WIRE})
        ctrl_top_y = branch_top_y - 8.0
        ctrl_bottom_y = ctrl_top_y - ctrl_h

        ctrl_corners = [
            (branch_x - ctrl_w / 2, ctrl_top_y), (branch_x + ctrl_w / 2, ctrl_top_y),
            (branch_x + ctrl_w / 2, ctrl_bottom_y), (branch_x - ctrl_w / 2, ctrl_bottom_y),
            (branch_x - ctrl_w / 2, ctrl_top_y),
        ]
        msp.add_lwpolyline(ctrl_corners, dxfattribs={"layer": LAYER_SLD_WIRE})

        breaker_y = ctrl_top_y - 17.0
        msp.add_line((branch_x, ctrl_top_y), (branch_x, breaker_y + SLD_BREAKER_R), dxfattribs={"layer": LAYER_SLD_WIRE})
        _, breaker_bottom = draw_breaker_vertical(msp, branch_x, breaker_y, LAYER_SLD_MARK)
        msp.add_line((branch_x, breaker_bottom), (branch_x, ctrl_bottom_y), dxfattribs={"layer": LAYER_SLD_WIRE})

        at = safe_str(branch.get("breakerSize"), "-")
        pole = safe_str(branch.get("pole"), "3P")
        draw_text(
            msp, controller_label, (branch_x, ctrl_top_y - 5.0), 2.4, LAYER_SLD_MARK,
            alignment=TextEntityAlignment.MIDDLE_CENTER,
        )
        draw_text(
            msp, f"({at}AT,{pole})", (branch_x, ctrl_top_y - 9.5), 2.0, LAYER_TEXT,
            alignment=TextEntityAlignment.MIDDLE_CENTER,
        )

        outlet_y = ctrl_bottom_y - 9.0
        msp.add_line((branch_x, ctrl_bottom_y), (branch_x, outlet_y + 2.6), dxfattribs={"layer": LAYER_SLD_WIRE})
        draw_arrowhead_vertical(msp, branch_x, outlet_y, -1, LAYER_SLD_MARK)
        draw_text(
            msp, full_label, (branch_x, outlet_y - 5.0), 2.6, LAYER_SLD_MARK,
            alignment=TextEntityAlignment.MIDDLE_CENTER,
        )
        bottom = draw_wire_label_block(msp, branch, branch_x + ctrl_w / 2 + 3.0, breaker_y)
        return min(outlet_y - 8.0, bottom)

    bottoms = [draw_controller(fp_system["firePumpController"], fp_x, "FIRE PUMP CONTROLLER", "FP", "FIRE PUMP")]
    if has_jockey:
        bottoms.append(
            draw_controller(fp_system["jockeyPumpController"], jp_x, "JOCKEY PUMP CONTROLLER", "JP", "JOCKEY PUMP")
        )

    # ---- Legend ----
    legend_x, legend_y = 0.0, min(bottoms) - 10.0
    legend_rows = [
        ("N", "NORMAL (TRANSFORMER)"),
        ("E", "EMERGENCY (GENSET)"),
        ("ATS", "AUTOMATIC TRANSFER SWITCH"),
        ("AT", "AMPERE TRIP"),
        ("FP", "FIRE PUMP"),
    ]
    if has_jockey:
        legend_rows.append(("JP", "JOCKEY PUMP"))
    legend_rows.append(("\u00d8", "DIAMETER"))
    legend_w = 70.0
    legend_h = 6.0 + len(legend_rows) * 3.6
    msp.add_lwpolyline(
        [
            (legend_x, legend_y), (legend_x + legend_w, legend_y),
            (legend_x + legend_w, legend_y - legend_h), (legend_x, legend_y - legend_h),
            (legend_x, legend_y),
        ],
        dxfattribs={"layer": LAYER_SLD_WIRE, "linetype": "DASHED"},
    )
    draw_text(msp, "LEGEND:", (legend_x + 2.0, legend_y - 4.0), 2.4, LAYER_TITLE)
    row_y = legend_y - 8.0
    for code, meaning in legend_rows:
        draw_text(msp, code, (legend_x + 2.0, row_y), 2.0, LAYER_SLD_MARK)
        draw_text(msp, f"-  {meaning}", (legend_x + 14.0, row_y), 2.0, LAYER_TEXT)
        row_y -= 3.6

    title_y = legend_y - legend_h - 8.0
    draw_text(
        msp, "ONE-LINE DIAGRAM", (center_x, title_y), 3.2, LAYER_TITLE,
        alignment=TextEntityAlignment.MIDDLE_CENTER,
    )

    bottom_y = min(legend_y - legend_h, title_y) - 6.0

    msp.add_lwpolyline(
        [
            (0, section_top_y), (table_width, section_top_y),
            (table_width, bottom_y), (0, bottom_y), (0, section_top_y),
        ],
        dxfattribs={"layer": LAYER_BORDER},
    )

    return bottom_y


def draw_single_line_diagram(msp, data, start_y, table_width):
    """
    Draws a professional Single Line Diagram (SLD) for the panelboard,
    matching standard PEC panel-schedule riser-diagram convention:

        SERVICE ENTRANCE
              |
            ( M )                      <- watthour meter
              |
        feeder conductor size label
              |
         ──)(──  <main AT, pole>       <- main circuit breaker (gapped-line symbol)
              |
        ──────┴──────────────────────  <- panelboard bus (cyan)
        |                          |
       odd circuits (left)   even circuits (right), one row per pair
              |
            (ground) ... PANEL BOARD

    Data is pulled directly from the computed Schedule of Loads: each row
    pairs circuit (2n-1) on the left with circuit (2n) on the right, each
    showing its own breaker rating/pole and description, exactly as drawn
    on a real panelboard.
    """
    all_loads = data.get("loads", [])
    fire_pump_loads = [l for l in all_loads if l.get("type") == "fire_pump"]
    loads = sorted(
        [l for l in all_loads if l.get("type") != "fire_pump"],
        key=lambda l: int(l.get("circuitNo", 0) or 0),
    )
    rows = [loads[i : i + 2] for i in range(0, len(loads), 2)]

    # No description column on the SLD itself — circuit descriptions live in
    # the Schedule of Loads table above; the SLD only needs to show each
    # circuit's breaker rating and number. The run between the breaker and
    # the circuit-number circle/arrow is extended to read as a real
    # conductor run rather than a cramped stub.
    ckt_offset = SLD_BREAKER_OFFSET + SLD_GAP_BEFORE_CKT + SLD_CONDUCTOR_RUN_LENGTH

    center_x = table_width / 2.0
    diagram_left = min(center_x - ckt_offset - 20.0, 0.0)
    diagram_right = max(center_x + ckt_offset + 20.0, table_width)

    y = start_y - SLD_SECTION_GAP
    section_top_y = y + 5.0
    draw_text(msp, "SINGLE LINE DIAGRAM (SLD)", (0, y), 3.6, LAYER_TITLE)
    y -= 9.0

    is_main_panel = data.get("isMain", True)

    if is_main_panel:
        # ---- Service entrance: three parallel conductor lines feed
        # directly into a solid filled triangle — the triangle itself is
        # the merge point (not a separate convergence step) — and a single
        # line continues from its tip. The bottom line's start point drops
        # straight down to the ground symbol. Matches standard service
        # entrance SLD convention; only drawn for the Main Panel, since
        # it's the only panel actually fed from the utility. ----
        entrance_x = center_x - 60.0
        entrance_top_y = y
        draw_text(msp, "SERVICE", (entrance_x - 18.0, entrance_top_y + 4.0), 2.6, LAYER_SLD_WIRE)
        draw_text(msp, "ENTRANCE", (entrance_x - 18.0, entrance_top_y + 0.5), 2.6, LAYER_SLD_WIRE)

        entrance_line_gap = 2.4
        entrance_lines_y = [
            entrance_top_y,
            entrance_top_y - entrance_line_gap,
            entrance_top_y - 2 * entrance_line_gap,
        ]
        mid_y = entrance_lines_y[1]
        triangle_base_x = entrance_x + 26.0
        triangle_tip_x = triangle_base_x + 11.0
        triangle_half_height = entrance_line_gap * 1.5

        for line_y in entrance_lines_y:
            msp.add_line((entrance_x, line_y), (triangle_base_x, line_y), dxfattribs={"layer": LAYER_SLD_WIRE})

        msp.add_solid(
            [
                (triangle_base_x, mid_y + triangle_half_height),
                (triangle_base_x, mid_y - triangle_half_height),
                (triangle_tip_x, mid_y),
                (triangle_tip_x, mid_y),
            ],
            dxfattribs={"layer": LAYER_SLD_MARK},
        )

        # The bottom conductor line's start point drops straight down to
        # the ground symbol.
        ground_top_y = entrance_lines_y[2] - 4.0
        msp.add_line((entrance_x, entrance_lines_y[2]), (entrance_x, ground_top_y), dxfattribs={"layer": LAYER_SLD_WIRE})
        draw_ground_symbol(msp, entrance_x, ground_top_y, LAYER_SLD_WIRE)

        msp.add_line((triangle_tip_x, mid_y), (center_x, mid_y), dxfattribs={"layer": LAYER_SLD_WIRE})
        entrance_top_y = mid_y
        y = mid_y - 12.0

        # ---- Meter ----
        msp.add_line((center_x, entrance_top_y), (center_x, y + SLD_METER_RADIUS), dxfattribs={"layer": LAYER_SLD_WIRE})
        meter_center_y = y
        msp.add_circle((center_x, meter_center_y), SLD_METER_RADIUS, dxfattribs={"layer": LAYER_SLD_MARK})
        draw_text(
            msp, "M", (center_x, meter_center_y), 3.2, LAYER_SLD_MARK,
            alignment=TextEntityAlignment.MIDDLE_CENTER,
        )
        y -= SLD_METER_RADIUS + 10.0
        feed_in_bottom_y = meter_center_y - SLD_METER_RADIUS
    else:
        # ---- Sub-Panel feed: a Sub-Panel isn't fed from the utility — it's
        # fed from the Main Distribution Panel (MDP). Exactly one downward
        # arrow (no Service Entrance, no Watthour Meter), dropping straight
        # down to the wire-size junction below. ----
        feed_top_y = y
        draw_text(
            msp, "FROM MAIN PANEL (MDP)", (center_x, feed_top_y + 3.0), 2.8, LAYER_SLD_WIRE,
            alignment=TextEntityAlignment.MIDDLE_CENTER,
        )
        arrow_tip_y = feed_top_y - 9.0
        msp.add_line((center_x, feed_top_y), (center_x, arrow_tip_y + 5.0), dxfattribs={"layer": LAYER_SLD_WIRE})
        msp.add_solid(
            [
                (center_x - 2.8, arrow_tip_y + 5.0),
                (center_x + 2.8, arrow_tip_y + 5.0),
                (center_x, arrow_tip_y),
                (center_x, arrow_tip_y),
            ],
            dxfattribs={"layer": LAYER_SLD_MARK},
        )
        y = arrow_tip_y - 4.0
        feed_in_bottom_y = y

    # ---- Wire-size junction: a vertical line down to a small open circle
    # (the tap-off / connection point), then a horizontal arrow pointing
    # right labeled with the wire size, then the line continues down. Same
    # symbol convention for both the Main Panel and every Sub-Panel. ----
    feeder = data.get("feederConductor") or {}
    feeder_sets = feeder.get("sets", 1)
    feeder_size = safe_str(feeder.get("size"), "N/A")
    ground_size = safe_str(data.get("feederGround"), "N/A")
    feeder_line_count = get_wire_count(data.get("phase"))
    feeder_label = f"{feeder_line_count * feeder_sets} - {feeder_size} + 1 - {ground_size} THHN"

    msp.add_line((center_x, feed_in_bottom_y), (center_x, y), dxfattribs={"layer": LAYER_SLD_WIRE})
    junction_radius = 3.0
    msp.add_circle((center_x, y), junction_radius, dxfattribs={"layer": LAYER_SLD_WIRE})

    arrow_start_x = center_x + junction_radius
    arrow_tip_x = arrow_start_x + 14.0
    msp.add_line((arrow_start_x, y), (arrow_tip_x - 4.0, y), dxfattribs={"layer": LAYER_SLD_WIRE})
    msp.add_solid(
        [
            (arrow_tip_x - 4.0, y + 2.5),
            (arrow_tip_x - 4.0, y - 2.5),
            (arrow_tip_x, y),
            (arrow_tip_x, y),
        ],
        dxfattribs={"layer": LAYER_SLD_MARK},
    )
    draw_text(msp, feeder_label, (arrow_tip_x + 3.0, y), 2.4, LAYER_SLD_WIRE)
    junction_y = y

    # ---- Main circuit breaker ----
    # A longer run down from the feeder-size junction point to the main
    # breaker gives the conductor run visual presence (matching a real
    # riser diagram) rather than cramming the breaker right under the label.
    # When Fire Pump taps are present, the run is extended to guarantee
    # clearance for all of them above the breaker, regardless of count.
    tap_spacing = 13.0
    feeder_run = SLD_MAIN_FEEDER_RUN
    if fire_pump_loads:
        feeder_run = max(feeder_run, 8.0 + len(fire_pump_loads) * tap_spacing + 10.0)
    main_loop_y = junction_y - feeder_run - SLD_MAIN_LOOP_R

    # ---- Fire Pump taps ----
    # Per PEC 2017 695.3, a Fire Pump is tapped directly off the main conductor
    # AHEAD of the Main CB — not fed downstream through the panelboard like
    # an ordinary branch circuit — so it keeps running even if the
    # building's main disconnect is opened. Drawn here, between the
    # wire-size junction and the Main CB, branching to one side.
    fp_leftmost_x = diagram_left
    if fire_pump_loads:
        tap_y = junction_y - 8.0
        for fp_load in fire_pump_loads:
            farthest_x = draw_fire_pump_tap(msp, fp_load, center_x, tap_y, side=-1)
            fp_leftmost_x = min(fp_leftmost_x, farthest_x - 4.0)
            tap_y -= tap_spacing
        diagram_left = min(diagram_left, fp_leftmost_x)

    main_top_stub_y, main_bottom_stub_y = draw_breaker_vertical(
        msp, center_x, main_loop_y, LAYER_SLD_MARK, radius=SLD_MAIN_LOOP_R
    )
    msp.add_line((center_x, junction_y), (center_x, main_top_stub_y), dxfattribs={"layer": LAYER_SLD_WIRE})
    main_at = safe_str(data.get("mainCBRecommended"), "-")
    main_pole = "3P" if data.get("phase") == 3 else "2P"
    draw_text(
        msp, f"{main_at}A, {main_pole}", (center_x + SLD_MAIN_LOOP_R + 6.0, main_loop_y), 2.6,
        LAYER_SLD_WIRE,
    )

    # ---- Panelboard bus ----
    # The main breaker sits INSIDE the panelboard enclosure, near its top —
    # matching real panelboard construction (the main breaker is physically
    # mounted in the same can as the branch breakers below it) — with a
    # clear margin between the enclosure's top edge and the breaker symbol
    # itself so the border line never touches it.
    bus_y = main_bottom_stub_y - SLD_BUS_DROP

    n_rows = len(rows)
    bus_top_y = bus_y
    bus_bottom_y = bus_y - (max(n_rows, 1) * SLD_ROW_HEIGHT) - 12.0
    bus_half_width = ckt_offset + 8.0
    panel_left_x = center_x - bus_half_width
    panel_right_x = center_x + bus_half_width
    enclosure_top_y = main_top_stub_y + 11.0

    msp.add_line((center_x, main_bottom_stub_y), (center_x, bus_y), dxfattribs={"layer": LAYER_SLD_WIRE})

    # Panelboard enclosure outline (rectangle) framing the main breaker AND
    # the full branch bank below it, matching standard panel-schedule
    # convention where the entire panelboard — main + branches — is drawn
    # as one bordered enclosure.
    msp.add_lwpolyline(
        [
            (panel_left_x, enclosure_top_y),
            (panel_right_x, enclosure_top_y),
            (panel_right_x, bus_bottom_y),
            (panel_left_x, bus_bottom_y),
            (panel_left_x, enclosure_top_y),
        ],
        dxfattribs={"layer": LAYER_SLD_WIRE, "linetype": "DASHED"},
    )
    draw_text(msp, "PANEL BOARD", (panel_left_x + 3.0, enclosure_top_y - 4.0), 2.8, LAYER_SLD_WIRE)

    # Vertical bus (centerline) — runs down through every branch row, but
    # stops at the LAST row's center (where the final branch breaker taps
    # off it), not all the way down to the enclosure's bottom edge. The
    # remaining space below the last row is just clearance before the
    # ground symbol, with no bus conductor actually running through it.
    bus_line_bottom_y = bus_top_y - (n_rows - 0.5) * SLD_ROW_HEIGHT if n_rows > 0 else bus_top_y
    msp.add_line((center_x, bus_top_y), (center_x, bus_line_bottom_y), dxfattribs={"layer": LAYER_SLD_MARK})

    def draw_branch(load, row_center_y, side):
        """
        side = -1 for left (odd), +1 for right (even). No description text
        is drawn here — circuit descriptions live in the Schedule of Loads
        table above; the SLD shows only the breaker rating and circuit
        number, matching standard one-line diagram convention where the
        riser diagram and the panel schedule are read together. The
        breaker is drawn as the standard ANSI/IEEE gapped-line + semicircle
        symbol, and the lead terminates in an arrowhead right at the
        circuit-number circle, showing the conductor running to the load.
        """
        breaker_x = center_x + side * SLD_BREAKER_OFFSET
        ckt_x = center_x + side * ckt_offset

        # Lead from the bus centerline out to the circuit-number circle,
        # broken by the breaker symbol partway along (near_x is the stub
        # closer to the bus, far_x is the stub closer to the load).
        left_x, right_x = draw_breaker_horizontal(msp, breaker_x, row_center_y, LAYER_SLD_MARK)
        near_x, far_x = (right_x, left_x) if side < 0 else (left_x, right_x)
        msp.add_line((center_x, row_center_y), (near_x, row_center_y), dxfattribs={"layer": LAYER_SLD_WIRE})

        arrow_tip_x = ckt_x - side * SLD_CKT_CIRCLE_R
        msp.add_line((far_x, row_center_y), (arrow_tip_x, row_center_y), dxfattribs={"layer": LAYER_SLD_WIRE})

        draw_arrowhead(msp, arrow_tip_x, row_center_y, side, LAYER_SLD_MARK)

        at = safe_str(load.get("breakerSize"), "-")
        pole = safe_str(load.get("pole"), "2P")
        draw_text(
            msp, f"{at}A,{pole}", (breaker_x, row_center_y + SLD_BREAKER_R + 3.5), 2.1, LAYER_SLD_WIRE,
            alignment=TextEntityAlignment.MIDDLE_CENTER,
        )

        msp.add_circle((ckt_x, row_center_y), SLD_CKT_CIRCLE_R, dxfattribs={"layer": LAYER_SLD_MARK})
        ckt_no = safe_str(load.get("circuitNo"), "-")
        draw_text(
            msp, ckt_no, (ckt_x, row_center_y), 2.6, LAYER_SLD_MARK,
            alignment=TextEntityAlignment.MIDDLE_CENTER,
        )

    for i, row in enumerate(rows):
        row_center_y = bus_top_y - (i + 0.5) * SLD_ROW_HEIGHT
        if len(row) > 0 and row[0] is not None:
            draw_branch(row[0], row_center_y, -1)
        if len(row) > 1 and row[1] is not None:
            draw_branch(row[1], row_center_y, 1)

    # ---- Ground connection at the bottom-right of the panel box ----
    ground_x = panel_right_x - 15.0
    ground_top_y = bus_bottom_y - 4.0
    # Terminal right at the panel board's bottom edge — where the ground
    # conductor exits the enclosure — not down near the ground symbol.
    msp.add_circle((ground_x, bus_bottom_y), 1.0, dxfattribs={"layer": LAYER_SLD_WIRE})
    msp.add_line((center_x, bus_bottom_y), (ground_x, bus_bottom_y), dxfattribs={"layer": LAYER_SLD_WIRE})
    msp.add_line((ground_x, bus_bottom_y), (ground_x, ground_top_y), dxfattribs={"layer": LAYER_SLD_WIRE})
    ground_bottom_y = draw_ground_symbol(msp, ground_x, ground_top_y, LAYER_SLD_WIRE)
    draw_text(msp, "GROUND", (ground_x + 6.0, ground_bottom_y + 4.0), 2.4, LAYER_SLD_WIRE)

    diagram_bottom_y = ground_bottom_y - 5.0

    # ---- Symbol legend ----
    legend_top_y = section_top_y - 2.0
    legend_left_x = diagram_right - 78.0
    legend_right_x = diagram_right
    legend_rows = [
        ("circle_M", "Watthour Meter"),
        ("breaker", "Circuit Breaker"),
        ("ckt_circle", "Circuit Number"),
        ("ground", "Ground Connection"),
    ]
    legend_row_h = 7.0
    legend_bottom_y = legend_top_y - (len(legend_rows) * legend_row_h) - 4.0
    msp.add_lwpolyline(
        [
            (legend_left_x, legend_top_y),
            (legend_right_x, legend_top_y),
            (legend_right_x, legend_bottom_y),
            (legend_left_x, legend_bottom_y),
            (legend_left_x, legend_top_y),
        ],
        dxfattribs={"layer": LAYER_BORDER},
    )
    draw_text(
        msp, "LEGEND", (legend_left_x + (legend_right_x - legend_left_x) / 2, legend_top_y - 2.8),
        2.4, LAYER_TITLE, alignment=TextEntityAlignment.MIDDLE_CENTER,
    )
    symbol_x = legend_left_x + 8.0
    label_x = legend_left_x + 18.0
    row_y = legend_top_y - 6.0 - legend_row_h
    for symbol, label in legend_rows:
        if symbol == "circle_M":
            msp.add_circle((symbol_x, row_y), 2.6, dxfattribs={"layer": LAYER_SLD_MARK})
            draw_text(msp, "M", (symbol_x, row_y), 1.8, LAYER_SLD_MARK, alignment=TextEntityAlignment.MIDDLE_CENTER)
        elif symbol == "breaker":
            left_x, right_x = draw_breaker_horizontal(msp, symbol_x, row_y, LAYER_SLD_MARK, radius=2.6)
            msp.add_line((symbol_x - 5.0, row_y), (left_x, row_y), dxfattribs={"layer": LAYER_SLD_WIRE})
            msp.add_line((right_x, row_y), (symbol_x + 5.0, row_y), dxfattribs={"layer": LAYER_SLD_WIRE})
        elif symbol == "ckt_circle":
            msp.add_circle((symbol_x, row_y), 2.6, dxfattribs={"layer": LAYER_SLD_MARK})
            draw_text(msp, "n", (symbol_x, row_y), 1.8, LAYER_SLD_MARK, alignment=TextEntityAlignment.MIDDLE_CENTER)
        elif symbol == "ground":
            draw_ground_symbol(msp, symbol_x, row_y + 3.0, LAYER_SLD_WIRE, width=5.0)
        draw_text(msp, label, (label_x, row_y), 2.0, LAYER_TEXT)
        row_y -= legend_row_h

    # ---- Title block ----
    title_block_top_y = min(diagram_bottom_y, legend_bottom_y) - 6.0
    title_block_h = 22.0
    title_block_bottom_y = title_block_top_y - title_block_h
    project_name = safe_str(data.get("projectName"), "Untitled Project")
    panel_name = safe_str(data.get("panelName"), "N/A")
    voltage = data.get("voltage", 230)
    phase_n = data.get("phase", 1)

    msp.add_lwpolyline(
        [
            (diagram_left, title_block_top_y),
            (diagram_right, title_block_top_y),
            (diagram_right, title_block_bottom_y),
            (diagram_left, title_block_bottom_y),
            (diagram_left, title_block_top_y),
        ],
        dxfattribs={"layer": LAYER_BORDER},
    )
    col_split_1 = diagram_left + (diagram_right - diagram_left) * 0.40
    col_split_2 = diagram_left + (diagram_right - diagram_left) * 0.70
    msp.add_line((col_split_1, title_block_top_y), (col_split_1, title_block_bottom_y), dxfattribs={"layer": LAYER_BORDER})
    msp.add_line((col_split_2, title_block_top_y), (col_split_2, title_block_bottom_y), dxfattribs={"layer": LAYER_BORDER})

    draw_text(msp, "PROJECT:", (diagram_left + 3.0, title_block_top_y - 5.0), 2.2, LAYER_TITLE)
    draw_text(msp, fit_text(project_name, col_split_1 - diagram_left - 6.0, 2.2), (diagram_left + 3.0, title_block_top_y - 9.5), 2.2, LAYER_TEXT)
    draw_text(msp, "PANEL:", (diagram_left + 3.0, title_block_top_y - 15.0), 2.2, LAYER_TITLE)
    draw_text(msp, f"{panel_name}  ({voltage}V, {phase_n}\u03A6)", (diagram_left + 3.0, title_block_top_y - 19.5), 2.2, LAYER_TEXT)

    draw_text(msp, "DRAWING TITLE:", (col_split_1 + 3.0, title_block_top_y - 5.0), 2.2, LAYER_TITLE)
    draw_text(msp, "SINGLE LINE DIAGRAM", (col_split_1 + 3.0, title_block_top_y - 9.5), 2.2, LAYER_TEXT)
    draw_text(msp, "CODE BASIS:", (col_split_1 + 3.0, title_block_top_y - 15.0), 2.2, LAYER_TITLE)
    draw_text(msp, "PEC 2017", (col_split_1 + 3.0, title_block_top_y - 19.5), 2.2, LAYER_TEXT)

    draw_text(msp, "SCALE:", (col_split_2 + 3.0, title_block_top_y - 5.0), 2.2, LAYER_TITLE)
    draw_text(msp, "NOT TO SCALE", (col_split_2 + 3.0, title_block_top_y - 9.5), 2.2, LAYER_TEXT)
    draw_text(msp, "SHEET:", (col_split_2 + 3.0, title_block_top_y - 15.0), 2.2, LAYER_TITLE)
    draw_text(msp, "SLD-1", (col_split_2 + 3.0, title_block_top_y - 19.5), 2.2, LAYER_TEXT)

    bottom_y = title_block_bottom_y - 4.0

    msp.add_lwpolyline(
        [
            (diagram_left, section_top_y),
            (diagram_right, section_top_y),
            (diagram_right, title_block_top_y),
            (diagram_left, title_block_top_y),
            (diagram_left, section_top_y),
        ],
        dxfattribs={"layer": LAYER_BORDER},
    )

    return bottom_y


PANEL_SECTION_GAP = 40.0


def main():
    if len(sys.argv) != 3:
        fail("Usage: python generate_dxf.py <input_json_path> <output_dxf_path>")

    input_path, output_path = sys.argv[1], sys.argv[2]
    data = load_input(input_path)

    # Two supported shapes:
    #   1. Multi-panel: { "panels": [ {projectName, panelName, loads, ...}, ... ] }
    #      — draws every panel's table + calc sheet + SLD stacked in one
    #      document, e.g. Main Panel followed by each Sub-Panel.
    #   2. Single-panel (backward compatible): the panel's fields directly
    #      on the top-level object, same as before.
    panels = data.get("panels")
    if not isinstance(panels, list) or len(panels) == 0:
        panels = [data]

    for i, panel_data in enumerate(panels):
        if not isinstance(panel_data.get("loads"), list) or len(panel_data["loads"]) == 0:
            fail(f"Panel #{i + 1} ({panel_data.get('panelName', 'unnamed')}) has no loads.")

    try:
        doc = setup_document()
        msp = doc.modelspace()

        current_y = 0.0
        for panel_data in panels:
            _, _, bottom_y = draw_table(msp, panel_data, start_y=current_y)
            current_y = bottom_y - PANEL_SECTION_GAP

        output_dir = os.path.dirname(output_path)
        if output_dir and not os.path.exists(output_dir):
            os.makedirs(output_dir, exist_ok=True)

        doc.saveas(output_path)
    except Exception as exc:  # noqa: BLE001 - surface any failure to the caller
        fail(f"Failed to generate DXF file: {exc}")

    if not os.path.exists(output_path):
        fail("DXF generation completed but output file was not created.")

    print(f"DXF successfully generated: {output_path}")


if __name__ == "__main__":
    main()
