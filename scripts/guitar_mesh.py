"""Measure the solid commons' actual, quantised guitar in the player's millimetre frame.

This adapter reads the pinned builder's layout, not arbitrary glTF. Discard only
the scene root's display rotation. Rotate each instance after decoding its scale
so that a turned brace contributes at its actual location and grain angle.
"""

from __future__ import annotations

import json
import struct
from dataclasses import dataclass

import numpy as np
from scipy.spatial.transform import Rotation


def require(value, reason):
    if not value:
        raise ValueError(reason)


@dataclass(frozen=True)
class Solid:
    triangles: np.ndarray
    axis: np.ndarray
    offset: np.ndarray

    @property
    def lo(self):
        return self.triangles.min(axis=(0, 1))

    @property
    def hi(self):
        return self.triangles.max(axis=(0, 1))

    @property
    def volume(self):
        a, b, c = (self.triangles - self.lo).transpose(1, 0, 2)
        return float(np.einsum("ij,ij->", a, np.cross(b, c)) / 6)

    def plane(self, z):
        z_match = np.abs(self.triangles[:, :, 2] - z) < 1e-5
        faces = self.triangles[z_match.all(axis=1)]
        require(len(faces), f"Missing plane at z={z:.4f} mm")
        return faces


def decode(model: bytes) -> dict[str, Solid]:
    magic, version, size, length, kind = struct.unpack_from("<4sIII4s", model)
    require(
        (magic, version, size, kind) == (b"glTF", 2, len(model), b"JSON"), "Invalid GLB"
    )
    doc = json.loads(model[20 : 20 + length])
    count, tag = struct.unpack_from("<I4s", model, 20 + length)
    data = memoryview(model)[28 + length :]
    require(tag == b"BIN\0" and count == len(data), "Unexpected binary chunk")

    def read(key, kind, code, dtype, width):
        access = doc["accessors"][key]
        view = doc["bufferViews"][access["bufferView"]]
        require(
            access["type"] == kind and access["componentType"] == code,
            "Unexpected GLB format",
        )
        require(
            view["buffer"] == 0 and "sparse" not in access,
            "Expected packed mesh buffers",
        )
        offset = view.get("byteOffset", 0) + access.get("byteOffset", 0)
        stride = view.get("byteStride", 2 * width)
        n = access["count"]
        require(
            2 * width <= stride <= 8
            and n > 0
            and (n - 1) * stride + 2 * width + access.get("byteOffset", 0)
            <= view["byteLength"],
            "Unexpected mesh stride or length",
        )
        return np.ndarray(
            (n, width), dtype=dtype, buffer=data, offset=offset, strides=(stride, 2)
        )

    (root_id,) = doc["scenes"][doc.get("scene", 0)]["nodes"]
    root = doc["nodes"][root_id]
    require(root["name"] == "classical-guitar", "Expected the assembled guitar")
    solids = {}
    for i in root["children"]:
        node = doc["nodes"][i]
        name = node["name"]
        require(
            name not in solids and "matrix" not in node and not node.get("children"),
            "Expected unique placed guitar members",
        )
        (prim,) = doc["meshes"][node["mesh"]]["primitives"]
        require(prim.get("mode", 4) == 4, "Expected triangular surfaces")
        pos = read(prim["attributes"]["POSITION"], "VEC3", 5122, "<i2", 3).reshape(
            -1, 3
        )
        idx = read(prim["indices"], "SCALAR", 5123, "<u2", 1).reshape(-1, 3)
        rotate = Rotation.from_quat(node.get("rotation", [0, 0, 0, 1]))
        offset = np.asarray(node.get("translation", [0, 0, 0]))
        xyz = rotate.apply(pos * np.asarray(node["scale"])) + offset
        solids[name] = Solid(xyz[idx], rotate.apply([1, 0, 0]), offset)
    return solids


def loops(face):
    """Oriented boundary loops of a horizontal face, longest first. Weld seam duplicates."""
    points, idx = np.unique(
        np.round(face[:, :, :2].reshape(-1, 2), 6), axis=0, return_inverse=True
    )
    edges = {}
    for a, b, c in idx.reshape(-1, 3):
        for start, end in ((a, b), (b, c), (c, a)):
            if (end, start) in edges:
                del edges[end, start]
            else:
                edges[start, end] = True
    forward = dict(edges.keys())
    require(len(forward) == len(edges), "Branched contact face")
    paths = []
    while forward:
        start = next(iter(forward))
        path = [start]
        end = forward.pop(start)
        while end != start:
            require(end in forward, "Open contact face")
            path.append(end)
            end = forward.pop(end)
        paths.append(points[path])
    return sorted(paths, key=lambda xy: abs(area(xy)), reverse=True)


def area(xy):
    x, y = xy.T
    return float((x @ np.roll(y, -1) - y @ np.roll(x, -1)) / 2)


def circle(xy):
    """Recover the bored diameter from the vertices, independent of tessellation."""
    design = np.column_stack((2 * xy, np.ones(len(xy))))
    a, b, k = np.linalg.lstsq(design, (xy**2).sum(axis=1), rcond=None)[0]
    r = float((k + a * a + b * b) ** 0.5)
    error = np.abs(np.linalg.norm(xy - [a, b], axis=1) - r)
    require(
        len(xy) >= 24 and error.max() < 0.02 and r > 0, "Expected one circular port"
    )
    return np.array([a, b]), r


def horizontal_area(solid, z):
    """Area of wood in a transverse cut, including the blocks and all voids."""
    total = 0
    for tri in solid.triangles:
        if min(tri[:, 2]) <= z < max(tri[:, 2]):
            cuts = {}
            for a, b in zip(tri, (tri[1], tri[2], tri[0])):
                if (a[2] > z) != (b[2] > z):
                    cuts[b[2] > z] = a + (b - a) * ((z - a[2]) / (b[2] - a[2]))
            x, y, _ = cuts[True]
            u, v, _ = cuts[False]
            total += x * v - u * y
    return abs(total) / 2


def measure(parts, playables):
    """Find the air prism, plate thicknesses, bridge footprint and six bearing lines."""
    fore, rear, sides = parts["soundboard"], parts["back"], parts["rim"]
    bridge, saddle, ring = parts["bridge"], parts["saddle"], parts["rosette"]
    floor = fore.lo[2]
    ceil = rear.hi[2]
    top_t, back_t = fore.hi[2] - floor, ceil - rear.lo[2]
    require(
        np.allclose(
            [fore.hi[2], sides.hi[2], sides.lo[2], bridge.lo[2], ring.hi[2]],
            [0, floor, ceil, 0, 0],
            atol=0.011,
        ),
        "A glue face has moved",
    )
    outside, port = loops(fore.plane(floor))
    (interior,) = loops(rear.plane(ceil))
    (path,) = loops(bridge.plane(0))
    outline = abs(area(interior))
    require(abs(outline - abs(area(outside))) < 0.1, "Top and back outlines differ")
    xy, radius = circle(port)
    air_depth = float(floor - ceil)
    braces = sorted(k for k in parts if k.startswith("brace_"))
    require(
        len(braces) == 14 and len(parts) == 54, "Missing braces or unexpected assembly"
    )
    beds = {}
    sections = {}
    for name in braces:
        bar = parts[name]
        bottom = name.startswith("brace_back_")
        z = bar.lo[2] if bottom else bar.hi[2]
        require(abs(z - (ceil if bottom else floor)) < 0.011, f"Unseated {name}")
        (bed,) = loops(bar.plane(z))
        beds[name] = bed.round(3).tolist()
        grain = bar.axis[:2]
        length = np.ptp(bed @ grain)
        width = np.ptp(bed @ np.array([-grain[1], grain[0]]))
        sections[name] = [
            round(float(x), 2) for x in (length, width, bar.hi[2] - bar.lo[2])
        ]

    wood = ["rim", "soundboard", "back", "rosette", "bridge", "saddle", *braces]
    volumes = {key: parts[key].volume for key in wood}
    require(min(volumes.values()) > 0, "Invalid orientation or empty body member")
    chamber = outline * air_depth - volumes["rim"] - sum(volumes[k] for k in braces)
    require(chamber > 0 and air_depth > 0, "Empty soundbox")
    require(
        abs(
            volumes["soundboard"]
            + volumes["rosette"]
            - (outline - abs(area(port))) * top_t
        )
        < 3,
        "Invalid port or inlay fit",
    )
    strings = [p for p in playables if p["role"] == "string"]
    require(len(strings) == 6, "Expected six strings")
    courses = sorted((p["saddle"] for p in strings), key=lambda v: -v[1])
    centres = np.asarray(courses)
    crown_x = (saddle.hi[0] + saddle.lo[0]) / 2
    require(np.max(abs(centres[:, 0] - crown_x)) < 0.015, "String line misses saddle")
    arm = (centres[0, 1] + centres[1, 1] - centres[-1, 1] - centres[-2, 1]) / 4
    require(12 < arm < 40, "Unsupported bridge tap positions")
    return {
        "outline_mm2": round(outline, 3),
        "outline_mm": outside.round(3).tolist(),
        "port_mm": xy.round(3).tolist(),
        "port_diameter_mm": round(2 * radius, 2),
        "top_mm": round(float(top_t), 3),
        "back_mm": round(float(back_t), 3),
        "depth_mm": round(float(fore.hi[2] - rear.lo[2]), 3),
        "inside_mm": round(air_depth, 3),
        "bore_mm2": round(
            float(outline - horizontal_area(sides, (ceil + floor) / 2)), 3
        ),
        "fan_mm": round(
            float(parts["brace_fan_4"].hi[2] - parts["brace_fan_4"].lo[2]), 3
        ),
        "saddle_mm": [saddle.lo[:2].round(3).tolist(), saddle.hi[:2].round(3).tolist()],
        "cavity_mm3": round(chamber, 3),
        "volumes_mm3": {k: round(v, 3) for k, v in volumes.items()},
        "brace_beds_mm": beds,
        "bars_mm": sections,
        "bridge_bed_mm": path.round(3).tolist(),
        "bridge_area_mm2": round(abs(area(path)), 3),
        "bridge_x_mm": round(float(crown_x), 3),
        "bridge_arm_mm": round(float(arm), 3),
        "tail_mm": round(float(rear.hi[0] - crown_x), 3),
    }
