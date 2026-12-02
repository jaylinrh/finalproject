"""Clean both datasets and merge them into one project table.

All files are read from and written to the data/ folder.

Inputs (from the other two scripts):
    wals_languages.csv, wals_parameters.csv, wals_values.csv, wals_codes.csv
    wals_languages_v2020.4.csv (used only for each language's region)
    speakers_raw.csv

Outputs:
    wals_word_order.csv      one row per language, one column per feature
    speakers_clean.csv       cleaned speaker counts (millions)
    project_table.csv        WALS table with speaker counts joined on (used by the page)
    unmatched_speakers.csv   scraped languages that did not match WALS
    cleaning_log.txt         counts for every cleaning step

Usage:
    python clean_merge.py
"""

import re
import unicodedata
from pathlib import Path

import pandas as pd

PROJECT_DIR = Path(__file__).resolve().parent
DATA_DIR = PROJECT_DIR / "data"

# WALS feature IDs used in the project, with readable column names.
FEATURES = {
    "81A": "word_order",       # order of subject, object and verb
    "83A": "object_verb",      # order of object and verb
    "85A": "adposition",       # prepositions vs. postpositions
    "86A": "genitive_noun",    # order of genitive and noun
    "87A": "adjective_noun",   # order of adjective and noun
}

# Wikipedia names that differ from the WALS name for the same language.
# Keys are normalized Wikipedia names (see normalize_name); values are WALS names.
# Extend this table with entries from unmatched_speakers.csv after a run.
NAME_ALIASES = {
    "mandarin chinese": "Mandarin",
    "yue chinese": "Cantonese",
    "standard german": "German",
    "iranian persian": "Persian",
    "western punjabi": "Panjabi",
    "eastern punjabi": "Panjabi",
    "punjabi": "Panjabi",
    "filipino": "Tagalog",
    "standard malay": "Malay",
    "modern standard arabic": "Arabic (Modern Standard)",
    "levantine arabic": "Arabic (Syrian)",
}

MISSING_MARKERS = {"", "n/a", "na", "-", "\u2014", "\u2013", "\u2014n/a", "unknown"}

log_lines: list[str] = []


def log(message: str) -> None:
    """Print a message and keep it for the cleaning log file."""
    print(message)
    log_lines.append(message)


# ---------------------------------------------------------------------------
# WALS
# ---------------------------------------------------------------------------

def build_wals_table() -> pd.DataFrame:
    """Join the four WALS CSV files into one row per language."""
    languages = pd.read_csv(DATA_DIR / "wals_languages.csv")
    parameters = pd.read_csv(DATA_DIR / "wals_parameters.csv")
    values = pd.read_csv(DATA_DIR / "wals_values.csv")
    codes = pd.read_csv(DATA_DIR / "wals_codes.csv")

    log("WALS")
    log(f"  languages.csv: {len(languages):,} rows; values.csv: {len(values):,} rows")

    # parameters.csv describes each feature; confirm all five are present.
    feature_ids = list(FEATURES)
    found = parameters[parameters["ID"].isin(feature_ids)]
    missing = set(feature_ids) - set(found["ID"])
    if missing:
        raise ValueError(f"Features not found in parameters.csv: {sorted(missing)}")
    for _, row in found.iterrows():
        log(f"  {row['ID']}: {row['Name']}")

    # Keep only the five features, then replace each code with its label.
    selected = values[values["Parameter_ID"].isin(feature_ids)]
    selected = selected.merge(
        codes[["ID", "Name"]].rename(columns={"ID": "Code_ID", "Name": "Feature_Value"}),
        on="Code_ID",
        how="left",
    )
    log(f"  values for the five features: {len(selected):,}")

    # One row per language, one column per feature. Each language should have
    # at most one value per feature; stop with a clear message if not.
    duplicates = selected.duplicated(subset=["Language_ID", "Parameter_ID"]).sum()
    log(f"  duplicate language/feature pairs: {duplicates}")
    if duplicates:
        raise ValueError(f"{duplicates} languages have more than one value for a feature")
    wide = selected.pivot(
        index="Language_ID",
        columns="Parameter_ID",
        values="Feature_Value",
    ).reset_index()

    wals = languages.merge(wide, left_on="ID", right_on="Language_ID", how="left")
    wals = wals.drop(columns="Language_ID")  # same values as ID

    # v2020 leaves Macroarea empty; take each language's region from v2020.4.
    regions = pd.read_csv(DATA_DIR / "wals_languages_v2020.4.csv", usecols=["ID", "Macroarea"])
    wals["Macroarea"] = wals["ID"].map(regions.set_index("ID")["Macroarea"])

    keep = ["ID", "Name", "Family", "Genus", "Macroarea", "Latitude", "Longitude",
            "ISO639P3code", "Glottocode", *feature_ids]
    wals = wals[keep].rename(columns={
        "ID": "id", "Name": "name", "Family": "family", "Genus": "genus",
        "Macroarea": "macroarea", "Latitude": "latitude", "Longitude": "longitude",
        "ISO639P3code": "iso_code", "Glottocode": "glottocode", **FEATURES,
    })

    feature_columns = list(FEATURES.values())
    before = len(wals)
    wals = wals.dropna(subset=feature_columns, how="all")
    log(f"  dropped {before - len(wals):,} languages coded for none of the five features")

    before = len(wals)
    wals = wals.dropna(subset=["latitude", "longitude"])
    log(f"  dropped {before - len(wals):,} languages without coordinates")

    log(f"  regions from v2020.4: {wals['macroarea'].notna().sum():,} languages; "
        f"{wals['macroarea'].isna().sum()} without a region set to Unknown")
    wals["macroarea"] = wals["macroarea"].fillna("Unknown")
    log(f"  WALS table: {len(wals):,} languages")
    for column in feature_columns:
        log(f"    {column}: {wals[column].notna().sum():,} languages coded")
    return wals


# ---------------------------------------------------------------------------
# Speaker counts
# ---------------------------------------------------------------------------

def normalize_name(name: str) -> str:
    """Lowercase, remove accents and parenthetical notes, collapse spaces."""
    text = unicodedata.normalize("NFKD", str(name))
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    text = re.sub(r"\(.*?\)", " ", text)
    return re.sub(r"\s+", " ", text).strip().lower()


def parse_millions(raw) -> tuple[float, bool]:
    """Convert a table value to millions of speakers.

    Returns (value, below_one) where below_one marks the "<1" entries, which
    are stored as 0.5 million.
    """
    text = re.sub(r"\[.*?\]", "", str(raw)).strip().lower()
    if text in MISSING_MARKERS or text == "nan":
        return float("nan"), False
    if text.startswith("<"):
        return 0.5, True
    text = text.replace(",", "")
    multiplier = 1.0
    if "billion" in text:
        multiplier = 1000.0
    match = re.search(r"\d+(\.\d+)?", text)
    if not match:
        return float("nan"), False
    return float(match.group()) * multiplier, False


def clean_speakers() -> pd.DataFrame:
    """Clean the raw scraped table."""
    raw = pd.read_csv(DATA_DIR / "speakers_raw.csv", dtype=str, keep_default_na=False)
    log("")
    log("Speaker counts (Wikipedia)")
    log(f"  raw rows: {len(raw)}")

    speakers = raw.apply(lambda column: column.str.strip())

    before = len(speakers)
    speakers = speakers[speakers["language"] != ""]
    log(f"  removed {before - len(speakers)} empty rows")

    # "English (excl. creole languages)" -> name "English", note kept separately.
    speakers["scope_note"] = speakers["language"].str.extract(r"\((.*?)\)", expand=False)
    speakers["language"] = speakers["language"].str.replace(r"\s*\(.*?\)", "", regex=True)

    before = len(speakers)
    speakers = speakers.drop_duplicates(subset="language", keep="first")
    log(f"  removed {before - len(speakers)} duplicate languages")

    below_one_count = 0
    missing_count = 0
    for column in ["l1_speakers", "l2_speakers", "total_speakers"]:
        parsed = speakers[column].map(parse_millions)
        speakers[column] = parsed.map(lambda pair: pair[0])
        below_one_count += int(parsed.map(lambda pair: pair[1]).sum())
        missing_count += int(speakers[column].isna().sum())
    log(f"  converted text to numbers (millions); '<1' values set to 0.5: {below_one_count}")
    log(f"  missing values (N/a) left empty: {missing_count}")

    # Fill a missing total from L1 + L2, and flag totals that disagree.
    fill = speakers["total_speakers"].isna() & speakers["l1_speakers"].notna()
    speakers.loc[fill, "total_speakers"] = (
        speakers.loc[fill, "l1_speakers"] + speakers.loc[fill, "l2_speakers"].fillna(0)
    )
    log(f"  totals filled from L1 + L2: {int(fill.sum())}")

    difference = (speakers["total_speakers"]
                  - speakers["l1_speakers"] - speakers["l2_speakers"]).abs()
    speakers["total_mismatch"] = difference > 2  # allow for rounding
    log(f"  totals that differ from L1 + L2 by more than 2 million: "
        f"{int(speakers['total_mismatch'].sum())}")

    # Outliers are real (English, Mandarin), so they are flagged, not removed.
    q1, q3 = speakers["total_speakers"].quantile([0.25, 0.75])
    speakers["outlier"] = speakers["total_speakers"] > q3 + 1.5 * (q3 - q1)
    log(f"  outliers by the 1.5 x IQR rule (kept, flagged): "
        f"{', '.join(speakers.loc[speakers['outlier'], 'language'])}")

    speakers["un_official"] = speakers["un_official"].str.lower().eq("yes")
    speakers["match_key"] = speakers["language"].map(normalize_name)
    log(f"  clean rows: {len(speakers)}")
    return speakers


# ---------------------------------------------------------------------------
# Merge
# ---------------------------------------------------------------------------

def wals_key(name: str) -> str:
    """Lowercase WALS name without accents.

    Parentheses are kept because WALS uses them for dialects,
    e.g. "Arabic (Egyptian)".
    """
    text = unicodedata.normalize("NFKD", str(name))
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", text).strip().lower()


def find_wals_key(speaker_key: str, wals_keys: set[str]) -> str | None:
    """Return the WALS key for a normalized Wikipedia name, or None."""
    if speaker_key in NAME_ALIASES:
        candidate = wals_key(NAME_ALIASES[speaker_key])
        return candidate if candidate in wals_keys else None
    if speaker_key in wals_keys:
        return speaker_key
    # Wikipedia "Egyptian Arabic" is WALS "Arabic (Egyptian)".
    dialect = re.fullmatch(r"(\w+) arabic", speaker_key)
    if dialect:
        candidate = f"arabic ({dialect.group(1)})"
        if candidate in wals_keys:
            return candidate
    return None


def merge(wals: pd.DataFrame, speakers: pd.DataFrame) -> pd.DataFrame:
    """Join speaker counts onto the WALS table by language name."""
    wals = wals.copy()
    wals["match_key"] = wals["name"].map(wals_key)
    wals_keys = set(wals["match_key"])

    speakers = speakers.copy()
    speakers["match_key"] = speakers["match_key"].map(
        lambda key: find_wals_key(key, wals_keys))

    matched = speakers[speakers["match_key"].notna()]
    unmatched = speakers[speakers["match_key"].isna()]

    # If one WALS name appears twice, keep the row coded for the most features.
    feature_columns = list(FEATURES.values())
    wals["features_coded"] = wals[feature_columns].notna().sum(axis=1)
    duplicated = wals.duplicated(subset="match_key", keep=False)
    keyed = wals.sort_values("features_coded", ascending=False)
    keep_ids = set(keyed.drop_duplicates(subset="match_key")["id"])

    # Two scraped rows can map to one WALS language (Western and Eastern
    # Punjabi are both "Panjabi" in WALS); their counts are added together.
    count_columns = ["l1_speakers", "l2_speakers", "total_speakers"]
    combined = matched.groupby("match_key", as_index=False)[count_columns].sum(min_count=1)
    log(f"  scraped rows combined into one WALS language: {len(matched) - len(combined)}")

    project = wals.merge(combined, on="match_key", how="left")
    project.loc[~project["id"].isin(keep_ids), count_columns] = float("nan")
    project = project.drop(columns=["match_key", "features_coded"])

    log("")
    log("Merge")
    log(f"  WALS names shared by more than one language: {int(duplicated.sum())}")
    log(f"  scraped languages matched to WALS: {len(matched)} of {len(speakers)}")
    if len(unmatched):
        log(f"  unmatched: {', '.join(unmatched['language'])}")
    log(f"  project table: {len(project):,} rows, "
        f"{project['total_speakers'].notna().sum()} with speaker counts")

    unmatched[["language", "family", "branch", "total_speakers"]].to_csv(
        DATA_DIR / "unmatched_speakers.csv", index=False)
    return project


def main() -> None:

    wals = build_wals_table()
    speakers = clean_speakers()
    project = merge(wals, speakers)

    wals.to_csv(DATA_DIR / "wals_word_order.csv", index=False)
    speakers.drop(columns="match_key").to_csv(DATA_DIR / "speakers_clean.csv", index=False)
    project.to_csv(DATA_DIR / "project_table.csv", index=False)
    (DATA_DIR / "cleaning_log.txt").write_text("\n".join(log_lines) + "\n", encoding="utf-8")
    print("\nSaved clean files to data/")


if __name__ == "__main__":
    main()
