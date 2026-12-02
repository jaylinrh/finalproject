"""Scrape speaker counts from Wikipedia.

This is the scraped dataset for the project. The source page is
"List of languages by total number of speakers", whose main table (based on
Ethnologue) lists each language with its first-language (L1), second-language
(L2) and total speakers, in millions.

The scraper only extracts the table as text. It does not clean anything:
values such as "1,121", "<1" and "N/a" are saved exactly as they appear, and
clean_merge.py handles them. Keeping the raw copy makes the cleaning steps
visible and repeatable.

Usage:
    python scrape_speakers.py
    python scrape_speakers.py --html saved_page.html   (offline copy)
"""

import argparse
import csv
from pathlib import Path

import requests
from bs4 import BeautifulSoup

PROJECT_DIR = Path(__file__).resolve().parent
OUTPUT_PATH = PROJECT_DIR / "data" / "speakers_raw.csv"

PAGE_URL = "https://en.wikipedia.org/wiki/List_of_languages_by_total_number_of_speakers"

# Wikipedia asks automated clients to identify themselves.
HEADERS = {"User-Agent": "CSCE567-student-project/1.0 (educational use)"}

COLUMNS = ["language", "family", "branch", "l1_speakers", "l2_speakers",
           "total_speakers", "un_official"]


def fetch_html(html_path: str | None) -> str:
    """Return the page HTML, from a saved file if given, otherwise from the web."""
    if html_path:
        return Path(html_path).read_text(encoding="utf-8")
    response = requests.get(PAGE_URL, headers=HEADERS, timeout=60)
    response.raise_for_status()
    return response.text


def find_speaker_table(soup: BeautifulSoup):
    """Return the first wikitable whose header mentions both L1 and Total."""
    for table in soup.find_all("table", class_="wikitable"):
        header_text = " ".join(th.get_text(" ", strip=True) for th in table.find_all("th"))
        if "L1" in header_text and "Total" in header_text:
            return table
    raise ValueError("Could not find the speaker table on the page.")


def extract_rows(table) -> list[list[str]]:
    """Extract data rows as lists of cell text.

    Header rows contain only <th> cells and are skipped. Some Wikipedia tables
    put the language name in a <th> cell, so both cell types are read.
    Citation markers such as [12] are removed from the text here only because
    they are page markup, not data.
    """
    rows = []
    for tr in table.find_all("tr"):
        if not tr.find("td"):
            continue
        for sup in tr.find_all("sup"):
            sup.decompose()
        cells = [cell.get_text(" ", strip=True) for cell in tr.find_all(["th", "td"])]
        # Some versions of the table add a rank column at the front.
        if len(cells) == len(COLUMNS) + 1 and cells[0].isdigit():
            cells = cells[1:]
        if len(cells) == len(COLUMNS):
            rows.append(cells)
    return rows


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--html", help="read a saved copy of the page instead of downloading")
    args = parser.parse_args()

    soup = BeautifulSoup(fetch_html(args.html), "lxml")
    rows = extract_rows(find_speaker_table(soup))

    OUTPUT_PATH.parent.mkdir(exist_ok=True)
    with OUTPUT_PATH.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(COLUMNS)
        writer.writerows(rows)

    print(f"Scraped {len(rows)} rows to {OUTPUT_PATH.relative_to(PROJECT_DIR)}")


if __name__ == "__main__":
    main()
