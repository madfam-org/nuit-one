"""Build a compact plate model from the triangular boundaries of the twin.

Cubic splines form a conforming Kirchhoff plate with a free hole. No rectangular plate
or assumed ellipse is substituted for the mesh. See guitar-acoustics.md for
the Kirchhoff assumptions, the constrained rim and the frequency range.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from guitar_mesh import require
from numpy.polynomial.legendre import leggauss
from scipy.sparse import bmat, coo_matrix, diags
from scipy.sparse.linalg import eigsh


@dataclass(frozen=True)
class Wood:
    kg_m3: float
    long_gpa: float
    cross_gpa: float
    shear_gpa: float
    poisson: float

    def membrane(self, grain):
        """Orthotropic plane stress in the plate axes, engineering shear convention."""
        c, s = grain[:2] / np.linalg.norm(grain[:2])
        transform = np.array(
            [
                [c * c, s * s, c * s],
                [s * s, c * c, -c * s],
                [-2 * c * s, 2 * c * s, c * c - s * s],
            ]
        )
        l, r, g, nu = self.long_gpa, self.cross_gpa, self.shear_gpa, self.poisson
        k = 1 - nu**2 * r / l
        local = np.array([[l / k, nu * r / k, 0], [nu * r / k, r / k, 0], [0, 0, g]])
        return 1e9 * (transform.T @ local @ transform)


# Assumptions for dry quartersawn stock, a dense fingerboard and an isotropic
# saddle. No material measurement was made on this unbuilt instrument.
TOP = Wood(405, 13.0, 0.70, 0.54, 0.35)
BAR = Wood(385, 13.2, 0.78, 0.65, 0.35)
BACK = Wood(740, 15.5, 2.2, 1.45, 0.34)
BRIDGE = Wood(840, 13.0, 1.6, 1.2, 0.34)
RING = Wood(665, 7, 7, 2.8, 0.25)
SADDLE = Wood(1800, 16, 16, 6.4, 0.25)
BOARD = Wood(860, 16, 1.6, 1.35, 0.34)


def after_heel(triangles, x_min):
    """Clip the fingerboard at the heel. The vertical closing face has zero XY flux."""
    for tri in triangles:
        vertices = []
        a = tri[-1]
        for b in tri:
            if (a[0] >= x_min) != (b[0] >= x_min):
                vertices.append(a + (b - a) * ((x_min - a[0]) / (b[0] - a[0])))
            if b[0] >= x_min:
                vertices.append(b)
            a = b
        for i in range(1, len(vertices) - 1):
            yield vertices[0], vertices[i], vertices[i + 1]


# Local cubic C² B-splines. Rows are increasing powers of the local coordinate.
B = np.array([[1, 4, 1, 0], [-3, 0, 3, 0], [3, -6, 3, 0], [-1, 3, -3, 1]]) / 6


def polynomials(h):
    d = np.diag([1.0, 2.0, 3.0], 1) / h
    basis = (B, d @ B, d @ d @ B)
    # Products in one coordinate incl. 1st, 2nd derivatives.
    pairs = np.zeros((3, 3, 4, 4, 7))
    for i in range(3):
        for j in range(3):
            for a in range(4):
                for b in range(4):
                    pairs[i, j, :, :, a + b] += np.outer(basis[i][a], basis[j][b])
    return pairs.reshape(3, 3, 16, 7)


def split(polygon, axis):
    """Split a convex polygon once per crossing with the tensor grid."""
    bound = [p[axis] for p in polygon]
    left = int(np.floor(min(bound)))
    for line in range(left + 1, int(np.ceil(max(bound)))):
        lo, hi = [], []
        a = polygon[-1]
        for b in polygon:
            u, v = a[axis] - line, b[axis] - line
            if u * v < 0:
                p = a + (b - a) * (u / (u - v))
                p[axis] = line
                lo.append(p)
                hi.append(p)
            if v <= 0:
                lo.append(b)
            if v >= 0:
                hi.append(b)
            a = b
        if len(lo) > 2:
            yield line - 1, lo
        polygon = hi
    if len(polygon) > 2:
        yield int(np.ceil(max(bound))) - 1, polygon


class Grid:
    def __init__(self, back, step):
        self.h = step / 1000
        self.pairs = polynomials(self.h)
        span = back.hi[:2] - back.lo[:2]
        self.low = (back.hi[:2] + back.lo[:2]) / 2
        self.nx, self.ny = np.ceil(span / (step * 2)).astype(int) * 2 + 2
        self.low -= np.array([self.nx, self.ny]) * (step * 0.5)
        self.size = (self.nx + 3) * (self.ny + 3)
        i, j = np.indices((self.nx, self.ny))
        self.element = (
            (i.ravel()[:, None] + np.repeat(np.arange(4), 4)) * (self.ny + 3)
            + j.ravel()[:, None]
            + np.tile(np.arange(4), 4)
        )
        # Each integrand is polynomial after clipping, degree ≤ 12 + 3 + 1.
        g, w = leggauss(9)
        r, s = np.meshgrid((1 + g) / 2, (1 + g) / 2, indexing="ij")
        self.weights = (np.outer(w, w) * (1 - r) / 4).ravel()
        self.map = np.array([(1 - r) * (1 - s), r, (1 - r) * s]).reshape(3, -1)

    def evaluate(self, xy, nodal):
        grid = (np.asarray(xy) - self.low) / (self.h * 1000)
        ij = np.floor(grid).astype(int)
        u, v = (grid - ij).T
        element = self.element[ij[:, 0] * self.ny + ij[:, 1]]

        def b(z):
            return np.vander(z, 4, increasing=True) @ B

        basis = np.einsum("ni,nj->nij", b(u), b(v)).reshape(-1, 16)
        return np.einsum("ne,nej->nj", basis, nodal[element])

    def integrate(self, faces, mid=None):
        # Integrate f(x,y) z^k over wood by the flux of f z^(k+1)/(k+1)
        # through each triangle. Downward faces and voids subtract.
        tri = np.array(faces)
        tri[:, :, :2] = (tri[:, :, :2] - self.low) / (self.h * 1000)
        tri[:, :, 2] = tri[:, :, 2] * 0.001 - (mid or 0)
        normal = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])[:, 2]
        cells, cuts = [], []
        for face in tri[abs(normal) > 1e-13]:
            for i, strip in split(face, 0):
                for j, poly in split(strip, 1):
                    for k in range(2, len(poly)):
                        cells.append(i * self.ny + j)
                        cuts.append((poly[0], poly[k - 1], poly[k]))
        tri = np.array(cuts)
        cells, index = np.unique(cells, return_inverse=True)
        index = index.ravel()
        i, j = np.divmod(cells[index], self.ny)
        tri[:, :, 0] -= i[:, None]
        tri[:, :, 1] -= j[:, None]
        da = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])[:, 2] * self.h**2
        out = np.zeros((3 if mid is not None else 1, len(cells), 7, 7))
        for a in range(0, len(da), 2048):
            sl = slice(a, a + 2048)
            x, y, z = np.einsum("eij,ik->jek", tri[sl], self.map)
            w = np.outer(da[sl], self.weights)

            def powers(axis):
                return np.concatenate(
                    [
                        np.ones(axis.shape + (1,)),
                        np.multiply.accumulate(
                            np.broadcast_to(axis[:, :, None], axis.shape + (6,)), axis=2
                        ),
                    ],
                    axis=2,
                )

            u, v = powers(x).swapaxes(1, 2), powers(y)
            if mid is None:
                w = abs(w)
            for k in range(len(out)):
                if mid is not None:
                    w *= z
                moments = (u @ (v * w[:, :, None])) / (k + 1)
                np.add.at(out[k], index[sl], moments)
        return cells, out


def scatter(row, vals, n):
    i = np.broadcast_to(row[:, :, None], vals.shape)
    return coo_matrix(
        (vals.ravel(), (i.ravel(), i.swapaxes(1, 2).ravel())), shape=(n, n)
    ).tocsc()


class Plate:
    def __init__(self, grid, plate, rim, upper):
        self.g = grid
        self.mid = (plate.hi[2] + plate.lo[2]) * 0.0005
        inner = plate.lo[2] if upper else plate.hi[2]

        def area(s):
            cells, g = grid.integrate(s.plane(inner))
            a = np.zeros((len(grid.element), 7, 7))
            a[cells] = g[0]
            return a

        self.bed = area(rim)
        self.surface = area(plate) - self.bed
        self.layers = {}

    def add(self, name, solid, wood, across=False):
        triangles = solid.triangles
        if name == "fingerboard":
            triangles = list(after_heel(triangles, self.heel))
        cells, grams = self.g.integrate(triangles, self.mid)
        vol = grams[0, :, 0, 0].sum() * 1e9
        if name != "fingerboard":
            require(
                abs(vol - solid.volume) < 0.001,
                f"Quadrature error {name} {vol} vs {solid.volume}",
            )
        grain = np.array([0.0, 1.0]) if across else solid.axis[:2]
        self.layers[name] = (cells, grams, wood, grain)

    def system(self, air=0.07):
        g = self.g
        n = g.size
        rows = g.element
        block = np.zeros((3, 3, len(rows), 16, 16))
        mass = np.zeros_like(block[0, 0])
        x, y, o = (1, 0), (0, 1), (0, 0)

        def dot(a, b, m):
            px, py = (g.pairs[i, j] for i, j in zip(a, b))
            return (
                (px @ m @ py.T)
                .reshape(-1, 4, 4, 4, 4)
                .swapaxes(2, 3)
                .reshape(-1, 16, 16)
            )

        strains = [
            [(0, x, 1), (2, y, 1)],
            [(1, y, 1), (2, x, 1)],
            [(0, (2, 0), -1), (1, (0, 2), -1), (2, (1, 1), -2)],
        ]
        for cells, grams, wood, axis in self.layers.values():
            Q = wood.membrane(axis)
            mass[cells] += wood.kg_m3 * (
                dot(o, o, grams[0]) + dot(x, x, grams[2]) + dot(y, y, grams[2])
            )
            for i, terms in enumerate(strains):
                for j in range(i, 3):
                    power = int(i == 2) + int(j == 2)
                    for a, dx, s in terms:
                        for b, dy, t in strains[j]:
                            factor = s * t * Q[a, b]
                            if abs(factor) > 1:
                                block[i, j, cells] += factor * dot(dx, dy, grams[power])
        rim = dot(o, o, self.bed)
        self.support = scatter(rows, rim, n)
        for i in range(2):
            block[i, i] += rim * 30000
        area = dot(o, o, self.surface)
        self.area = np.bincount(rows.ravel(), area.sum(axis=2).ravel(), minlength=n)
        # Odd modes displace little net air. Retain the first lateral moment
        # of their displacement as a dipole observer. Cubics reproduce y exactly.
        y = g.low[1] * 0.001 + (rows % (g.ny + 3) - 1) * g.h
        self.lateral = np.bincount(
            rows.ravel(), (area @ y[:, :, None]).ravel(), minlength=n
        )
        sub = [[None] * 3 for _ in range(3)]
        for i in range(3):
            for j in range(i, 3):
                sub[i][j] = scatter(rows, block[i, j], n)
                sub[j][i] = sub[i][j].T
        k = bmat(sub, format="csc")
        m = scatter(rows, mass, n) * (1 + air)
        active = m.diagonal() > max(m.diagonal()) * 1e-11
        self.ndof = int(active.sum())
        self.active = active
        self.k = (k + k.T) * 0.5
        self.m = (m + m.T) * 0.5

    def solve(self, odd, count, foundation):
        # Exact reflection for the nominally symmetric pair of bouts.
        n = self.g.size
        rev = np.arange(n).reshape(-1, self.g.ny + 3)[:, ::-1].ravel()
        active = self.active & self.active[rev]

        def project(odd):
            take = (rev > np.arange(n)) if odd else (rev >= np.arange(n))
            idx = np.where(active & take)[0]
            j = np.arange(len(idx))
            return coo_matrix(
                (
                    np.r_[np.ones(len(idx)), (-1) ** odd * (rev[idx] != idx)],
                    (np.r_[idx, rev[idx]], np.r_[j, j]),
                ),
                shape=(n, len(j)),
            ).tocsc()

        p, q = project(odd), project(not odd)
        P = bmat([[p, None, None], [None, q, None], [None, None, p]], format="csc")
        k = P.T @ self.k @ P
        bend = P[n * 2 :]
        k = k + foundation * (bend.T @ self.support @ bend)
        m = bend.T @ self.m @ bend
        d = diags(1 / np.sqrt(k.diagonal()))
        k = d @ k @ d
        m = d @ m @ d
        w2, v = eigsh(
            k,
            k=count,
            M=m,
            sigma=0,
            v0=np.random.default_rng(0).normal(size=k.shape[0]),
            tol=1e-10,
        )
        require(w2[0] > 0, "Unstable plate solution")
        shape = (P @ (d @ v)).reshape(3, n, count)
        w = shape[2]
        return w2, shape, self.area @ w


def plates(parts, step=15):
    basis = Grid(parts["back"], step)
    front = Plate(basis, parts["soundboard"], parts["rim"], True)
    rear = Plate(basis, parts["back"], parts["rim"], False)
    front.heel = parts["back"].lo[0]
    for key, wood in [
        ("soundboard", TOP),
        ("rosette", RING),
        ("bridge", BRIDGE),
        ("saddle", SADDLE),
        ("fingerboard", BOARD),
    ]:
        front.add(key, parts[key], wood, across=key in ("bridge", "saddle"))
    rear.add("back", parts["back"], BACK)
    for name, member in parts.items():
        if name.startswith("brace_"):
            target = rear if name.startswith("brace_back_") else front
            target.add(name, member, BAR)
    return front, rear
