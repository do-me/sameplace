from urllib.parse import unquote, urlsplit

import pandas as pd
import pytest
from flask import url_for

from sameplace.app import PairSegmentConverter, create_app
from sameplace.place_pairs import PAIR_KEY
from sameplace.state import PLACES_LABELS
from tests.conftest import DEFAULT_KEYS, MATCH


@pytest.fixture
def app(pairs_path):
    return create_app(str(pairs_path), annotation_redundancy=0, consensus_margin=1)


@pytest.fixture
def client(app):
    client = app.test_client()
    resp = client.post("/start-session", data={"username": "alice", "labelmode": "remaining", "dataset": "pairs"})
    assert resp.status_code == 200
    return client


def pair_url(app, key, endpoint="labeling.label_pair"):
    first, second = f"{key[1]}:{key[0]}", f"{key[3]}:{key[2]}"
    with app.test_request_context():
        return url_for(endpoint, ft="places", first=first, second=second)


def key_form(key):
    return dict(zip(PAIR_KEY, key))


def hidden_key(html):
    import re
    from html import unescape

    found = dict(re.findall(r'name="(id|provider|base_id|base_provider)" value="([^"]*)"', html))
    return tuple(unescape(found[c]) for c in PAIR_KEY)


@pytest.mark.parametrize("raw", ["osm:osm-4", "rec/10&x", "a:b", "NA", "~2F", "50%~/~7E", "x y?#"])
def test_pair_segment_converter_round_trip(raw):
    converter = PairSegmentConverter(None)
    url_segment = converter.to_url(raw)

    assert "/" not in unquote(url_segment)  # survives WSGI decoding of %2F
    assert converter.to_python(unquote(url_segment)) == raw


def test_pair_urls_are_readable(app):
    assert pair_url(app, ("osm-4", "osm", "gers-04", "osm")) == "/places/label/osm:osm-4/osm:gers-04"
    assert pair_url(app, ("a:b", "osm", "rec/10&x", "meta")) == "/places/label/osm:a:b/meta:rec~2F10&x"
    assert pair_url(app, ("NA", "osm", "gers-4", "osm"), "labeling.review_pair") == "/places/review/osm:NA/osm:gers-4"


@pytest.mark.parametrize("key", DEFAULT_KEYS)
def test_label_pair_url_round_trip(app, client, key):
    resp = client.get(pair_url(app, key))

    assert resp.status_code == 200
    assert hidden_key(resp.get_data(as_text=True)) == key


def test_label_pair_without_key_redirects_to_next_pair_url(app, client):
    resp = client.get("/places/label")

    # The pair URL lands in the browser history, so Back returns to this exact pair
    assert resp.status_code == 302
    next_page = client.get(resp.headers["Location"])
    assert next_page.status_code == 200
    key = hidden_key(next_page.get_data(as_text=True))
    assert key in DEFAULT_KEYS
    assert resp.headers["Location"] == pair_url(app, key)


@pytest.mark.parametrize("new_label", PLACES_LABELS)
def test_back_to_labelled_pair_overrides_label_and_continues(app, client, tmp_path, new_label):
    first = hidden_key(client.get("/places/label", follow_redirects=True).get_data(as_text=True))
    second = hidden_key(client.get(client.post("/places/store-label", data={**key_form(first), "label": MATCH}).headers["Location"]).get_data(as_text=True))
    client.post("/places/store-label", data={**key_form(second), "label": MATCH})

    back = client.get(pair_url(app, first))
    assert back.status_code == 200
    assert hidden_key(back.get_data(as_text=True)) == first

    resp = client.post("/places/store-label", data={**key_form(first), "label": new_label, "notes": "changed my mind"})

    assert resp.status_code == 303
    next_key = hidden_key(client.get(resp.headers["Location"]).get_data(as_text=True))
    assert next_key not in (first, second)

    stored = pd.read_csv(tmp_path / "labels-pairs.csv", dtype=str, keep_default_na=False)
    assert list(stored.columns) == ["id", "provider", "base_id", "base_provider", "label", "notes", "username", "time"]
    rows = stored[stored[list(PAIR_KEY)].apply(tuple, axis=1) == first]
    assert rows[["label", "notes", "username"]].values.tolist() == [[new_label, "changed my mind", "alice"]]
    assert len(stored) == 2


def test_label_pair_with_unknown_or_malformed_path(app, client):
    assert client.get(pair_url(app, ("x", "meta", "gers-1", "meta"))).status_code == 404
    assert client.get("/places/label/osm-4/osm:gers-04").status_code == 400


def test_store_label_persists_contract_columns_and_redirects_to_next_pair(app, client, tmp_path):
    key = DEFAULT_KEYS[0]
    resp = client.post("/places/store-label", data={**key_form(key), "label": MATCH, "notes": "same place"})

    assert resp.status_code == 303
    location = resp.headers["Location"]
    assert urlsplit(location).path.startswith("/places/label/")
    next_page = client.get(location)
    assert next_page.status_code == 200
    next_key = hidden_key(next_page.get_data(as_text=True))
    assert location == pair_url(app, next_key)
    assert next_key in DEFAULT_KEYS and next_key != key

    stored = pd.read_csv(tmp_path / "labels-pairs.csv", dtype=str, keep_default_na=False)
    assert list(stored.columns) == ["id", "provider", "base_id", "base_provider", "label", "notes", "username", "time"]
    assert stored.loc[0, list(PAIR_KEY)].tolist() == list(key)
    assert stored.loc[0, ["label", "notes", "username"]].tolist() == [MATCH, "same place", "alice"]


def test_review_pair_by_path(app, client):
    key = DEFAULT_KEYS[5]
    client.post("/places/store-label", data={**key_form(key), "label": MATCH})

    assert client.get(pair_url(app, key, "labeling.review_pair")).status_code == 200


def test_store_label_rejects_missing_or_unknown_keys(client):
    assert client.post("/places/store-label", data={"label": MATCH}).status_code == 400
    assert client.post("/places/store-label", data={"id": "007", "label": MATCH}).status_code == 400
    assert client.post("/places/store-label", data={**key_form(("x", "meta", "gers-1", "meta")), "label": MATCH}).status_code == 404
    assert client.post("/places/store-label", data={**key_form(DEFAULT_KEYS[0]), "label": "yes"}).status_code == 400
    assert client.post("/places/store-label", data={**key_form(DEFAULT_KEYS[0]), "label": "uncertain"}).status_code == 400
    assert client.post("/places/store-label", data={**key_form(DEFAULT_KEYS[0]), "label": "renamed"}).status_code == 400


def test_download_results(client, tmp_path):
    client.post("/places/store-label", data={**key_form(DEFAULT_KEYS[0]), "label": MATCH})
    client.post("/places/store-label", data={**key_form(DEFAULT_KEYS[1]), "label": "renamed_rebranded"})
    client.post("/places/store-label", data={**key_form(DEFAULT_KEYS[2]), "label": "unsure"})

    resp = client.get("/download-results")

    assert resp.status_code == 200
    labeled = pd.read_csv(tmp_path / "labeled-pairs.csv", dtype=str, keep_default_na=False)
    assert list(labeled.columns) == [
        *PAIR_KEY, "count_match", "count_no_match", "count_unsure", "count_moved", "count_renamed_rebranded", "label", "notes"
    ]
    assert set(labeled[list(PAIR_KEY)].itertuples(index=False, name=None)) == set(DEFAULT_KEYS[:3])


def test_buildings_pair_url_unchanged(tmp_path):
    import shutil

    from tests.conftest import BUILDINGS_ZIP

    shutil.copy(BUILDINGS_ZIP, tmp_path / "buildings.zip")
    app = create_app(str(tmp_path / "buildings.zip"), annotation_redundancy=0, consensus_margin=1)
    client = app.test_client()
    client.post("/start-session", data={"username": "alice", "labelmode": "remaining", "dataset": "buildings"})

    S = app.state_handler.get("buildings")
    id_existing, id_new = S.get_next_pair("remaining")
    with app.test_request_context():
        url = url_for("labeling.label_pair", ft="buildings", first=id_existing, second=id_new)

    assert url == f"/buildings/label/{id_existing}/{id_new}"
    resp = client.get(url)
    assert resp.status_code == 200
    html = resp.get_data(as_text=True)
    for places_only in ("places-settings-popover", "places-shortcuts-popover", "sp-shortcuts-trigger", "places.css", "places_ui.js", "places_map.js"):
        assert places_only not in html
    assert 'href="/buildings/review"' in html

    # Buildings review mode still renders cleanly without attr_table.html
    assert client.post("/buildings/store-label", data={"id_existing": id_existing, "id_new": id_new, "label": "yes"}).status_code == 303
    rev_resp = client.get("/buildings/review")
    assert rev_resp.status_code == 200
    rev_html = rev_resp.get_data(as_text=True)
    assert "Match (1:0)" in rev_html and "attr_table" not in rev_html and "Search Google Maps" not in rev_html


def test_download_results_rejects_unknown_username_on_places_dataset(app):
    fresh_client = app.test_client()
    with fresh_client.session_transaction() as sess:
        sess["dataset"] = "pairs"
        sess["username"] = "unknown"

    resp = fresh_client.get("/download-results?view=vertical")
    assert resp.status_code == 302
    assert resp.headers["Location"] == "/places/?view=vertical"


def test_haversine_distance_and_formatting(app):
    from shapely.geometry import Point
    from sameplace import places_ui
    from sameplace.spatial import format_distance, haversine_distance_m

    same = haversine_distance_m(Point(13.40, 52.52), Point(13.40, 52.52))
    assert same == 0.0
    assert format_distance(0.0) == "Same spot"
    assert format_distance(0.4) == "Same spot"
    assert format_distance(0.6) == "1 m"
    assert format_distance(1.0) == "1 m"
    assert format_distance(999.4) == "999 m"
    assert format_distance(999.6) == "1.0 km"
    assert format_distance(9999.6) == "10 km"
    assert format_distance(float("nan")) == "—"
    assert format_distance(-5.0) == "—"

    short = haversine_distance_m(Point(-82.09011, 35.04255), Point(-82.09005, 35.04243))
    assert 10 < short < 20
    assert format_distance(short).endswith(" m")

    far = haversine_distance_m(Point(13.40, 52.52), Point(13.42, 52.52))
    assert 1300 < far < 1400
    assert format_distance(far) == "1.4 km"

    # Never emit "Same spot apart" in build_pair_context
    S = app.state_handler.get("pairs")
    k0 = DEFAULT_KEYS[0]
    ctx = places_ui.build_pair_context(S, k0, S.get_candidate_attr(k0), "alice", "remaining", "pairs", n_left=3)
    assert "Same spot apart" not in ctx["distance_text"]


def test_compare_place_attrs_normalizes_phones_and_urls():
    from sameplace.places_ui import compare_place_attrs, parse_urls

    a = {
        "name": "Kangaroo Express",
        "address": "12020 Asheville Hwy, Inman",
        "taxonomy": "convenience_store",
        "phone": "8644723777",
        "website": "https://www.circlek.com/",
        "socials": "—",
        "email": "HELP@CircleK.com, ops@example.com",
        "brand": "—",
        "operating_status": "open",
        "provider": "microsoft",
    }
    b = {
        "name": "Circle K",
        "address": "12020 Asheville Hwy, Inman",
        "taxonomy": "convenience_store",
        "phone": "+1 864-472-3777",
        "website": "http://circlek.com, https://www.circlek.com/store-locator/1502",
        "socials": "—",
        "email": "help@circlek.com",
        "brand": "—",
        "operating_status": "open",
        "provider": "DAC",
    }
    status = compare_place_attrs(a, b)
    assert status["name"] == "diff"
    assert status["address"] == "same"
    assert status["phone"] == "same"
    assert status["website"] == "same"
    assert status["socials"] == "both_missing"
    assert status["email"] == "same"
    assert compare_place_attrs({**a, "email": "a@example.com"}, {**b, "email": "b@example.com"})["email"] == "diff"
    assert compare_place_attrs({**a, "email": "—"}, {**b, "email": "—"})["email"] == "both_missing"

    # Non-http(s), malformed IPv6, and empty-host URLs are safely rejected without crashing
    assert parse_urls("javascript:alert(1), http://[::1, https://, https://example.com/a") == [
        {"href": "https://example.com/a", "label": "example.com/a", "raw": "https://example.com/a"}
    ]
    # Single URL containing commas (e.g. Google Maps viewport) stays intact; comma-joined http(s) lists split
    gmaps = "https://www.google.com/maps/@35.0,-82.0,17z"
    assert parse_urls(gmaps) == [{"href": gmaps, "label": "google.com/maps/@35.0,-82.0,17z", "raw": gmaps}]
    assert [u["label"] for u in parse_urls("https://a.com/x,https://b.com/y")] == ["a.com/x", "b.com/y"]

    # Uppercase WWW., query-string distinction, and tracking-param stripping
    assert compare_place_attrs(
        {**a, "socials": "https://WWW.Instagram.com/foo"},
        {**b, "socials": "https://instagram.com/foo"},
    )["socials"] == "same"
    assert compare_place_attrs(
        {**a, "socials": "https://facebook.com/profile.php?id=111"},
        {**b, "socials": "https://facebook.com/profile.php?id=222"},
    )["socials"] == "diff"
    assert compare_place_attrs(
        {**a, "website": "https://WWW.Example.com/a?x=1&utm_source=fb&fbclid=123"},
        {**b, "website": "http://example.com/a/?x=1&gclid=456"},
    )["website"] == "same"


def test_places_ui_renders_pr143_labels_guide_and_prior_vote(app, client):
    key = DEFAULT_KEYS[0]
    page = client.get(pair_url(app, key)).get_data(as_text=True)

    guide_url = "https://docs.overturemaps.org/guides/places/labeling-guide/"
    for expected in (
        "No match",
        "Match",
        "Renamed / Rebranded",
        "Moved",
        "Unsure",
        f'href="{guide_url}"',
        'target="_blank"',
        'rel="noopener noreferrer"',
        "data-guide-link",
        'id="places-map"',
        'data-layout-mode="horizontal"',
        'data-layout-mode="vertical"',
        'data-float-toggle',
        'data-float-grip',
        'data-resize-dir="se"',
        'data-lookup-records=',
        '<th scope="col">Record</th>',
        'Email',
        'info@example.com',
        'class="sp-cell-email',
        'class="sp-cell-val"',
        'class="copy-button sp-cell-copy"',
        'data-copy-text="https://example.com"',
        'data-copy-text="https://www.facebook.com/a, https://www.instagram.com/a"',
        'class="sp-rec-cell-inner"',
        'class="sp-vhead-inner"',
        'class="sp-rec-actions"',
        '<span class="sp-vhead-label">Record A</span>',
        '<span class="sp-vhead-label">Record B</span>',
        'aria-label="Copy Record A name"',
        'aria-label="Copy Record B address"',
        'popovertarget="places-settings-popover"',
        'id="places-settings-popover"',
        'class="sp-tool-btn sp-tool-btn-icon sp-shortcuts-trigger"',
        'popovertarget="places-shortcuts-popover"',
        'id="places-shortcuts-popover"',
        'id="sp-shortcuts-lookup-group"',
        'id="sp-shortcuts-lookup-list"',
        'id="places-pinned-stats"',
        'id="sp-unpin-leaderboard"',
        'id="sp-setting-highlight-matches"',
        "Shade cells when Record A and B match",
        'id="sp-setting-match-color"',
        'id="sp-setting-match-color-reset"',
        'id="sp-setting-thematic-basemap"',
        'id="sp-setting-satellite-basemap"',
        'class="sp-style-details"',
        '<summary>Add new map style</summary>',
        'id="sp-custom-styles-list"',
        'id="sp-custom-style-form"',
        'id="sp-custom-style-name"',
        'id="sp-custom-style-kind"',
        'id="sp-custom-style-url"',
        'id="sp-setting-pin-leaderboard"',
        'maplibre-gl@6.23.1/dist/maplibre-gl.css',
        'integrity="sha384-',
        'crossorigin="anonymous"',
        '<script type="importmap">',
        'maplibre-gl@6.23.1/dist/maplibre-gl.mjs',
        '<script type="module" src="/static/js/places_ui.js">',
        '<script type="module" src="/static/js/places_map.js">',
        'data-label="renamed_rebranded"',
        'data-label="moved"',
        'data-label="unsure"',
        '<kbd class="sp-kbd">R</kbd>',
        '<kbd class="sp-kbd">M</kbd>',
        '<kbd class="sp-kbd">U</kbd>',
        'id="sp-lookup-list"',
        'id="sp-lookup-add-form"',
        'id="sp-lookup-preset"',
        'id="sp-lookup-place"',
        'id="sp-lookup-icon-btn"',
        'id="sp-icon-picker"',
        'id="sp-picker-tab-icons"',
        'id="sp-picker-tab-emoji"',
        'id="sp-emoji-input"',
        'id="sp-lookup-url"',
        'id="sp-lookup-key-a"',
        'id="sp-lookup-key-b"',
        'placeholder="https://example.com/?q={name} {address}"',
        'id="sp-lookup-reset"',
        '>Clear all<',
        '<link rel="icon" type="image/svg+xml" href="/static/favicon.svg"',
        'data-preserve-state class="sp-brand"',
        'class="sp-cell-tools"',
        'class="sp-cell-actions"',
        'data-field="address" data-rec-letter="A" data-rec-num="1"',
        'data-field="provider" data-rec-letter="B" data-rec-num="2"',
    ):
        assert expected in page

    expected_tokens = (
        "{name}", "{address}", "{taxonomy}", "{phone}", "{website}", "{socials}",
        "{email}", "{brand}", "{lat}", "{lon}",
    )
    for tok in expected_tokens:
        assert f'class="sp-token-chip" data-insert-token="{tok}"' in page
    for removed_tok in ("{confidence}", "{status}", "{provider}", "{id}", "{query}", "{web_query}"):
        assert f'data-insert-token="{removed_tok}"' not in page
        assert removed_tok not in page

    favicon_resp = client.get("/static/favicon.svg")
    assert favicon_resp.status_code == 200
    assert "image/svg+xml" in favicon_resp.content_type
    assert b"<svg" in favicon_resp.data and b"#4051CC" in favicon_resp.data and b"#B54F00" in favicon_resp.data

    import json as _json
    import re as _re
    from html import unescape as _unescape

    lr_match = _re.search(r"data-lookup-records='([^']+)'", page)
    assert lr_match is not None
    lookup_records = _json.loads(_unescape(lr_match.group(1)))
    expected_record_keys = {
        "name", "address", "taxonomy", "phone", "website", "socials",
        "email", "brand", "lat", "lon",
    }
    assert set(lookup_records["A"].keys()) == expected_record_keys
    assert set(lookup_records["B"].keys()) == expected_record_keys
    assert lookup_records["A"]["taxonomy"] == "coffee shop"
    assert lookup_records["A"]["socials"] == "https://www.facebook.com/a, https://www.instagram.com/a"
    for omitted in ("confidence", "status", "provider", "id", "query", "web_query"):
        assert omitted not in lookup_records["A"] and omitted not in lookup_records["B"]

    assert "mailto:" not in page
    assert "maplibre-gl@5" not in page
    assert "maplibre-gl.js" not in page
    assert 'data-label="uncertain"' not in page
    assert 'data-label="renamed"' not in page
    assert 'data-layout-mode="overlay"' not in page
    assert "sp-mode-switch" not in page
    assert 'href="/places/review"' not in page
    assert "sp-review-mode-tag" not in page
    assert "google.com/maps" not in page
    assert "translate.google.com" not in page
    assert "btn-secondary" not in page
    assert "actionsPending" not in page
    assert 'class="copy-tip"' not in page
    assert 'id="sp-lookup-glyph"' not in page

    # Structural check: sp-rec-actions live inside <th> with abbr="Record A"/"Record B" and hold NO copy buttons;
    # per-cell .sp-cell-copy buttons and .sp-cell-actions slots live inside data-field <td> cells
    from html.parser import HTMLParser

    class TableStructureParser(HTMLParser):
        def __init__(self):
            super().__init__()
            self.stack = []
            self.action_parents = []
            self.name_td_has_actions = False
            self.copy_in_rec_actions = False
            self.cell_copy_count = 0
            self.cell_action_slots = 0
            self.field_tds = []

        def handle_starttag(self, tag, attrs):
            attr_map = dict(attrs)
            classes = set((attr_map.get("class") or "").split())
            if tag == "td" and "data-field" in attr_map:
                self.field_tds.append(
                    (attr_map["data-field"], attr_map.get("data-rec-letter"), attr_map.get("data-rec-num"))
                )
            if "sp-rec-actions" in classes:
                th_ancestor = next((a for t, a in reversed(self.stack) if t == "th"), None)
                td_ancestor = next((a for t, a in reversed(self.stack) if t == "td"), None)
                self.action_parents.append((th_ancestor.get("abbr") if th_ancestor else None, td_ancestor is not None))
                if td_ancestor and "sp-cell-name" in (td_ancestor.get("class") or "").split():
                    self.name_td_has_actions = True
            if "copy-button" in classes:
                if any("sp-rec-actions" in (a.get("class") or "").split() for _, a in self.stack):
                    self.copy_in_rec_actions = True
            if "sp-cell-copy" in classes:
                self.cell_copy_count += 1
            if "sp-cell-actions" in classes:
                self.cell_action_slots += 1
            self.stack.append((tag, attr_map))

        def handle_endtag(self, tag):
            while self.stack:
                popped, _ = self.stack.pop()
                if popped == tag:
                    break

    parser = TableStructureParser()
    parser.feed(page)
    assert parser.action_parents == [
        ("Record A", False),
        ("Record B", False),
        ("Record A", False),
        ("Record B", False),
    ]
    assert not parser.name_td_has_actions
    assert not parser.copy_in_rec_actions
    # All 11 attributes are populated for both A and B in both Horizontal and Vertical tables (11 * 2 * 2 = 44)
    assert parser.cell_copy_count == 44
    assert parser.cell_action_slots == 44
    assert len(parser.field_tds) == 44
    expected_fields = {
        "name", "address", "taxonomy", "phone", "website", "socials",
        "email", "brand", "confidence", "operating_status", "provider",
    }
    assert {f for f, _, _ in parser.field_tds} == expected_fields
    assert all((ltr, num) in {("A", "1"), ("B", "2")} for _, ltr, num in parser.field_tds)

    # Both horizontal and vertical tables embed lookup icons inside the Record cell, not Name
    assert page.count('class="sp-rec-actions"') == 4
    assert "sp-name-actions" not in page
    assert "sp-cell-name-inner" not in page
    assert "Record A (meta)" not in page
    assert "Record B (meta)" not in page
    assert "sp-rec-tools-group" not in page
    assert "places-guide-dialog" not in page
    assert "places-shortcuts-dialog" not in page
    assert "data-open-dialog" not in page
    assert "placeholder for public labeling guide url" not in page
    assert "tf-places-labels/pull/143" not in page
    assert "Search pair" not in page
    assert "<th>Lookup</th>" not in page
    assert "·" not in page and "&middot;" not in page

    # Revisiting a pair after labeling shows the previous decision for easy override
    client.post("/places/store-label", data={**key_form(key), "label": "renamed_rebranded", "notes": "rebranded"})
    revisited = client.get(pair_url(app, key)).get_data(as_text=True)
    assert "Previously labeled: Renamed / Rebranded" in revisited
    assert "rebranded" in revisited


def test_places_reloaded_empty_notes_do_not_prefill_nan(pairs_path):
    import re

    key = DEFAULT_KEYS[0]
    app1 = create_app(str(pairs_path), annotation_redundancy=0, consensus_margin=1)
    client1 = app1.test_client()
    assert client1.post("/start-session", data={"username": "alice", "labelmode": "remaining", "dataset": "pairs"}).status_code == 200
    assert client1.post("/places/store-label", data={**key_form(key), "label": MATCH, "notes": ""}).status_code == 303

    # Reload from the persisted CSV where pandas parses an all-empty notes column as float NaN
    app2 = create_app(str(pairs_path), annotation_redundancy=0, consensus_margin=1)
    client2 = app2.test_client()
    assert client2.post("/start-session", data={"username": "alice", "labelmode": "remaining", "dataset": "pairs"}).status_code == 200

    revisited = client2.get(pair_url(app2, key)).get_data(as_text=True)
    match = re.search(r'<input[^>]*id="label-notes"[^>]*value="([^"]*)"', revisited)
    assert match is not None
    assert match.group(1) == ""
    assert 'value="nan"' not in revisited

    review = client2.get(pair_url(app2, key, "labeling.review_pair")).get_data(as_text=True)
    assert "sp-review-notes" not in review
    assert "alice: nan" not in review


def test_places_ui_missing_fields_omit_copy_and_have_no_default_lookups(write_pairs):
    from tests.conftest import pair, place

    rows = [
        pair(
            place("cand-1", "meta", 13.40, 52.52, "Named Place"),
            dict(id="base-1", dataset="osm", lon=13.4001, lat=52.5201, name=None, emails=None),
        ),
        pair(
            place("cand-2", "meta", 13.41, 52.53, "Named Place 2"),
            dict(id="base-2", dataset="osm", lon=13.4101, lat=52.5301, name=None, addresses=None, emails=None),
        ),
    ]
    path = write_pairs(rows=rows, name="missing.parquet")
    app = create_app(str(path), annotation_redundancy=0, consensus_margin=1)
    client = app.test_client()
    assert client.post("/start-session", data={"username": "alice", "labelmode": "remaining", "dataset": "missing"}).status_code == 200

    # Provider-neutral defaults: zero lookup links rendered out of the box; copy omitted on missing cells
    page = client.get(pair_url(app, ("cand-1", "meta", "base-1", "osm"))).get_data(as_text=True)
    assert 'class="sp-icon-link"' not in page
    assert 'aria-label="Copy Record A name"' not in page
    assert 'aria-label="Copy Record A email"' not in page
    assert 'aria-label="Copy Record B name"' in page
    assert 'aria-label="Copy Record B email"' in page

    page2 = client.get(pair_url(app, ("cand-2", "meta", "base-2", "osm"))).get_data(as_text=True)
    assert 'class="sp-icon-link"' not in page2
    assert 'aria-label="Copy Record A address"' not in page2
    assert 'aria-label="Copy Record B address"' in page2


def test_places_filtered_queue_progress_is_truthful(write_pairs):
    from tests.conftest import NO_MATCH, pair, place

    rows = [
        pair(place(f"c{i}", "meta", 13.40 + i * 0.01, 52.52, f"Place {i}"), dict(id=f"b{i}", dataset="osm", lon=13.4001 + i * 0.01, lat=52.5201, name=f"Base {i}"))
        for i in range(4)
    ]
    path = write_pairs(rows=rows, name="filtered.parquet")
    app = create_app(str(path), annotation_redundancy=1, consensus_margin=1)
    S = app.state_handler.get("filtered")
    k0 = ("c0", "meta", "b0", "osm")
    # 1 conflicting pair out of 4 total pairs
    S.add_result(k0, MATCH, "alice", "")
    S.add_result(k0, NO_MATCH, "bob", "")

    client = app.test_client()
    assert client.post("/start-session", data={"username": "carol", "labelmode": "resolve-inconsistencies", "dataset": "filtered"}).status_code == 200
    page = client.get("/places/label", follow_redirects=True).get_data(as_text=True)
    assert "1 left to resolve" in page
    assert "1/4 labeled" in page
    assert "3/4" not in page
    assert "sp-progress-bar" not in page

    # Cross-validate mode also uses truthful filtered queue copy
    assert client.post("/start-session", data={"username": "carol", "labelmode": "cross-validate", "dataset": "filtered"}).status_code == 200
    cv_page = client.get("/places/label", follow_redirects=True).get_data(as_text=True)
    assert "1 left to cross-validate" in cv_page
    assert "3/4" not in cv_page
    assert "sp-progress-bar" not in cv_page


def test_places_ui_state_url_params_preserved_across_redirects(app, client):
    import json
    from urllib.parse import parse_qs, urlencode

    actions_json = json.dumps([
        {"label": "OSM", "icon": "map", "place": "address", "url": "https://www.openstreetmap.org/?mlat={lat}&mlon={lon}"}
    ])
    styles_json = json.dumps([
        {"id": "custom-1", "name": "My Vector", "kind": "street", "url": "https://tiles.openfreemap.org/styles/bright"}
    ])
    shared_settings = {
        "style": "custom-1",
        "thematic": "custom-1",
        "satellite": "esri-satellite",
        "styles": styles_json,
        "hl": "0",
        "hl_color": "3B82F6",
        "pin": "1",
        "actions": actions_json,
    }

    # Docked state: keeps split, strips rect, omits default view=horizontal
    docked_qs = urlencode({"view": "vertical", "split": "62", "rect": "10,20,400,300", **shared_settings})
    resp = client.get(f"/places/label?{docked_qs}")
    assert resp.status_code == 302
    expected_docked = {
        "view": ["vertical"],
        "split": ["62"],
        "style": ["custom-1"],
        "thematic": ["custom-1"],
        "satellite": ["esri-satellite"],
        "styles": [styles_json],
        "hl": ["0"],
        "hl_color": ["3b82f6"],
        "pin": ["1"],
        "actions": [actions_json],
    }
    assert parse_qs(urlsplit(resp.headers["Location"]).query) == expected_docked

    # Default view=horizontal is omitted canonically
    horiz_resp = client.get("/places/label?view=horizontal&split=55")
    assert horiz_resp.status_code == 302
    assert parse_qs(urlsplit(horiz_resp.headers["Location"]).query) == {"split": ["55"]}

    # Floating state: keeps rect, strips split
    float_qs = urlencode({"view": "vertical", "float": "1", "split": "62", "rect": "120,80,520,410", **shared_settings})
    float_resp = client.get(f"/places/label?{float_qs}")
    assert float_resp.status_code == 302
    expected_float = {
        "view": ["vertical"],
        "float": ["1"],
        "rect": ["120,80,520,410"],
        "style": ["custom-1"],
        "thematic": ["custom-1"],
        "satellite": ["esri-satellite"],
        "styles": [styles_json],
        "hl": ["0"],
        "hl_color": ["3b82f6"],
        "pin": ["1"],
        "actions": [actions_json],
    }
    assert parse_qs(urlsplit(float_resp.headers["Location"]).query) == expected_float

    # Empty actions=[] persists across redirects
    empty_resp = client.get("/places/label?actions=[]")
    assert empty_resp.status_code == 302
    assert parse_qs(urlsplit(empty_resp.headers["Location"]).query) == {"actions": ["[]"]}

    # Legacy ?view=overlay shim was removed (invalid view is omitted)
    overlay_resp = client.get("/places/label?view=overlay&style=osm-vector")
    assert overlay_resp.status_code == 302
    assert parse_qs(urlsplit(overlay_resp.headers["Location"]).query) == {"style": ["osm-vector"]}

    # Fresh browser session (MissingDataset) forwards validated Places URL state into /places/
    fresh_client = app.test_client()
    missing_resp = fresh_client.get("/places/label?view=vertical&hl=0&actions=[]&style=javascript:alert(1)")
    assert missing_resp.status_code == 302
    missing_parsed = urlsplit(missing_resp.headers["Location"])
    assert missing_parsed.path == "/places/"
    assert parse_qs(missing_parsed.query) == {"view": ["vertical"], "hl": ["0"], "actions": ["[]"]}

    # Stale/unknown dataset cookie redirects to /places/?<config> instead of 500 KeyError
    stale_client = app.test_client()
    with stale_client.session_transaction() as sess:
        sess["dataset"] = "deleted_dataset"
        sess["username"] = "alice"
    stale_resp = stale_client.get("/places/label?view=vertical&float=1&pin=1")
    assert stale_resp.status_code == 302
    stale_parsed = urlsplit(stale_resp.headers["Location"])
    assert stale_parsed.path == "/places/"
    assert parse_qs(stale_parsed.query) == {"view": ["vertical"], "float": ["1"], "pin": ["1"]}

    # Reserved sentinel username="unknown" is rejected by /start-session
    assert fresh_client.post(
        "/start-session",
        data={"username": "unknown", "labelmode": "remaining", "dataset": "pairs"},
    ).status_code == 400

    # Places session with username="unknown" or blank asks who it is (redirects to /places/?<config>)
    for bad_user in ("unknown", ""):
        anon_client = app.test_client()
        with anon_client.session_transaction() as sess:
            sess["dataset"] = "pairs"
            sess["username"] = bad_user
        for path in ("/places/label?view=vertical&hl=0", "/places/review?view=vertical&hl=0"):
            anon_resp = anon_client.get(path)
            assert anon_resp.status_code == 302
            anon_parsed = urlsplit(anon_resp.headers["Location"])
            assert anon_parsed.path == "/places/"
            assert parse_qs(anon_parsed.query) == {"view": ["vertical"], "hl": ["0"]}
        anon_post = anon_client.post(
            "/places/store-label?view=vertical&hl=0",
            data={**key_form(DEFAULT_KEYS[0]), "label": MATCH},
        )
        assert anon_post.status_code == 302
        anon_post_parsed = urlsplit(anon_post.headers["Location"])
        assert anon_post_parsed.path == "/places/"
        assert parse_qs(anon_post_parsed.query) == {"view": ["vertical"], "hl": ["0"]}

    # Invalid params (including unsafe style URLs and non-ASCII digits in rect) are strictly rejected
    bad_qs = urlencode({
        "view": "bogus",
        "float": "2",
        "split": "99",
        "rect": "-10,20,300,200",
        "style": "javascript:alert(1)",
        "thematic": "bad/style!",
        "satellite": "BAD_UPPER",
        "hl": "1",
        "hl_color": "#3b82f6",
        "pin": "true",
        "actions": '{"not":"a-list"}',
        "styles": '{"not":"a-list"}',
    })
    bad_resp = client.get(f"/places/label?{bad_qs}")
    assert bad_resp.status_code == 302
    assert urlsplit(bad_resp.headers["Location"]).query == ""

    for bad_style in (
        "https://",
        "bad style",
        "data:text/html,hi",
        "http://[::1",
        "http://evil.example.com/style.json",
        "http://evil.com\\@localhost/style.json",
        "http://localhost:badport/style.json",
        "https://example.com:99999/style.json",
    ):
        r = client.get(f"/places/label?{urlencode({'style': bad_style})}")
        assert r.status_code == 302
        assert urlsplit(r.headers["Location"]).query == ""

    # Remote http:// in styles/actions is stripped, while local dev http:// hosts are permitted
    bad_http_actions = json.dumps([{"label": "Bad", "icon": "link", "url": "http://evil.example.com/?q={name}"}])
    bad_http_styles = json.dumps([{"id": "custom-1", "name": "Bad", "kind": "street", "url": "http://evil.example.com/style.json"}])
    r_bad = client.get(f"/places/label?{urlencode({'actions': bad_http_actions, 'styles': bad_http_styles})}")
    assert r_bad.status_code == 302 and urlsplit(r_bad.headers["Location"]).query == ""

    for local_url in ("http://localhost:8080/style.json", "http://127.0.0.1:8080/style.json", "http://[::1]:8080/style.json"):
        r_ok = client.get(f"/places/label?{urlencode({'style': local_url})}")
        assert r_ok.status_code == 302
        assert parse_qs(urlsplit(r_ok.headers["Location"]).query) == {"style": [local_url]}

    unicode_rect = client.get(f"/places/label?{urlencode({'float': '1', 'rect': '١٢,٣٤,٥٦,٧٨'})}")
    assert unicode_rect.status_code == 302
    assert parse_qs(urlsplit(unicode_rect.headers["Location"]).query) == {"float": ["1"]}

    # Oversized actions/styles (> 4096 chars) and invalid JSON are rejected
    too_long = "[" + ",".join('"x"' for _ in range(1200)) + "]"
    assert len(too_long) > 4096
    for param in ("actions", "styles"):
        long_resp = client.get(f"/places/label?{urlencode({param: too_long})}")
        assert long_resp.status_code == 302
        assert urlsplit(long_resp.headers["Location"]).query == ""

    key = DEFAULT_KEYS[0]
    post = client.post(
        f"/places/store-label?{float_qs}",
        data={**key_form(key), "label": MATCH},
    )
    assert post.status_code == 303
    assert parse_qs(urlsplit(post.headers["Location"]).query) == expected_float

    # Chooser and completion/status pages preserve URL state on Places links and do NOT load MapLibre
    index_html = fresh_client.get("/").get_data(as_text=True)
    assert 'href="/places/"' in index_html and "data-preserve-state" in index_html
    assert "maplibre-gl" not in index_html and "places_map.js" not in index_html
    error_html = client.get("/places/label/meta:missing/osm:missing").get_data(as_text=True)
    assert "data-preserve-state" in error_html and "maplibre-gl" not in error_html
    info_html = client.get("/places/batch").get_data(as_text=True)
    assert "data-preserve-state" in info_html and "maplibre-gl" not in info_html
    for k in DEFAULT_KEYS:
        client.post("/places/store-label", data={**key_form(k), "label": MATCH})
    success_html = client.get("/places/label").get_data(as_text=True)
    assert "All Places Labeled" in success_html and "data-preserve-state" in success_html and "maplibre-gl" not in success_html

    # /buildings/* 404 renders Buildings' common.css cleanly without Places or MapLibre assets
    b404 = fresh_client.get("/buildings/nonexistent")
    assert b404.status_code == 404
    b404_html = b404.get_data(as_text=True)
    assert "css/common.css" in b404_html
    assert "places.css" not in b404_html and "maplibre-gl" not in b404_html and "places_ui.js" not in b404_html


def test_places_ui_uses_zero_browser_storage(pairs_path, monkeypatch):
    from pathlib import Path

    root = Path(__file__).resolve().parents[1] / "sameplace"
    forbidden = ("localStorage", "sessionStorage", "document.cookie", "indexedDB")
    for path in list((root / "templates").glob("*.html")) + list((root / "static" / "js").glob("*.js")):
        text = path.read_text(encoding="utf-8")
        for token in forbidden:
            assert token not in text, f"{token} found in {path.relative_to(root)}"

    # Without SECRET_KEY env var, each app launch gets a fresh random secret (no shared "dev-mode")
    monkeypatch.delenv("SECRET_KEY", raising=False)
    app_a = create_app(str(pairs_path), annotation_redundancy=0, consensus_margin=1)
    app_b = create_app(str(pairs_path), annotation_redundancy=0, consensus_margin=1)
    assert app_a.secret_key != "dev-mode"
    assert app_a.secret_key != app_b.secret_key


def test_places_stats_button_shows_count_and_kappa_even_outside_top5(app, client):
    from tests.conftest import NO_MATCH

    S = app.state_handler.get("pairs")
    # 5 users fill the top-5 leaderboard with >= 2 labels each
    for user in ("u1", "u2", "u3", "u4", "u5"):
        S.add_result(DEFAULT_KEYS[0], MATCH, user, "")
        S.add_result(DEFAULT_KEYS[1], NO_MATCH, user, "")
        S.add_result(DEFAULT_KEYS[2], MATCH, user, "")

    # Active user 'frank' is outside top 5: 0 votes -> just username
    assert client.post("/start-session", data={"username": "frank", "labelmode": "all", "dataset": "pairs"}).status_code == 200
    page0 = client.get(pair_url(app, DEFAULT_KEYS[0])).get_data(as_text=True)
    assert "(frank)" in page0
    assert "·" not in page0

    # After 2 votes agreeing with consensus on both classes, count and kappa appear even outside top 5
    S.add_result(DEFAULT_KEYS[0], MATCH, "frank", "")
    S.add_result(DEFAULT_KEYS[1], NO_MATCH, "frank", "")
    page2 = client.get(pair_url(app, DEFAULT_KEYS[2])).get_data(as_text=True)
    assert "(frank: 2, &kappa;&nbsp;" in page2
    assert 'data-kappa="1.0"' in page2
    assert "·" not in page2 and "&middot;" not in page2


def test_places_review_and_tutorial_render_cleanly(app, client):
    import json
    import re
    from urllib.parse import parse_qs

    guide_url = "https://docs.overturemaps.org/guides/places/labeling-guide/"
    tutorial = client.get("/places/").get_data(as_text=True)
    assert "Common Tricky Cases" in tutorial
    assert f'href="{guide_url}"' in tutorial
    assert "places-guide-dialog" not in tutorial
    assert "placeholder for public labeling guide url" not in tutorial
    assert "tf-places-labels/pull/143" not in tutorial
    assert "/places/batch" not in tutorial

    key = DEFAULT_KEYS[0]
    key2 = DEFAULT_KEYS[1]
    unlabeled_key = DEFAULT_KEYS[2]
    client.post("/places/store-label", data={**key_form(key), "label": "moved", "notes": "confirmed relocation"})
    client.post("/places/store-label", data={**key_form(key2), "label": MATCH})
    review = client.get(
        f"{pair_url(app, key, 'labeling.review_pair')}?view=vertical&style=osm-vector&split=60"
    ).get_data(as_text=True)
    assert "Moved" in review
    assert "confirmed relocation" in review
    assert 'data-verdict="moved"' in review
    assert '<span class="sp-review-mode-tag">Review</span>' in review
    assert "sp-mode-switch" not in review
    assert 'id="places-settings-popover"' in review
    assert 'id="places-shortcuts-popover"' in review
    assert 'sp-shortcuts-trigger' in review
    assert 'Relabel pair' in review
    assert 'data-layout-mode="horizontal"' in review
    assert 'data-layout-mode="vertical"' in review
    assert "/places/review/-1" not in review
    match = re.search(r"function relabel\(\)\s*\{\s*window\.location\.href\s*=\s*withUiState\((\"[^\"]+\")\)", review)
    assert match is not None
    relabel_href = json.loads(match.group(1))
    parsed = urlsplit(relabel_href)
    assert parsed.path == pair_url(app, key)
    assert parse_qs(parsed.query) == {"view": ["vertical"], "style": ["osm-vector"], "split": ["60"]}

    # Direct review URL for 2nd labeled pair resolves real review index & Prev/Next flags
    review2 = client.get(pair_url(app, key2, "labeling.review_pair")).get_data(as_text=True)
    assert "2 / 2" in review2
    assert "const HAS_PREV = true;" in review2
    assert "const HAS_NEXT = false;" in review2
    assert "/places/review/-1" not in review2

    # Direct review URL for an unlabeled pair shows truthful status & disables Prev/Next
    review_unlabeled = client.get(pair_url(app, unlabeled_key, "labeling.review_pair")).get_data(as_text=True)
    assert "Not yet labeled" in review_unlabeled
    assert "const HAS_PREV = false;" in review_unlabeled
    assert "const HAS_NEXT = false;" in review_unlabeled
    assert "/places/review/-1" not in review_unlabeled


def test_places_server_rendered_html_state_and_match_ink(app, client):
    import re
    from sameplace.places_ui import DEFAULT_MATCH_COLOR, DEFAULT_MATCH_INK, compute_match_ink

    assert compute_match_ink(DEFAULT_MATCH_COLOR) == DEFAULT_MATCH_INK
    assert compute_match_ink("#16a34a\n") == DEFAULT_MATCH_INK
    assert compute_match_ink("not-a-hex") == DEFAULT_MATCH_INK

    # Verify WCAG AA >= 4.8:1 contrast across bright and dark colors (matching places_core.js)
    def rel_lum(hex_str: str) -> float:
        r, g, b = (int(hex_str[i : i + 2], 16) / 255.0 for i in (1, 3, 5))
        lin = lambda s: s / 12.92 if s <= 0.04045 else ((s + 0.055) / 1.055) ** 2.4
        return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)

    for color in ("#2563eb", "#ffff00", "#00ffff", "#ffffff", "#000000", "#ef4444", "#f59e0b"):
        ink = compute_match_ink(color)
        contrast = (0.9301 + 0.05) / (rel_lum(ink) + 0.05)
        assert contrast >= 4.8, f"contrast {contrast:.2f} < 4.8 for {color} -> {ink}"

    expected_blue_ink = compute_match_ink("#2563eb")
    url = pair_url(app, DEFAULT_KEYS[0])

    # Default URL omits extra <html> attributes and has no inline FOUC <script> inside <head>
    default_html = client.get(url).get_data(as_text=True)
    assert '<html lang="en">' in default_html
    assert "function matchInk" not in default_html
    head_match = re.search(r"<head>(.*?)</head>", default_html, re.S)
    assert head_match is not None
    assert "<script>" not in head_match.group(1)

    # Valid query params render explicit safe <html> attributes server-side
    styled_html = client.get(f"{url}?hl=0&hl_color=2563eb&pin=1").get_data(as_text=True)
    assert (
        f'<html lang="en" data-highlight-matches="off" data-pin-leaderboard="on" '
        f'style="--sp-same-color: #2563eb; --sp-same-ink: {expected_blue_ink};">'
    ) in styled_html

    # Invalid hl_color (including injection attempt) is ignored cleanly
    bad_html = client.get(f'{url}?hl_color=2563eb";onclick="alert(1)&hl=1&pin=true').get_data(as_text=True)
    assert '<html lang="en">' in bad_html
    assert "--sp-same-color" not in bad_html
    assert "alert(1)" not in bad_html

