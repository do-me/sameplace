"""Places labeling UI helpers: label display names, URL-state validation, attribute matching, and pair view context."""

import json
import re
from typing import Dict, List, Optional
from urllib.parse import urlsplit

import pandas as pd

from sameplace import spatial
from sameplace.place_pairs import MISSING
from sameplace.state import State

# Single source of truth for Places UI label display names
PLACES_LABEL_DISPLAY: Dict[str, str] = {
    "match": "Match",
    "no_match": "No match",
    "renamed_rebranded": "Renamed / Rebranded",
    "moved": "Moved",
    "unsure": "Unsure",
}

FILTERED_QUEUE_LABELS: Dict[str, str] = {
    "resolve-inconsistencies": "left to resolve",
    "cross-validate": "left to cross-validate",
}

_RECT_RE = re.compile(r"[0-9]{1,5},[0-9]{1,5},[0-9]{1,5},[0-9]{1,5}")
_BASEMAP_ID_RE = re.compile(r"[a-z0-9-]{1,64}")
_HEX_COLOR_RE = re.compile(r"[0-9a-fA-F]{6}")


def label_name(label: str, feature_type: Optional[str] = "places") -> str:
    if feature_type == "places" and label in PLACES_LABEL_DISPLAY:
        return PLACES_LABEL_DISPLAY[label]
    return label.replace("_", " ").capitalize()


def format_notes(notes: dict) -> str:
    """Format non-empty annotator notes as username: note lines."""
    return "\n".join(
        f"{u}: {n}"
        for u, n in notes.items()
        if not pd.isna(n) and str(n).strip()
    )


def _is_valid_style_param(style: str) -> bool:
    if not style or len(style) > 500:
        return False
    if _BASEMAP_ID_RE.fullmatch(style):
        return True
    if any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in style):
        return False
    try:
        parsed = urlsplit(style)
    except ValueError:
        return False
    return parsed.scheme.lower() in ("http", "https") and bool(parsed.netloc and parsed.hostname)


def ui_state_params(mapping) -> Dict[str, str]:
    """Extract validated UI query params for cross-navigation forwarding."""
    if not mapping:
        return {}
    out: Dict[str, str] = {}

    if (mapping.get("view") or "").strip() == "vertical":
        out["view"] = "vertical"

    if (mapping.get("float") or "").strip() == "1":
        out["float"] = "1"

    if out.get("float") == "1":
        rect = (mapping.get("rect") or "").strip()
        if rect and _RECT_RE.fullmatch(rect):
            out["rect"] = rect
    else:
        split = (mapping.get("split") or "").strip()
        if split:
            try:
                val = float(split)
                if 20 <= val <= 82:
                    out["split"] = f"{val:g}"
            except ValueError:
                pass

    style = (mapping.get("style") or "").strip()
    if _is_valid_style_param(style):
        out["style"] = style

    for key in ("thematic", "satellite"):
        val = (mapping.get(key) or "").strip()
        if val and _BASEMAP_ID_RE.fullmatch(val):
            out[key] = val

    if (mapping.get("hl") or "").strip() == "0":
        out["hl"] = "0"

    hl_color = (mapping.get("hl_color") or "").strip()
    if hl_color and _HEX_COLOR_RE.fullmatch(hl_color):
        out["hl_color"] = hl_color.lower()

    if (mapping.get("pin") or "").strip() == "1":
        out["pin"] = "1"

    for key in ("actions", "styles"):
        raw = (mapping.get(key) or "").strip()
        if raw and len(raw) <= 4096:
            try:
                if isinstance(json.loads(raw), list):
                    out[key] = raw
            except ValueError:
                pass

    return out


def tutorial_map_config() -> Dict:
    return {
        "a": {"lat": 18.44785, "lon": -66.07627, "name": "Cafe Del Sol", "taxonomy": "coffee_shop", "provider": "meta"},
        "b": {"lat": 18.44783, "lon": -66.07578, "name": "Café del Sol", "taxonomy": "cafe", "provider": "osm"},
        "distance_m": 52,
        "distance_label": "52 m",
        "interactive": False,
    }


def _clean_attr(value) -> str:
    return "" if value in (None, "", MISSING) else str(value).strip()


def build_pair_context(
    state: State,
    key: tuple,
    attr: List[Dict],
    username: Optional[str],
    mode: Optional[str],
    dataset: Optional[str],
    user_stats: Optional[List[Dict]] = None,
) -> Dict:
    """Build structured presentation metadata for the Places pair-comparison UI."""
    geom_a, geom_b = state.data.geometries(key)
    loc_a, loc_b = geom_a.centroid, geom_b.centroid
    distance_m = spatial.haversine_distance_m(loc_a, loc_b)

    attr_a, attr_b = attr[0], attr[1]
    id_b, provider_b, id_a, provider_a = key

    total_pairs = len(state.pairs)
    n_left = state.get_n_left(mode, username) if mode else 0
    labeled_pairs = state.get_labeled_pair_count()
    is_filtered_mode = mode in FILTERED_QUEUE_LABELS
    done_pairs = max(0, total_pairs - n_left) if mode != "review" else n_left
    progress_pct = round((done_pairs / total_pairs) * 100) if total_pairs else 0
    queue_label = f"{n_left} {FILTERED_QUEUE_LABELS[mode]}" if is_filtered_mode else ""

    vote = state.get_user_vote(key, username)
    user_vote = {"code": vote[0], "label": label_name(vote[0])} if vote else None
    user_note = vote[1] if vote else ""

    def _record_lookup(rec, loc):
        return {
            "name": _clean_attr(rec.get("name")),
            "address": _clean_attr(rec.get("address")),
            "taxonomy": _clean_attr(rec.get("taxonomy")).replace("_", " "),
            "phone": _clean_attr(rec.get("phone")),
            "website": _clean_attr(rec.get("website")),
            "socials": _clean_attr(rec.get("socials")),
            "email": _clean_attr(rec.get("email")),
            "brand": _clean_attr(rec.get("brand")),
            "lat": f"{loc.y:.6f}",
            "lon": f"{loc.x:.6f}",
        }

    def _map_record(rec, loc):
        return {
            "lat": round(loc.y, 6),
            "lon": round(loc.x, 6),
            "name": _clean_attr(rec.get("name")),
            "taxonomy": _clean_attr(rec.get("taxonomy")),
            "provider": _clean_attr(rec.get("provider")),
        }

    return {
        "distance_m": round(distance_m),
        "distance_label": spatial.format_distance(distance_m),
        "distance_far": distance_m >= 300,
        "map_config": {
            "a": _map_record(attr_a, loc_a),
            "b": _map_record(attr_b, loc_b),
            "distance_m": round(distance_m),
            "distance_label": spatial.format_distance(distance_m),
            "interactive": True,
        },
        "record_id_a": id_a,
        "record_id_b": id_b,
        "provider_a": provider_a,
        "provider_b": provider_b,
        "websites_a": parse_urls(attr_a.get("website")),
        "websites_b": parse_urls(attr_b.get("website")),
        "socials_a": parse_urls(attr_a.get("socials")),
        "socials_b": parse_urls(attr_b.get("socials")),
        "lookup_records": {
            "A": _record_lookup(attr_a, loc_a),
            "B": _record_lookup(attr_b, loc_b),
        },
        "field_status": compare_place_attrs(attr_a, attr_b),
        "total_pairs": total_pairs,
        "done_pairs": done_pairs,
        "labeled_pairs": labeled_pairs,
        "is_filtered_mode": is_filtered_mode,
        "queue_label": queue_label,
        "progress_pct": progress_pct,
        "current_user": username or "",
        "current_user_stats": state.get_user_stats(username, user_stats),
        "current_dataset": dataset or "",
        "current_mode": mode or "",
        "user_vote": user_vote,
        "user_note": user_note,
    }


def parse_urls(raw) -> List[Dict[str, str]]:
    if raw in (None, "", MISSING):
        return []
    items = []
    for part in str(raw).split(","):
        token = part.strip()
        if not token:
            continue
        if "://" in token:
            parsed = urlsplit(token)
            if parsed.scheme.lower() not in ("http", "https"):
                continue
            href = token
        else:
            if ":" in token.split("/", 1)[0]:
                continue
            href = f"https://{token}"
            parsed = urlsplit(href)
        host = parsed.netloc.removeprefix("www.")
        path = parsed.path.rstrip("/")
        label = f"{host}{path}" if host else token
        items.append({"href": href, "label": label, "raw": token})
    return items


def _norm_text(value) -> str:
    if value in (None, "", MISSING):
        return ""
    return re.sub(r"[\W_]+", " ", str(value).casefold()).strip()


def _phone_digits(raw) -> List[str]:
    if raw in (None, "", MISSING):
        return []
    return [digits for part in str(raw).split(",") if (digits := re.sub(r"\D+", "", part))]


def _phones_match(raw_a, raw_b) -> bool:
    nums_a, nums_b = _phone_digits(raw_a), _phone_digits(raw_b)
    if not nums_a or not nums_b:
        return False
    for a in nums_a:
        for b in nums_b:
            if a == b:
                return True
            short, long_ = (a, b) if len(a) <= len(b) else (b, a)
            trimmed = short.lstrip("0")
            if len(trimmed) >= 7 and long_.endswith(trimmed):
                return True
    return False


def _norm_url_set(raw) -> set:
    return {u["label"].casefold().rstrip("/") for u in parse_urls(raw)}


def _norm_email_set(raw) -> set:
    if raw in (None, "", MISSING):
        return set()
    return {part.strip().casefold() for part in str(raw).split(",") if part.strip()}


def compare_place_attrs(attr_a: Dict, attr_b: Dict) -> Dict[str, str]:
    """Classify each display attribute as 'same', 'diff', 'one_missing', or 'both_missing'."""
    status = {}
    for field in ("name", "address", "taxonomy", "phone", "website", "socials", "email", "brand", "operating_status", "provider"):
        va, vb = attr_a.get(field), attr_b.get(field)
        a_missing = va in (None, "", MISSING)
        b_missing = vb in (None, "", MISSING)
        if a_missing and b_missing:
            status[field] = "both_missing"
        elif a_missing or b_missing:
            status[field] = "one_missing"
        elif field == "phone":
            status[field] = "same" if _phones_match(va, vb) else "diff"
        elif field in ("website", "socials"):
            sa, sb = _norm_url_set(va), _norm_url_set(vb)
            status[field] = "same" if (sa and sb and bool(sa & sb)) else "diff"
        elif field == "email":
            sa, sb = _norm_email_set(va), _norm_email_set(vb)
            status[field] = "same" if (sa and sb and bool(sa & sb)) else "diff"
        else:
            status[field] = "same" if _norm_text(va) == _norm_text(vb) else "diff"
    return status
