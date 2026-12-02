"""Download the WALS CLDF tables and the land outline used by the map.

WALS (World Atlas of Language Structures) is the downloaded dataset for this
project. It is published as four related CSV files in the CLDF format, which
together count as one dataset. The script saves them unchanged to data/ so
the cleaning step always starts from the original files. It also saves the
languages.csv from release v2020.4, which is used only for each language's
region (v2020 leaves the Macroarea column empty).

The land outline (Natural Earth, public domain) is saved to data/ so the
web page does not depend on a third-party map server.

Usage:
    python download_wals.py
"""

from pathlib import Path

import requests

PROJECT_DIR = Path(__file__).resolve().parent
DATA_DIR = PROJECT_DIR / "data"

WALS_BASE_URL = "https://raw.githubusercontent.com/cldf-datasets/wals/v2020/cldf/"
WALS_FILES = ["languages.csv", "parameters.csv", "values.csv", "codes.csv"]

# The v2020 languages.csv leaves the Macroarea (region) column empty. Release
# v2020.4 fills it in, so its languages.csv is saved as well and used only for
# the region of each language. All feature values still come from v2020.
MACROAREA_URL = "https://raw.githubusercontent.com/cldf-datasets/wals/v2020.4/cldf/languages.csv"

LAND_URL = (
    "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/"
    "master/geojson/ne_110m_land.geojson"
)


def download(url: str, destination: Path) -> None:
    """Download one file and write it to disk, stopping on any HTTP error."""
    response = requests.get(url, timeout=60)
    response.raise_for_status()
    destination.write_bytes(response.content)
    size_kb = len(response.content) / 1024
    print(f"Saved {destination.relative_to(PROJECT_DIR)} ({size_kb:,.0f} KB)")


def main() -> None:
    DATA_DIR.mkdir(exist_ok=True)

    for file_name in WALS_FILES:
        download(WALS_BASE_URL + file_name, DATA_DIR / f"wals_{file_name}")

    download(MACROAREA_URL, DATA_DIR / "wals_languages_v2020.4.csv")

    download(LAND_URL, DATA_DIR / "land.geojson")


if __name__ == "__main__":
    main()
