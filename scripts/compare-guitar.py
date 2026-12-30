"""Compare digital bridge tests with calibrated hammer responses, offline.

The external CC BY 4.0 archive is credited in NOTICES.md. Never reads or
produces performances, stores no measured impulse or playback asset.
Requires NumPy and SciPy only for this optional check.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from itertools import pairwise
from pathlib import Path

import numpy as np
from scipy.io import loadmat

ARCHIVE = "8a016fab0b3f086a49b2e740c2588fc61938fd09251aab5314413ea4bab72fb6"
RATE = 48000
BANDS = [
    58,
    85,
    116,
    155,
    180,
    235,
    287,
    360,
    450,
    600,
    750,
    900,
    1050,
    1200,
    1500,
    1900,
    2400,
    3000,
    4000,
    5000,
    6500,
    8500,
]
REFERENCE = (5, 27, 32)
ADDITIONAL = (8, 9, 10, 31, 34, 35, 36, 48, 49, 50, 63)


def spectrum(x):
    return np.fft.rfft(x, n=RATE, axis=1)[:, 1 : BANDS[-1]]


def levels(x):
    return np.array(
        [
            10 * np.log10(np.mean(abs(x[a - 1 : b - 1]) ** 2))
            for a, b in pairwise(BANDS)
        ]
    )


def measured(samples):
    # Source layout and calibration per Mores' Method.pdf and example script.
    # Three taps (bass/centre/treble), force, two accelerometers and three mics.
    data = samples.reshape(3, RATE, 6)
    window = 0.5 + 0.5 * np.cos(np.arange(1, RATE + 1) * np.pi / RATE)
    force = window * data[:, :, 0] * (4.4482 * 10000 / 92.90)
    acc = window[None, :, None] * data[:, :, 1:3] * (9.80665 * 10000 / 10.64)
    sound = window[None, :, None] * data[:, :, 3:] * (10000 / 50)
    # Acceleration / dF/dt gives velocity / force. DC is outside every band.
    velocity = spectrum(acc) / spectrum(np.diff(force, axis=1) * RATE)[:, :, None]
    pressure = spectrum(sound) / spectrum(force)[:, :, None]
    # Sums and differences refer rocking to the force application arm.
    return {
        "centre_mobility": levels(velocity[1].mean(axis=-1)),
        "rock_mobility": levels(
            (
                velocity[2, :, 0]
                - velocity[2, :, 1]
                - velocity[0, :, 0]
                + velocity[0, :, 1]
            )
            / 4
        ),
        "centre_pressure": levels(pressure[1]),
        "rock_pressure": levels((pressure[2] - pressure[0]) / 2),
    }


def compare(archive, audit):
    if hashlib.sha256(archive.read_bytes()).hexdigest() != ARCHIVE:
        raise ValueError(
            "Use qualified_selected_impulses.mat from DOI 10.5281/zenodo.4604577"
        )
    data = loadmat(archive)["qualified_selected_impulses"]
    if data.shape != (65, 144000, 6):
        raise ValueError("Changed sensor layout")
    observations = {i: measured(data[i - 1]) for i in (*REFERENCE, *ADDITIONAL)}
    report = {
        "source": "https://doi.org/10.5281/zenodo.4604577",
        "creator": "Robert Mores",
        "licence": "https://creativecommons.org/licenses/by/4.0/",
        "changes": "Reduced impulse responses to median RMS bands and compared with fitted modes.",
        "sha256": ARCHIVE,
        "bands_hz": BANDS,
        "reference": REFERENCE,
        "additional": ADDITIONAL,
    }
    for channel, name in (("common", "centre"), ("roll", "rock")):
        state = np.fromfile(audit / f"{channel}-{RATE}.f64le", "<f8").reshape(2, RATE)
        for field, response in zip(("mobility", "pressure"), spectrum(state) / RATE):
            key = f"{name}_{field}"
            digital = levels(response)
            if not np.isfinite(digital).all():
                raise ValueError("Invalid digital impulse response")
            result = {"model_db": digital.round(4).tolist()}
            for group in ("reference", "additional"):
                target = np.median(
                    [observations[i][key] for i in report[group]], axis=0
                )
                result[group + "_db"] = target.round(4).tolist()
                result[group + "_mae_db"] = round(
                    float(abs(target - digital).mean()), 4
                )
            report[key] = result
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("audit", type=Path)
    args = parser.parse_args()
    print(json.dumps(compare(args.archive, args.audit), indent=2, allow_nan=False))
