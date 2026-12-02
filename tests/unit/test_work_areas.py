"""Functions (기능) read from data/rules/work_areas.yaml and matched as whole words."""

from pathlib import Path

import pytest

from autorfx.rules import RulesError, WorkAreaRules, load_ruleset
from autorfx.work_areas import canonical_area, matching_areas

RULES = load_ruleset(Path(__file__).resolve().parents[2] / "data" / "rules").work_areas


@pytest.mark.parametrize(
    ("text", "area"),
    [
        ("Die Unterlagen sind in Anlage 3 beigefügt.", "production"),  # Anlage N = attachment N
        ("In case of breach of these terms the buyer may terminate.", "compliance"),  # reach
        ("Die Steuerung des Aktuators erfolgt über CAN.", "payment"),  # steuer
        ("See the disclaimer on the cover page.", "claims"),  # claim
        ("Zueignung an den Auftraggeber.", "quality-system"),  # eignung
        ("Bezeichnung des Bauteils: Batteriehalter.", "engineering"),  # zeichnung
        ("Prices shall reflect the market as it reaches its peak.", "compliance"),  # reach as a verb
    ],
)
def test_a_keyword_inside_another_word_is_not_a_match(text: str, area: str) -> None:
    assert area not in matching_areas(RULES, text)


@pytest.mark.parametrize(
    ("text", "area"),
    [
        ("Warranty claims are settled within 30 days.", "claims"),
        ("Es gelten unsere Zahlungsbedingungen.", "payment"),
        ("Alle Preise verstehen sich zuzüglich Umsatzsteuer.", "payment"),
        ("Parts shall comply with REACH and RoHS.", "compliance"),
        ("Die Produkthaftung bleibt unberührt.", "contract"),
        ("Rechnungen sind an die Buchhaltung zu senden.", "payment"),
        ("결제는 월말 마감 후 60일입니다.", "payment"),
        ("The supplier keeps a safety stock of two weeks.", "packaging"),
    ],
)
def test_a_keyword_matches_as_a_word_with_its_endings_and_compounds(text: str, area: str) -> None:
    assert area in matching_areas(RULES, text)


def test_the_more_specific_area_comes_first() -> None:
    areas = matching_areas(RULES, "The tooling cost is listed below.")
    assert areas == ["investment", "production"]  # "tooling cost" is longer than "tooling"


@pytest.mark.parametrize(
    ("text", "area"),
    [
        ("Delivery is FCA supplier plant.", "delivery"),
        ("Die Erstmuster sind mit EMPB vorzulegen.", "production-approval"),
        ("The sheet thickness tolerance is given on the drawing.", "engineering"),
        ("Indemnification and hold harmless apply.", "contract"),
        ("Die Taktzeit beträgt 12 Sekunden.", "volume"),
        ("Der Unterlieferant liefert das Vormaterial.", "sourcing"),
    ],
)
def test_the_department_keywords_reach_their_functions(text: str, area: str) -> None:
    """The department keywords were moved into the functions, so departments keep seeing their clauses."""
    assert area in matching_areas(RULES, text)


@pytest.mark.parametrize(
    "text",
    [
        "The customer expects quality in the scope of this RFQ.",
        "Die Teile sind gemäß Anfrage und Angebot zu liefern, die Qualität ist zu sichern.",
        "Material as agreed.",
    ],
)
def test_words_found_in_almost_every_clause_name_no_function(text: str) -> None:
    """Broad words (quality, customer, scope, RFQ, material, Angebot) were left out on purpose: they would
    give a department nearly every clause. "die" is a German article and was left out too."""
    assert matching_areas(RULES, text) == []


def test_an_earlier_topic_id_maps_to_its_area() -> None:
    assert [canonical_area(RULES, a) for a in ("quote", "inventory", "pricing", "site", "other")] == [
        "pricing",
        "packaging",
        "pricing",
        "compliance",
        "other",
    ]


def test_a_bad_expression_names_the_area() -> None:
    with pytest.raises(ValueError, match="정규식 오류"):
        WorkAreaRules(areas=[{"id": "x", "label": "X", "topics": {"t": ["re:("]}}])


def test_the_rule_file_is_required(tmp_path: Path) -> None:
    rules = Path(__file__).resolve().parents[2] / "data" / "rules"
    for f in rules.glob("*.yaml"):
        if f.name != "work_areas.yaml":
            (tmp_path / f.name).write_text(f.read_text(encoding="utf-8"), encoding="utf-8")
    with pytest.raises(RulesError, match="work_areas"):
        load_ruleset(tmp_path)


def test_the_catalog_has_eighteen_functions_holding_the_thirty_four_topics() -> None:
    assert len({a.id for a in RULES.areas}) == len(RULES.areas) == 18
    assert len({t for a in RULES.areas for t in a.topics}) == 34


def test_every_rule_department_mainly_receives_a_function() -> None:
    """A company setting saved with rule department ids is read as their functions (org.upgrade_areas)."""
    ruleset = load_ruleset(Path(__file__).resolve().parents[2] / "data" / "rules")
    for department in ruleset.department_ids:
        assert RULES.of_department(department), department
    assert RULES.of_department("quality") == ("quality-system", "production-approval", "claims")


def test_a_function_naming_an_unknown_department_is_refused(tmp_path: Path) -> None:
    rules = Path(__file__).resolve().parents[2] / "data" / "rules"
    for f in rules.glob("*.yaml"):
        text = f.read_text(encoding="utf-8")
        if f.name == "work_areas.yaml":
            text = text.replace("departments: [logistics]", "departments: [no_such_team]", 1)
        (tmp_path / f.name).write_text(text, encoding="utf-8")
    with pytest.raises(RulesError, match="없는 부서"):
        load_ruleset(tmp_path)


def test_fine_grained_topics_of_one_area_map_to_that_area() -> None:
    assert canonical_area(RULES, "breakdown") == canonical_area(RULES, "quote") == "pricing"


def test_a_manufacturing_sentence_is_a_production_clause() -> None:
    """US10: "Anlage N" names an attachment (above), a real manufacturing sentence is production."""
    assert "production" in matching_areas(RULES, "Der Lieferant beschreibt den Fertigungsprozess.")
