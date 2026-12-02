# Word Order in the World's Languages

CSCE 567 final project. An interactive D3.js page showing how the world's
languages order subject, object and verb, and how that choice predicts other
word-order patterns.

## Datasets

| Dataset | How it is obtained | Script |
|---|---|---|
| WALS Online v2020 (four CLDF tables: languages, parameters, values, codes) | Downloaded | `download_wals.py` |
| WALS CLDF v2020.4 `languages.csv`, used only for each language's region (v2020 leaves that column empty) | Downloaded | `download_wals.py` |
| Speaker counts, Wikipedia "List of languages by total number of speakers" | Scraped with requests + BeautifulSoup | `scrape_speakers.py` |

The two are joined by language name in `clean_merge.py`. Names that differ
between the sources are mapped in the `NAME_ALIASES` table; languages that
still do not match are written to `data/unmatched_speakers.csv`.

## Files

```
download_wals.py     downloads WALS and the map outline
scrape_speakers.py   scrapes the Wikipedia speaker table
clean_merge.py       cleans both datasets and merges them
index.html           the web page
style.css            page styles
main.js              all chart code (D3 v7)
data/                every CSV, raw and cleaned, plus cleaning_log.txt
```

## Run it

Requires Python 3.10 or newer.

```
pip install -r requirements.txt
python download_wals.py
python scrape_speakers.py
python clean_merge.py
```

Each step prints what it did. The cleaning counts are also saved to
`data/cleaning_log.txt`.

## View the page

The page loads CSV files, so it must be served over HTTP rather than opened
as a file:

```
python -m http.server 8000
```

Then open http://localhost:8000.

## Publish on GitHub Pages

1. Push this folder to a GitHub repository, including `data/`.
2. In the repository, go to Settings > Pages.
3. Choose "Deploy from a branch", select the main branch and the root folder, and save.

## Sources

- Dryer, Matthew S. & Haspelmath, Martin (eds.) 2013. WALS Online (v2020).
  Max Planck Institute for Evolutionary Anthropology. CC-BY-4.0. https://wals.info
- Wikipedia contributors. "List of languages by total number of speakers."
  CC-BY-SA-4.0. Figures from Ethnologue.
- Natural Earth 1:110m land outline. Public domain. https://www.naturalearthdata.com
- D3.js v7. https://d3js.org
