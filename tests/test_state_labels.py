import pandas as pd
import pytest

from sameplace.place_pairs import PAIR_KEY
from sameplace.state import PLACES_LABELS, State
from tests.conftest import BUILDINGS_ZIP, DEFAULT_KEYS

K1, K2, K3, K4, K5 = DEFAULT_KEYS[:5]


def add_votes(state, votes):
    for key, label, user, *notes in votes:
        state.add_result(key, label, user, notes[0] if notes else None)
    return state


@pytest.mark.parametrize("label", PLACES_LABELS)
def test_places_add_result_accepts_new_labels(make_state, label):
    state = make_state()
    state.add_result(K1, label, "alice", None)

    assert state.results[-1]["label"] == label


def test_places_relabel_overrides_users_earlier_label(make_state):
    state = add_votes(make_state(annotation_redundancy=1), [
        (K1, "match", "alice"),
        (K1, "match", "bob"),
        (K1, "no_match", "alice", "second look"),
    ])

    label, counts, notes = state.get_labeling_details(K1)

    assert len(state.results) == 2
    assert counts == {"match": 1, "no_match": 1}
    assert label is None  # margin not met once alice's vote is replaced
    assert notes == {"alice": "second look"}


@pytest.mark.parametrize("label", ["yes", "no", "uncertain", "renamed", ""])
def test_places_add_result_rejects_other_labels(make_state, label):
    with pytest.raises(ValueError):
        make_state().add_result(K1, label, "alice", None)


@pytest.mark.parametrize("counts, expected", [
    ({"match": 2}, "match"),
    ({"no_match": 3, "match": 1}, "no_match"),
    ({"match": 1}, None),  # insufficient annotations
    ({"match": 1, "no_match": 1}, None),  # margin not met
    ({"match": 1, "unsure": 1}, None),  # margin not met across groups
    ({"moved": 2, "match": 1}, "moved"),
    ({"unsure": 1, "moved": 2}, "moved"),
    ({"moved": 1, "renamed_rebranded": 1}, "unsure"),  # tie within unsure group
    ({"moved": 1, "renamed_rebranded": 1, "match": 1}, "unsure"),
    ({"renamed_rebranded": 2}, "renamed_rebranded"),
    ({"unsure": 2}, "unsure"),
])
def test_places_majority_vote(make_state, counts, expected):
    state = make_state(annotation_redundancy=1)
    label_counts = pd.DataFrame([counts]).reindex(columns=PLACES_LABELS, fill_value=0)

    majority = state._majority_vote(label_counts)

    assert (majority.iloc[0] if not majority.empty else None) == expected


def test_places_aggregated_results(make_state, tmp_path):
    state = add_votes(make_state(annotation_redundancy=1), [
        (K1, "match", "alice", "same cafe"),
        (K1, "match", "bob"),
        (K2, "moved", "alice"),
        (K2, "renamed_rebranded", "bob"),
        (K3, "match", "alice"),
        (K3, "no_match", "bob"),
    ])
    path = tmp_path / "labeled-pairs.csv"

    state.store_aggregated_results(path)
    df = pd.read_csv(path, dtype={c: str for c in PAIR_KEY}, keep_default_na=False).set_index(list(PAIR_KEY))

    assert list(df.columns) == ["count_match", "count_no_match", "count_unsure", "count_moved", "count_renamed_rebranded", "label", "notes"]
    assert df.loc[K1, "label"] == "match"
    assert df.loc[K1, "notes"] == "{'alice': 'same cafe'}"
    assert df.loc[K2, ["count_moved", "count_renamed_rebranded", "label"]].tolist() == [1, 1, "unsure"]
    assert df.loc[K3, "label"] == ""


def test_places_unsure_votes_count_for_pair_selection(make_state):
    state = add_votes(make_state(annotation_redundancy=1), [
        (K1, "unsure", "alice"),
        (K1, "moved", "bob"),
        (K2, "match", "alice"),
        (K2, "unsure", "bob"),
        (K3, "unsure", "alice"),
    ])

    assert K1 not in state._unlabeled_pairs()
    assert K3 not in state._unlabeled_pairs()
    assert state.get_label(K3) == "unsure"
    assert list(state._ambiguously_labeled_pairs()) == [K2]
    assert set(state._next_pairs("remaining", user="carol")) == set(DEFAULT_KEYS) - {K1}


def test_places_kappa_compares_vote_groups(make_state):
    state = add_votes(make_state(), [
        (key, label, user)
        for user, unsure_label in [("alice", "moved"), ("bob", "renamed_rebranded"), ("carol", "unsure")]
        for key, label in [(K1, "match"), (K2, "no_match"), (K3, unsure_label)]
    ])

    assert state._inter_annotator_agreement({"alice", "bob"}) == {"alice": 1.0, "bob": 1.0}


def test_kappa_is_nan_without_consensus_of_others(make_state):
    state = add_votes(make_state(), [(K1, "match", "alice"), (K1, "match", "bob"), (K1, "unsure", "carol")])

    assert pd.isna(state._inter_annotator_agreement({"alice"})["alice"])


def test_buildings_labels_and_aggregation_unchanged(tmp_path):
    state = State(str(BUILDINGS_ZIP), str(tmp_path / "labels.csv"), 1, 1, logger=lambda _: None)
    b1, b2 = state._all_pairs()[:2]
    with pytest.raises(ValueError):
        state.add_result(b1, "match", "alice", None)
    add_votes(state, [
        (b1, "yes", "alice"),
        (b1, "yes", "bob"),
        (b1, "unsure", "carol"),
        (b2, "no", "alice"),
        (b2, "unsure", "bob"),
    ])
    path = tmp_path / "labeled-pairs.csv"

    state.store_aggregated_results(path)
    df = pd.read_csv(path).set_index(["id_existing", "id_new"])

    assert list(df.columns) == ["count_match", "count_no_match", "count_unsure", "match", "notes"]
    assert df.loc[b1, "match"] == "yes"
    assert pd.isna(df.loc[b2, "match"])  # unsure votes do not count towards consensus


def test_places_legacy_csv_labels_migrated_and_invalid_rejected(pairs_path, tmp_path):
    # Legacy PR #8 labels ('renamed', 'uncertain') migrate cleanly on load instead of silently dropping votes
    legacy_csv = tmp_path / "legacy-labels.csv"
    pd.DataFrame([
        {**dict(zip(PAIR_KEY, K1)), "label": "match", "notes": "", "username": "alice", "time": "2026-01-01T00:00:00"},
        {**dict(zip(PAIR_KEY, K1)), "label": "renamed", "notes": "new sign", "username": "bob", "time": "2026-01-01T00:01:00"},
        {**dict(zip(PAIR_KEY, K2)), "label": "uncertain", "notes": "", "username": "alice", "time": "2026-01-01T00:02:00"},
    ]).to_csv(legacy_csv, index=False)

    state = State(str(pairs_path), str(legacy_csv), annotation_redundancy=1, consensus_margin=1, logger=lambda _: None)

    # K1 has alice: match + bob: renamed_rebranded -> ambiguous, MUST NOT become consensus 'match'
    label_k1, counts_k1, _ = state.get_labeling_details(K1)
    assert label_k1 is None
    assert counts_k1 == {"match": 1, "renamed_rebranded": 1}
    assert K1 in list(state._ambiguously_labeled_pairs())

    # K2 legacy 'uncertain' exports as count_unsure = 1
    export_path = tmp_path / "exported.csv"
    state.store_aggregated_results(export_path)
    exported = pd.read_csv(export_path, dtype={c: str for c in PAIR_KEY}, keep_default_na=False).set_index(list(PAIR_KEY))
    assert int(exported.loc[K2, "count_unsure"]) == 1
    assert exported.loc[K1, "label"] == ""

    # Unrecognized or blank label values in CSV fail loudly
    for bad_label in ("yes", "bogus", ""):
        bad_csv = tmp_path / f"bad-{bad_label or 'blank'}.csv"
        pd.DataFrame([
            {**dict(zip(PAIR_KEY, K1)), "label": bad_label, "notes": "", "username": "alice", "time": "2026-01-01T00:00:00"},
        ]).to_csv(bad_csv, index=False)
        with pytest.raises(ValueError, match="unrecognized Places labels"):
            State(str(pairs_path), str(bad_csv), annotation_redundancy=0, consensus_margin=1, logger=lambda _: None)


def test_places_user_kappa_cache_invalidates_on_relabel(make_state, monkeypatch):
    state = make_state()
    for user in ("u1", "u2", "u3", "u4", "u5"):
        state.add_result(K1, "match", user, None)
        state.add_result(K2, "no_match", user, None)
        state.add_result(K3, "match", user, None)
    state.add_result(K1, "match", "frank", None)
    state.add_result(K2, "no_match", "frank", None)

    top = state.get_top_labelers()
    calls = 0
    orig = state._inter_annotator_agreement

    def counted(users):
        nonlocal calls
        calls += 1
        return orig(users)

    monkeypatch.setattr(state, "_inter_annotator_agreement", counted)
    first = state.get_user_stats("frank", top)
    second = state.get_user_stats("frank", top)
    assert first["kappa"] == 1.0 and second["kappa"] == 1.0
    assert calls == 1  # cached on second read

    # Relabeling keeps len(self.results) unchanged, yet still invalidates cached kappa
    state.add_result(K2, "match", "frank", None)
    after_relabel = state.get_user_stats("frank", top)
    assert calls == 2
    assert after_relabel["kappa"] < 1.0
