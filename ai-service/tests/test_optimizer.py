from itertools import pairwise

from app.optimizer import Constraints, Stop, best_order, fmt, hhmm, km, optimize

HARAJUKU = [("Meiji Jingu", 35.6764, 139.6993), ("Cat Street", 35.6668, 139.7053), ("Takeshita St", 35.6717, 139.7031),
            ("Omotesando Hills", 35.6673, 139.7090)]
ASAKUSA = [("Senso-ji", 35.7148, 139.7967), ("Kappabashi", 35.7134, 139.7883), ("Sumida Park", 35.7118, 139.8012),
           ("Ueno Park", 35.7156, 139.7745)]
SHINJUKU = [("Shinjuku Gyoen", 35.6852, 139.7101), ("Omoide Yokocho", 35.6931, 139.6995), ("Golden Gai", 35.6938, 139.7046),
            ("Metropolitan Bldg", 35.6896, 139.6917)]


def dest(name, lat, lng, **kw):
    return {"id": name, "name": name, "lat": lat, "lng": lng, "durationMin": 60, "dayIndex": None, "position": None,
            "startTime": None, "locked": False, "flexibility": "FLEXIBLE", **kw}


def job(dests, days=3, mode="BALANCED", cities=None, **kw):
    return {"trip": {"startDate": "2027-06-10", "dayCount": days,
                     "cities": cities or [{"name": "Tokyo", "lat": 35.68, "lng": 139.76, "startDate": None, "endDate": None}]},
            "destinations": dests, "mode": mode, "scope": "TRIP", **kw}


def by_id(result):
    return {i["id"]: i for i in result["items"]}


def test_groups_neighborhoods_onto_the_same_day():
    dests = [dest(*p) for p in HARAJUKU + ASAKUSA + SHINJUKU]
    r = by_id(optimize(job(dests)))
    for area in (HARAJUKU, ASAKUSA, SHINJUKU):
        assert len({r[p[0]]["dayIndex"] for p in area}) == 1, area
    assert len({r[a[0][0]]["dayIndex"] for a in (HARAJUKU, ASAKUSA, SHINJUKU)}) == 3
    day = sorted((i for i in r.values() if i["dayIndex"] == r["Senso-ji"]["dayIndex"]), key=lambda i: i["position"])
    assert [i["position"] for i in day] == [0, 1, 2, 3]
    assert day[0]["startTime"] == "09:00"
    assert all(a["startTime"] < b["startTime"] for a, b in pairwise(day))


def test_locked_plans_never_move_and_anchor_their_neighborhood():
    dinner = dest("Dinner", 35.6595, 139.7005, dayIndex=2, position=0, startTime="19:00", locked=True, durationMin=90)
    dests = [dinner] + [dest(*p) for p in HARAJUKU + ASAKUSA]
    out = optimize(job(dests))
    r = by_id(out)
    assert (r["Dinner"]["dayIndex"], r["Dinner"]["startTime"]) == (2, "19:00")
    assert r["Meiji Jingu"]["dayIndex"] == 2  # Harajuku is next to the Shibuya dinner
    assert out["keptLocked"] == ["Dinner"]
    day2 = sorted((i for i in r.values() if i["dayIndex"] == 2), key=lambda i: i["position"])
    assert day2[-1]["id"] == "Dinner"


def test_fixed_flexibility_counts_as_locked():
    museum = dest("Museum", 35.7156, 139.7745, dayIndex=0, position=0, startTime="10:00", flexibility="FIXED")
    r = by_id(optimize(job([museum] + [dest(*p) for p in SHINJUKU], days=2)))
    assert (r["Museum"]["dayIndex"], r["Museum"]["startTime"]) == (0, "10:00")


def test_pace_changes_how_much_fits_and_lists_the_rest():
    dests = [dest(*p) for p in HARAJUKU + ASAKUSA + SHINJUKU]
    relaxed = optimize(job(dests, days=2, mode="RELAXED"))
    packed = optimize(job(dests, days=2, mode="PACKED"))
    assert relaxed["scheduled"] < packed["scheduled"] <= 12
    assert relaxed["total"] == 12
    assert len(relaxed["unscheduled"]) == 12 - relaxed["scheduled"]
    assert all(by_id(relaxed)[u]["dayIndex"] is None for u in relaxed["unscheduled"])


def test_long_visits_overflow_the_day_window():
    dests = [dest(*p, durationMin=240) for p in HARAJUKU]
    out = optimize(job(dests, days=1))
    assert out["scheduled"] == 2 and len(out["unscheduled"]) == 2


def test_reports_moved_and_added():
    a = dest(*HARAJUKU[0], dayIndex=1, position=0)
    b = dest(*ASAKUSA[0])
    out = optimize(job([a, b] + [dest(*p) for p in HARAJUKU[1:]], days=2))
    assert "Senso-ji" in out["added"]
    assert set(out["moved"]) | set(out["added"]) | {i["id"] for i in out["items"] if i["dayIndex"] == 1} >= {"Meiji Jingu"}


def test_day_scope_only_reorders_that_day():
    far_order = [dest(*SHINJUKU[0], dayIndex=0, position=0), dest(*ASAKUSA[0], dayIndex=0, position=1),
                 dest(*SHINJUKU[1], dayIndex=0, position=2)]
    other = dest(*HARAJUKU[0], dayIndex=1, position=0, startTime="11:00")
    idea = dest(*HARAJUKU[1])
    r = by_id(optimize(job(far_order + [other, idea], days=2, scope="DAY", dayIndex=0)))
    assert r["Meiji Jingu"] == {"id": "Meiji Jingu", "dayIndex": 1, "position": 0, "startTime": "11:00"}
    assert r["Cat Street"]["dayIndex"] is None
    assert abs(r["Shinjuku Gyoen"]["position"] - r["Omoide Yokocho"]["position"]) == 1  # Shinjuku stops end up adjacent


def test_day_scope_flags_overrun_instead_of_dropping():
    stops = [dest(n, la, lo, dayIndex=0, position=i, durationMin=200) for i, (n, la, lo) in enumerate(HARAJUKU)]
    out = optimize(job(stops, days=1, scope="DAY", dayIndex=0))
    assert out["scheduled"] == 4
    assert any("Runs past 19:00" in n["reason"] for n in out["needsReview"])


def test_selection_scope_moves_only_selected():
    seated = [dest(n, la, lo, dayIndex=0, position=i) for i, (n, la, lo) in enumerate(ASAKUSA)]
    picked = dest("Asakusa cafe", 35.7120, 139.7950)
    untouched = dest(*SHINJUKU[0])
    r = by_id(optimize(job(seated + [picked, untouched], days=2, scope="SELECTION", destinationIds=["Asakusa cafe"])))
    assert r["Asakusa cafe"]["dayIndex"] == 0
    assert r["Shinjuku Gyoen"]["dayIndex"] is None


def test_multi_city_respects_city_dates():
    cities = [{"name": "Tokyo", "lat": 35.68, "lng": 139.76, "startDate": "2027-06-10", "endDate": "2027-06-11"},
              {"name": "Kyoto", "lat": 35.01, "lng": 135.77, "startDate": "2027-06-12", "endDate": "2027-06-12"}]
    kyoto = [dest("Fushimi Inari", 34.9671, 135.7727), dest("Kiyomizu", 34.9949, 135.7850)]
    r = by_id(optimize(job(kyoto + [dest(*p) for p in HARAJUKU], days=3, cities=cities)))
    assert r["Fushimi Inari"]["dayIndex"] == r["Kiyomizu"]["dayIndex"] == 2
    assert all(r[p[0]]["dayIndex"] in (0, 1) for p in HARAJUKU)


def test_places_without_location_need_review_and_stay_put():
    out = optimize(job([dest("Mystery bar", None, None, dayIndex=1, position=0), dest(*HARAJUKU[0])], days=2))
    assert by_id(out)["Mystery bar"]["dayIndex"] == 1
    assert out["needsReview"][0]["id"] == "Mystery bar"


def test_constraints_shift_the_day_and_lengthen_visits():
    dests = [dest(*p) for p in HARAJUKU]
    c = Constraints(start_time=hhmm("10:30"), slower_days=[0], extra_minutes={"meiji": 60})
    r = by_id(optimize(job(dests, days=1), c))
    first = min((i for i in r.values() if i["dayIndex"] == 0), key=lambda i: i["position"])
    assert first["startTime"] == "11:30"  # 10:30 start + slower-day hour
    assert sum(1 for i in r.values() if i["dayIndex"] == 0) == 4  # slower day: Balanced 6 -> 5, still fits 4


def test_more_clusters_than_days_and_empty_trips():
    spread = [dest(*p) for p in HARAJUKU[:1] + ASAKUSA[:1] + SHINJUKU[:1]]
    assert optimize(job(spread, days=1))["scheduled"] >= 1
    assert optimize(job([], days=2))["total"] == 0


def test_helpers():
    assert fmt(hhmm("08:05")) == "08:05" and hhmm(None) is None
    a = Stop("a", "a", None, None, 60, None, None, None, False)
    assert km(a, a) == 2.0
    pts = [Stop(str(i), str(i), 35.0, 139.0 + x, 60, None, None, None, False) for i, x in enumerate([0, 0.3, 0.1, 0.2])]
    assert [s.id for s in best_order(pts)] in (["0", "2", "3", "1"], ["1", "3", "2", "0"])


def test_bar_district_goes_to_the_evening_even_past_day_end():
    gai = dest("Golden Gai", 35.6938, 139.7046, visitAfter="20:00", durationMin=120)
    day = [dest(*p) for p in SHINJUKU if p[0] != "Golden Gai"]
    r = by_id(optimize(job([gai] + day, days=1)))
    assert r["Golden Gai"]["startTime"] >= "20:00"
    assert r["Golden Gai"]["position"] == 3  # last stop of the day
    assert r["Shinjuku Gyoen"]["startTime"] < "12:00"


def test_evening_place_waits_for_dinner_and_morning_market_goes_first():
    dinner = dest("Dinner", 35.6595, 139.7005, dayIndex=0, position=0, startTime="19:00", locked=True, durationMin=90)
    bar = dest("Bar", 35.6600, 139.7010, visitAfter="20:00")
    market = dest("Tsukiji", 35.6655, 139.7707, visitBefore="11:00")
    out = optimize(job([dinner, bar, market, dest(*HARAJUKU[0])], days=1))
    r = by_id(out)
    assert r["Tsukiji"]["position"] == 0 and r["Tsukiji"]["startTime"] == "09:00"
    assert r["Bar"]["startTime"] >= "20:30" and r["Bar"]["position"] > r["Dinner"]["position"]
    assert {t["id"] for t in out["timed"]} == {"Bar", "Tsukiji"}


def test_place_that_cannot_meet_its_window_does_not_fit():
    late_market = dest("Market", 35.6655, 139.7707, visitBefore="09:30", durationMin=60)
    out = optimize(job([late_market], days=1))  # Balanced day starts 09:00, so it would end 10:00
    assert out["unscheduled"] == ["Market"]


def test_far_places_become_day_trips_with_their_own_day():
    nikko = [dest("Toshogu", 36.7581, 139.5988), dest("Kegon Falls", 36.7380, 139.5017)]
    out = optimize(job(nikko + [dest(*p) for p in HARAJUKU + ASAKUSA], days=3))
    r = by_id(out)
    trip_day = r["Toshogu"]["dayIndex"]
    assert r["Kegon Falls"]["dayIndex"] == trip_day
    assert all(r[p[0]]["dayIndex"] != trip_day for p in HARAJUKU + ASAKUSA)
    assert set(out["dayTrips"]) == {"Toshogu", "Kegon Falls"}
    assert r["Toshogu"]["startTime"] == "09:00"


def test_tagged_day_trip_without_free_day_needs_review():
    kamakura = dest("Kamakura", 35.3192, 139.5467, dayTrip=True)
    dinner = dest("Dinner", 35.6595, 139.7005, dayIndex=0, position=0, startTime="19:00", locked=True)
    out = optimize(job([kamakura, dinner], days=1))
    assert by_id(out)["Kamakura"]["dayIndex"] is None
    assert out["needsReview"] == [{"id": "Kamakura", "reason": "Day trip needs a free day of its own"}]
    assert out["unscheduled"] == []


def test_same_day_stops_keep_their_day_in_a_trip_run_but_are_reordered():
    # Asakusa stops planned on two different days, in a deliberately bad order: a free optimizer would group them.
    pinned_days = [dest(n, la, lo, dayIndex=i % 2, position=i // 2, flexibility="SAME_DAY") for i, (n, la, lo) in enumerate(ASAKUSA)]
    far_first = [dest(*SHINJUKU[0], dayIndex=0, position=5, flexibility="SAME_DAY"),
                 dest(*SHINJUKU[1], dayIndex=0, position=0, flexibility="SAME_DAY")]
    out = optimize(job(pinned_days + far_first + [dest(*p) for p in HARAJUKU], days=3, mode="RELAXED"))
    r = by_id(out)
    for d in pinned_days + far_first:
        assert r[d["id"]]["dayIndex"] == d["dayIndex"], d["id"]  # never another day, never unscheduled
    day0 = sorted((i for i in r.values() if i["dayIndex"] == 0), key=lambda i: i["position"])
    assert abs(r["Shinjuku Gyoen"]["position"] - r["Omoide Yokocho"]["position"]) == 1  # reordered within the day
    assert all(i["startTime"] for i in day0)
    assert not set(out["unscheduled"]) & {d["id"] for d in pinned_days + far_first}


def test_a_full_same_day_never_gets_times_past_midnight():
    dinner = dest("Omakase", 35.65, 139.70, dayIndex=0, position=0, startTime="20:30", locked=True, durationMin=120)
    stops = [dest(f"Stop {i}", 35.66 + i / 1000, 139.70, dayIndex=0, position=i + 1, flexibility="SAME_DAY", durationMin=120) for i in range(8)]
    out = optimize(job([dinner] + stops, days=1))
    r = by_id(out)
    assert all(r[s["id"]]["dayIndex"] == 0 for s in stops)
    assert all(i["startTime"] is None or i["startTime"] < "24:00" for i in out["items"])
    assert any(r[s["id"]]["startTime"] is None for s in stops)
    assert any("Runs past" in n["reason"] for n in out["needsReview"])


def test_same_day_stops_move_freely_in_a_day_run_and_ideas_are_ordinary():
    stops = [dest(n, la, lo, dayIndex=0, position=i, flexibility="SAME_DAY") for i, (n, la, lo) in enumerate(SHINJUKU[:2] + ASAKUSA[:1])]
    r = by_id(optimize(job(stops, days=1, scope="DAY", dayIndex=0)))
    assert {i["dayIndex"] for i in r.values()} == {0}
    idea = dest(*HARAJUKU[0], flexibility="SAME_DAY")
    assert by_id(optimize(job([idea], days=1)))["Meiji Jingu"]["dayIndex"] == 0


def test_unlocated_places_stay_exactly_where_they_are_and_counts_agree():
    out = optimize(job([dest("Mystery bar", None, None, dayIndex=1, position=0), dest("Idea", None, None),
                        dest(*HARAJUKU[0]), dest(*HARAJUKU[1])], days=2))
    r = by_id(out)
    assert (r["Mystery bar"]["dayIndex"], r["Mystery bar"]["position"]) == (1, 0)
    assert r["Idea"]["dayIndex"] is None  # not placed by distance, not scheduled
    assert {n["id"] for n in out["needsReview"]} == {"Mystery bar", "Idea"}
    assert not {"Mystery bar", "Idea"} & (set(out["moved"]) | set(out["added"]) | set(out["unscheduled"]))
    assert out["scheduled"] == sum(1 for i in out["items"] if i["dayIndex"] is not None) == 3


def sel(dests, ids, days=1):
    return optimize(job(dests, days=days, scope="SELECTION", destinationIds=ids))


def test_selection_keeps_timed_existing_stops_exactly():
    # Deliberately bad route order: a free re-sequence would regroup these.
    existing = [dest(*SHINJUKU[0], dayIndex=0, position=0, startTime="09:30"), dest(*ASAKUSA[0], dayIndex=0, position=1, startTime="12:00"),
                dest(*SHINJUKU[1], dayIndex=0, position=2, startTime="15:00")]
    r = by_id(sel(existing + [dest(*HARAJUKU[0])], ["Meiji Jingu"]))
    for e in existing:
        assert r[e["id"]]["dayIndex"] == 0 and r[e["id"]]["startTime"] == e["startTime"], e["id"]
    order = [i["id"] for i in sorted((i for i in r.values() if i["dayIndex"] == 0), key=lambda i: i["position"])]
    assert [x for x in order if x != "Meiji Jingu"] == [e["id"] for e in existing]
    assert "Meiji Jingu" in order


def test_selection_untimed_existing_stops_keep_order_and_have_no_time():
    existing = [dest(*SHINJUKU[0], dayIndex=0, position=0), dest(*ASAKUSA[0], dayIndex=0, position=1), dest(*SHINJUKU[1], dayIndex=0, position=2)]
    r = by_id(sel(existing + [dest(*HARAJUKU[0])], ["Meiji Jingu"]))
    order = [i["id"] for i in sorted((i for i in r.values() if i["dayIndex"] == 0), key=lambda i: i["position"])]
    assert [x for x in order if x != "Meiji Jingu"] == [e["id"] for e in existing]
    assert all(r[e["id"]]["startTime"] is None for e in existing)


def test_selection_idea_that_cannot_fit_overflows():
    dinner = dest("Dinner", 35.6595, 139.7005, dayIndex=0, position=0, startTime="09:00", locked=True, durationMin=600)
    out = sel([dinner, dest(*HARAJUKU[0])], ["Meiji Jingu"])
    assert out["unscheduled"] == ["Meiji Jingu"] and by_id(out)["Dinner"]["startTime"] == "09:00"


def test_overlapping_locked_dinners_need_review():
    a = dest("Dinner A", 35.6595, 139.7005, dayIndex=0, position=0, startTime="19:00", locked=True, durationMin=120)
    b = dest("Dinner B", 35.6600, 139.7010, dayIndex=0, position=1, startTime="20:00", locked=True, durationMin=90)
    for out in (optimize(job([a, b], days=1)), sel([a, b, dest(*HARAJUKU[0])], ["Meiji Jingu"])):
        assert [n["id"] for n in out["needsReview"] if "Overlaps" in n["reason"]] == ["Dinner B"]
        assert by_id(out)["Dinner B"]["startTime"] == "20:00"


def test_trip_scope_still_resequences_flexible_stops():
    existing = [dest(*SHINJUKU[0], dayIndex=0, position=0), dest(*ASAKUSA[0], dayIndex=0, position=1), dest(*SHINJUKU[1], dayIndex=0, position=2)]
    r = by_id(optimize(job(existing, days=1)))
    assert abs(r["Shinjuku Gyoen"]["position"] - r["Omoide Yokocho"]["position"]) == 1


def test_scheduled_unlocated_stop_is_held_and_flagged_in_day_and_same_day_runs():
    reason = "No map location yet, so it can't be placed by distance"
    for kw, flex in (({"scope": "DAY", "dayIndex": 0}, "FLEXIBLE"), ({}, "SAME_DAY")):
        mystery = dest("Mystery bar", None, None, dayIndex=0, position=1, startTime="14:00", flexibility=flex)
        existing = [dest(*SHINJUKU[0], dayIndex=0, position=0), mystery, dest(*SHINJUKU[1], dayIndex=0, position=2)]
        out = optimize(job(existing, days=1, **kw))
        r = by_id(out)
        assert (r["Mystery bar"]["dayIndex"], r["Mystery bar"]["startTime"]) == (0, "14:00"), kw
        assert {"id": "Mystery bar", "reason": reason} in out["needsReview"], kw
