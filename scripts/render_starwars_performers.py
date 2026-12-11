"""Compatibility entry point for the artwork generator and legacy bake commands."""

from pathlib import Path
import subprocess


def bake():
    script = Path(__file__).with_name("render_frontier_units.mjs")
    subprocess.run(["node", str(script)], check=True)


if __name__ == "__main__":
    bake()
