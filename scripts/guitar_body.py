"""Project the geometry solver to the small set of coordinates used in Nuit.

At the nominal build this is a modal truncation. For listening experiments
we keep the reference plate basis and transform each layer's actual through-
thickness moments. Changes to the acoustic port do not carve a new plate.
"""

from __future__ import annotations

from collections import defaultdict

import numpy as np
from guitar_mesh import require
from guitar_ritz import B, plates

STEP_MM = 6
# Calibrated elastic restraint on the actual glue patches, N/m³. The
# low-frequency rocking branch sees a more compliant, twisting rim.
CENTRE_N_M3 = 3.5e9
ROCK_N_M3 = 0.25e9
AIR_LOADING = 0.07
EVEN, ODD, BACK = 9, 7, 10


def packed(matrix):
    """Upper triangles in row order. Keep a stable precision across sparse solvers."""
    return ((matrix + matrix.T) * 0.5)[np.triu_indices(len(matrix))].round(8).tolist()


def project(grid, layers, shape, half):
    """Coefficients of modal mass and elastic energy under z' = a z + c * half.

    The velocity is w, plus the rotary term z grad w. In-plane strains are
    e + (z/half) b. For each layer save their coefficients for a, ac, a²,
    ac², 2a²c and a³. The first a is the volume Jacobian. Mass does not
    include in-plane translation. It is statically condensed in the solver.
    """
    n = shape.shape[-1]
    values = defaultdict(lambda: np.zeros((10, n, n)))
    diff = np.diag([1.0, 2.0, 3.0], 1) / grid.h
    d, dd = diff @ B, diff @ diff @ B
    derivatives = [
        np.kron(x, y) for x, y in ((d, B), (B, d), (dd, B), (B, dd), (d, d), (B, B))
    ]
    # Hankel matrix of cell monomial products x^(i+k) y^(j+l).
    ix, iy = np.indices((4, 4)).reshape(2, -1)
    x, y = np.add.outer(ix, ix), np.add.outer(iy, iy)
    for name, (cells, moments, wood, grain) in layers.items():
        if name in ("soundboard", "rosette"):
            target = "sheet"
        elif name.startswith("brace_fan_"):
            target = "fan"
        elif name.startswith("brace_"):
            target = "bars"
        elif name == "bridge":
            target = "bridge"
        else:
            target = "face"
        out = values[target]
        for start in range(0, len(cells), 192):
            sl = slice(start, start + 192)
            u, v, w = shape[:, grid.element[cells[sl]]]
            dx, dy, xx, yy, xy, b = derivatives
            e = np.array([dx @ u, dy @ v, dy @ u + dx @ v])
            curvature = -half * np.array([xx @ w, yy @ w, 2 * (xy @ w)])
            grad = half * np.array([dx @ w, dy @ w])
            pressure = wood.membrane(grain) / (2 * np.pi) ** 2  # eigenvalues in Hz²
            rho = wood.kg_m3 * (1 + AIR_LOADING)

            def apply(t, matrix=pressure):
                return (matrix @ t.reshape(3, -1)).reshape(t.shape)

            def inner(p, q, r):
                return p.reshape(-1, n).T @ (q @ r).reshape(-1, n)

            ce, cb = apply(e), apply(curvature)
            for k in range(3):
                q = moments[k, sl][:, x, y] / half**k
                if k == 0:
                    out[0] += inner(e, q, ce)
                    out[6] += rho * inner(b @ w, q, b @ w)
                if k < 2:
                    out[1 + k] += 2 * inner(e, q, cb)
                out[3 + k] += inner(curvature, q, cb)
                out[7 + k] += rho * inner(grad, q, grad)
    return {
        name: np.array([(v + v.T) / 2 for v in group]) for name, group in values.items()
    }


def reduce_terms(groups):
    """Combine the layers with matching z maps. Coefficients are dimensionless
    mass and stiffness in Hz². The nominal sum is checked against the full FEM.
    """
    result = {}
    for name, group in groups.items():
        k0, k1, k2, k3, k4, k5, m0, m1, m2, m3 = group
        result[name] = {
            "bending": [packed(v) for v in (k0, k1, k2, k3, k4, k5)],
            "inertia": [packed(v) for v in (m0, m1, m2, m3)],
        }
    return result


def branch(plate, geometry, count, support, *, odd=False, back=False):
    w2, shape, displaced = plate.solve(odd, count, support)
    w = shape[2]
    x, y = geometry["bridge_x_mm"], geometry["bridge_arm_mm"]
    taps = plate.g.evaluate([[x, y]], w)[0]
    # Orient each eigenvector deterministically. Including the sign of the
    # displaced volume is essential to air coupling and to the shape plots.
    signs = np.sign(displaced if back else taps)
    require(np.all(signs), "Unobservable modes cannot be oriented")
    shape *= signs
    displaced *= signs
    taps *= signs
    hz = np.sqrt(w2) / (2 * np.pi)
    row = {"hz": hz.round(4).tolist()}
    if odd:
        row["lateral"] = (plate.lateral @ w).round(9).tolist()
    if not odd:
        row["surface"] = displaced.round(8).tolist()
    if not back:
        row["drive"] = taps.round(7).tolist()
        half = geometry["top_mm"] * 0.0005
        groups = project(plate.g, plate.layers, shape, half)
        m = sum(g[6] + g[9] for g in groups.values())
        k = sum(g[0] + g[2] + g[5] for g in groups.values())
        k += support * (w.T @ (plate.support @ w)) / (2 * np.pi) ** 2
        k += (
            30000 * sum(v.T @ (plate.support @ v) for v in shape[:2]) / (2 * np.pi) ** 2
        )
        require(np.max(abs(m - np.eye(count))) < 1e-6, "Mass projection drift")
        require(
            np.max(abs(k / np.outer(hz, hz) - np.eye(count))) < 1e-5,
            "Stiffness projection drift",
        )
        row["layers"] = reduce_terms(groups)
    return row, w


def tap_profiles(geometry, grid, front, roll, rear):
    """Compact forces on the treble side of the top, the bridge and the back.

    Approximate a finite finger pad by a centre point and six around it.
    String excitation remains the separate pair of measured bridge coordinates.
    """
    x = geometry["bridge_x_mm"]
    d = geometry["port_diameter_mm"]
    hole = geometry["port_mm"][0]
    points = {
        "golpe": ((hole + x) * 0.5, 0.85 * d, 6),
        "tambora": (x, 0, 4),
        "percussive": (x + 0.38 * geometry["tail_mm"], -0.80 * d, 9),
    }
    result = {}
    angle = np.arange(6) * (np.pi / 3)
    for name, (x, y, radius) in points.items():
        xy = np.c_[
            x + np.r_[0, radius * np.cos(angle)], y + np.r_[0, radius * np.sin(angle)]
        ]

        def sample(v, points_mm=xy):
            q = grid.evaluate(points_mm, v)
            return (q[0] / 3 + np.sum(q[1:], axis=0) / 9).round(7).tolist()

        back = name == "percussive"
        result[name] = {
            "xy_mm": [round(float(x), 2), round(float(y), 2)],
            "top": sample(front) if not back else [],
            "roll": sample(roll) if name == "golpe" else [],
            "back": sample(rear) if back else [],
        }
    return result


def project_body(parts, geometry, step=STEP_MM):
    top, back = plates(parts, step)
    top.system(AIR_LOADING)
    back.system(AIR_LOADING)
    even, front = branch(top, geometry, EVEN, CENTRE_N_M3)
    odd, roll = branch(top, geometry, ODD, ROCK_N_M3, odd=True)
    reverse, rear = branch(back, geometry, BACK, CENTRE_N_M3, back=True)
    masses = {
        k: round(float(wood.kg_m3 * g[0, :, 0, 0].sum() * 1e3), 4)
        for name in (top, back)
        for k, (_, g, wood, _) in name.layers.items()
    }
    return {
        "grid_mm": step,
        "dofs": [top.ndof, back.ndof],
        "mass_g": masses,
        "top": even,
        "rock": odd,
        "back": reverse,
        "taps": tap_profiles(geometry, top.g, front, roll, rear),
    }, (top.g, front, roll, rear)


def shape_maps(geometry, modes):
    """Low-resolution, signed displacement for drawing only. No playback data."""
    import base64

    grid, front, roll, rear = modes
    xy = np.array(geometry["outline_mm"])
    x0, y0 = xy.min(axis=0)
    x1, y1 = xy.max(axis=0)
    nx, ny = 65, 49
    x, y = np.meshgrid(np.linspace(x0, x1, nx), np.linspace(y1, y0, ny))
    inside = np.zeros_like(x, bool)
    for (a, b), (c, d) in zip(xy, np.roll(xy, -1, axis=0)):
        if b != d:
            inside ^= ((b > y) != (d > y)) & (x < a + (c - a) * (y - b) / (d - b))
    u, v = geometry["port_mm"]
    keep = (x - u) ** 2 + (y - v) ** 2 > (geometry["port_diameter_mm"] / 2) ** 2

    def compress(w, mask):
        vals = grid.evaluate(np.c_[x.ravel(), y.ravel()], w)
        vals[~mask.ravel()] = 0
        scale = np.abs(vals).max(axis=0) / 127
        require(np.all(scale > 0), "Empty mode shape")
        return {
            "scale": scale.round(7).tolist(),
            "pixels": base64.b64encode(
                np.rint(vals / scale).T.astype("i1").tobytes()
            ).decode("ascii"),
        }

    return {
        "width": nx,
        "height": ny,
        "bounds": [x0, y0, x1, y1],
        "top": compress(front, inside & keep),
        "rock": compress(roll, inside & keep),
        "back": compress(rear, inside),
    }


def plan_paths(solids):
    """Orthographic outlines on the XY plane for devices without WebGL."""
    import shapely

    paths = {}
    for name, solid in solids.items():
        xy = solid.triangles[:, :, :2]
        # Projection can collapse a vertical face to a segment.
        faces = shapely.polygons(xy)
        outline = shapely.union_all(faces[shapely.area(faces) > 1e-9], grid_size=0.001)
        outline = shapely.normalize(outline.simplify(0.06))
        commands = []
        for part in shapely.get_parts(outline):
            for ring in shapely.get_rings(part):
                pts = np.asarray(ring.coords)[:-1]
                commands.append(
                    "M" + " ".join(f"{x:.2f},{y:.2f}" for x, y in pts) + "Z"
                )
        require(commands, f"No plan for {name}")
        paths[name] = "".join(commands)
    return paths
