package com.travelpal.destination;

import com.travelpal.entry.EntryService;
import com.travelpal.entry.ItineraryEntry;
import com.travelpal.history.History;
import com.travelpal.history.TripEvent;
import com.travelpal.trip.TripAccess;
import com.travelpal.trip.TripRole;
import com.travelpal.trip.TripService;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.data.domain.Limit;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

@Service
public class DestinationService {
    public record Input(String name, String address, Double lat, Double lng, String providerId, String notes,
                        Integer durationMin, Integer dayIndex, LocalTime startTime, boolean locked, Flexibility flexibility,
                        LocalTime visitAfter, LocalTime visitBefore, boolean dayTrip) {
        /** The same place on another day (null = unscheduled) and time. */
        Input at(Integer day, LocalTime time) {
            return new Input(name, address, lat, lng, providerId, notes, durationMin, day, time, locked, flexibility,
                visitAfter, visitBefore, dayTrip);
        }
    }

    public record Hint(UUID id, LocalTime visitAfter, LocalTime visitBefore, boolean dayTrip) {}

    /** Full state of a destination at one moment; stored in the activity log for undo. */
    public record Snapshot(UUID id, String name, String address, Double lat, Double lng, String providerId, String notes,
                           Integer durationMin, Integer dayIndex, LocalTime startTime, boolean locked, Flexibility flexibility,
                           long version, LocalTime visitAfter, LocalTime visitBefore, boolean dayTrip) {
        static Snapshot of(Destination d) {
            return new Snapshot(d.getId(), d.getName(), d.getAddress(), d.getLat(), d.getLng(), d.getProviderId(), d.getNotes(),
                d.getDurationMin(), d.getDayIndex(), d.getStartTime(), d.isLocked(), d.getFlexibility(), d.getVersion(),
                d.getVisitAfter(), d.getVisitBefore(), d.isDayTrip());
        }

        Input input() {
            return new Input(name, address, lat, lng, providerId, notes, durationMin, dayIndex, startTime, locked, flexibility,
                visitAfter, visitBefore, dayTrip);
        }
    }

    private static final String STALE = "Someone else changed this since you loaded it. Refresh and try again.";

    private final DestinationRepository repo;
    private final TripAccess access;
    private final TripService trips;
    private final History history;
    private final EntryService entries;

    DestinationService(DestinationRepository repo, TripAccess access, TripService trips, History history, EntryService entries) {
        this.repo = repo;
        this.access = access;
        this.trips = trips;
        this.history = history;
        this.entries = entries;
    }

    @Transactional(readOnly = true)
    public List<Destination> ownPicks(UUID userId, int limit) {
        return repo.ownPicks(userId, Limit.of(limit));
    }

    @Transactional(readOnly = true)
    public List<Destination> list(UUID userId, UUID tripId) {
        access.require(tripId, userId, TripRole.VIEWER);
        return repo.findByTrip(tripId);
    }

    /** Adding to a day appends it; nothing else in the trip moves (optimization only runs on request). */
    @Transactional
    public Destination add(UUID userId, UUID tripId, Input in) {
        access.require(tripId, userId, TripRole.EDITOR);
        Destination d = new Destination(tripId, userId, in.providerId());
        apply(d, in);
        repo.saveAndFlush(d);
        history.record(tripId, userId, "DESTINATION_ADDED",
            d.getDayIndex() == null ? "saved " + d.getName() + " as an idea" : "added " + d.getName() + " to Day " + (d.getDayIndex() + 1),
            null, Snapshot.of(d));
        return d;
    }

    /**
     * Adds a place without its own history event, through the same validation as {@link #add}: the caller holds the
     * trip lock, has checked the caller is an editor, and records one event for the whole change (an import).
     */
    public Destination insert(UUID userId, UUID tripId, Input in) {
        Destination d = new Destination(tripId, userId, in.providerId());
        apply(d, in);
        return repo.saveAndFlush(d);
    }

    /** Provider ids already in the trip (each place can be in a trip once). */
    public Set<String> providerIds(UUID tripId) {
        return repo.findByTrip(tripId).stream().map(Destination::getProviderId).filter(Objects::nonNull).collect(Collectors.toSet());
    }

    /**
     * Resolves a CHOICE entry: the picked option becomes a place on the choice's day (same day, its map location if it
     * has one) and the choice is removed, in one history event.
     */
    @Transactional
    public Destination choose(UUID userId, UUID tripId, UUID entryId, int option) {
        access.require(tripId, userId, TripRole.EDITOR);
        ItineraryEntry choice = entries.choice(tripId, entryId);
        JsonNode options = entries.detailsOf(choice).path("options");
        if (option >= options.size()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "No such option");
        }
        JsonNode o = options.get(option);
        JsonNode p = o.path("place");
        String providerId = p.path("providerId").stringValue(null);
        if (providerId != null && providerIds(tripId).contains(providerId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, o.path("label").stringValue("That place") + " is already in this trip");
        }
        Integer day = choice.getDayIndex();
        String name = p.path("name").stringValue(o.path("label").stringValue(""));
        Destination d = insert(userId, tripId, new Input(name.isBlank() ? choice.getTitle() : name, p.path("address").stringValue(null),
            number(p.path("lat")), number(p.path("lng")), providerId, null, null, day, null, false,
            day == null ? Flexibility.FLEXIBLE : Flexibility.SAME_DAY, null, null, false));
        entries.resolved(choice);
        history.record(tripId, userId, "CHOICE_RESOLVED", "chose " + d.getName() + " for " + choice.getTitle(),
            EntryService.Snapshot.of(choice), Snapshot.of(d));
        return d;
    }

    private static Double number(JsonNode n) {
        return n.isNumber() ? n.doubleValue() : null;
    }

    /** {@code version} must match what the editor saw, so a concurrent edit is never silently overwritten. */
    @Transactional
    public Destination update(UUID userId, UUID tripId, UUID id, Long version, Input in) {
        access.require(tripId, userId, TripRole.EDITOR);
        Destination d = find(tripId, id);
        if (version == null || version != d.getVersion()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, STALE);
        }
        Snapshot before = Snapshot.of(d);
        apply(d, in);
        repo.flush();
        history.record(tripId, userId, "DESTINATION_UPDATED", describeUpdate(before, d), before, Snapshot.of(d));
        return d;
    }

    /** Moves a place to another day (null = unscheduled), keeping everything else about it. */
    @Transactional
    public Destination move(UUID userId, UUID tripId, UUID id, long version, Integer dayIndex, LocalTime startTime) {
        access.require(tripId, userId, TripRole.EDITOR);
        return update(userId, tripId, id, version, Snapshot.of(find(tripId, id)).input().at(dayIndex, startTime));
    }

    @Transactional
    /** With a {@code version}, deletes only if nobody changed the place since (the assistant's Undo relies on this). */
    public void delete(UUID userId, UUID tripId, UUID id, Long version) {
        access.require(tripId, userId, TripRole.EDITOR);
        Destination d = find(tripId, id);
        if (version != null && version != d.getVersion()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "It changed since; undo would discard newer edits");
        }
        repo.delete(d);
        history.record(tripId, userId, "DESTINATION_REMOVED", "removed " + d.getName(), Snapshot.of(d), null);
    }

    /** Sets the visit order of one day; ids must be exactly the stops on that day, and expected the order the caller saw. */
    @Transactional
    public List<Destination> reorder(UUID userId, UUID tripId, int dayIndex, List<UUID> ids, List<UUID> expected) {
        access.require(tripId, userId, TripRole.EDITOR); // locks the trip row, so the compare below is atomic
        List<UUID> before = order(tripId, dayIndex);
        if (!before.equals(expected)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Someone else reordered this day");
        }
        List<Destination> result = setOrder(tripId, dayIndex, ids);
        history.record(tripId, userId, "DAY_REORDERED", "reordered Day " + (dayIndex + 1), new DayOrder(dayIndex, before), new DayOrder(dayIndex, ids));
        return result;
    }

    record DayOrder(int dayIndex, List<UUID> ids) {}

    /** The part of an IMPORT_APPLIED event's "after" that undo needs. */
    @com.fasterxml.jackson.annotation.JsonIgnoreProperties(ignoreUnknown = true)
    record ImportRefs(List<History.Ref> destinations, List<History.Ref> entries) {}

    public record PlanItem(UUID id, Integer dayIndex, Integer position, LocalTime startTime) {}

    /** Hints are null in events recorded before plans carried them; undo then leaves hints alone. */
    record HintState(LocalTime visitAfter, LocalTime visitBefore, boolean dayTrip, String source) {}

    record Placement(UUID id, Integer dayIndex, Integer position, LocalTime startTime, long version, HintState hints) {
        static Placement of(Destination d) {
            return new Placement(d.getId(), d.getDayIndex(), d.getPosition(), d.getStartTime(), d.getVersion(),
                new HintState(d.getVisitAfter(), d.getVisitBefore(), d.isDayTrip(), d.getHintsSource()));
        }
    }

    record PlanState(List<Placement> placements) {}

    /** Applies a reviewed optimizer plan. Locked and fixed plans are never touched, whatever the plan says. */
    @Transactional
    public void applyPlan(UUID userId, UUID tripId, List<PlanItem> items, List<Hint> hints, String summary) {
        access.require(tripId, userId, TripRole.EDITOR);
        Map<UUID, Destination> all = repo.findByTrip(tripId).stream().collect(Collectors.toMap(Destination::getId, Function.identity()));
        int days = trips.dayCount(tripId);
        Map<UUID, Placement> before = new LinkedHashMap<>();
        Map<UUID, Destination> changed = new LinkedHashMap<>();
        for (PlanItem i : items) {
            Destination d = all.get(i.id());
            if (d == null || (i.dayIndex() != null && (i.dayIndex() < 0 || i.dayIndex() >= days))) {
                continue;
            }
            boolean pinned = d.isLocked() || d.getFlexibility() == Flexibility.FIXED;
            // A pinned plan keeps its day and time; it may only shift position as stops are ordered around it.
            if (pinned && (i.dayIndex() == null || !i.dayIndex().equals(d.getDayIndex()) || !Objects.equals(i.startTime(), d.getStartTime()))) {
                continue;
            }
            // A same-day plan keeps its day; its order and time may change.
            if (d.getFlexibility() == Flexibility.SAME_DAY && d.getDayIndex() != null && !d.getDayIndex().equals(i.dayIndex())) {
                continue;
            }
            if (Objects.equals(d.getDayIndex(), i.dayIndex()) && Objects.equals(d.getPosition(), i.position())
                && Objects.equals(d.getStartTime(), i.startTime())) {
                continue;
            }
            before.putIfAbsent(d.getId(), Placement.of(d));
            d.scheduleAt(i.dayIndex(), i.dayIndex() == null ? null : i.position(), i.startTime());
            changed.put(d.getId(), d);
        }
        // AI hints land only now, only on places nobody has tagged, so Discard and stale previews never touch them.
        for (Hint h : hints) {
            Destination d = all.get(h.id());
            if (d != null && d.getHintsSource() == null) {
                before.putIfAbsent(d.getId(), Placement.of(d));
                d.suggestHints(h.visitAfter(), h.visitBefore(), h.dayTrip());
                changed.put(d.getId(), d);
            }
        }
        repo.flush();
        history.record(tripId, userId, "PLAN_APPLIED", summary, new PlanState(new ArrayList<>(before.values())),
            new PlanState(changed.values().stream().map(Placement::of).toList()));
    }

    /** Reverses one logged change, refusing if the item changed again since (so nobody's later edit is lost). */
    @Transactional
    public void undo(UUID userId, UUID tripId, long eventId) {
        access.require(tripId, userId, TripRole.EDITOR);
        TripEvent e = history.claimUndo(tripId, eventId);
        String kept = "";
        switch (e.getType()) {
            case "DESTINATION_ADDED" -> {
                Snapshot after = history.read(e.getAfter(), Snapshot.class);
                repo.delete(current(tripId, after));
            }
            case "DESTINATION_UPDATED" -> {
                Snapshot after = history.read(e.getAfter(), Snapshot.class);
                apply(current(tripId, after), history.read(e.getBefore(), Snapshot.class).input());
            }
            case "DESTINATION_REMOVED" -> {
                Snapshot before = history.read(e.getBefore(), Snapshot.class);
                if (repo.existsById(before.id())) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "It has already been restored");
                }
                Destination d = new Destination(before.id(), tripId, userId, before.providerId());
                apply(d, before.input());
                repo.save(d);
            }
            case "PLAN_APPLIED" -> {
                List<Placement> after = history.read(e.getAfter(), PlanState.class).placements();
                Map<UUID, Destination> now = repo.findByTrip(tripId).stream().collect(Collectors.toMap(Destination::getId, Function.identity()));
                for (Placement p : after) {
                    Destination d = now.get(p.id());
                    if (d == null || d.getVersion() != p.version()) {
                        throw new ResponseStatusException(HttpStatus.CONFLICT, "Places changed since; undo would overwrite newer edits");
                    }
                }
                List<Placement> before = history.read(e.getBefore(), PlanState.class).placements();
                int days = trips.dayCount(tripId);
                if (before.stream().anyMatch(p -> p.dayIndex() != null && p.dayIndex() >= days)) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "The trip's dates changed since; undo would use days that are gone");
                }
                for (Placement p : before) {
                    Destination d = now.get(p.id());
                    d.scheduleAt(p.dayIndex(), p.position(), p.startTime());
                    if (p.hints() != null) {
                        d.restoreHints(p.hints().visitAfter(), p.hints().visitBefore(), p.hints().dayTrip(), p.hints().source());
                    }
                }
            }
            case "IMPORT_APPLIED" -> {
                // Unlike a plan, an import is undone item by item: whatever someone changed since is kept, not a conflict.
                ImportRefs refs = history.read(e.getAfter(), ImportRefs.class);
                List<String> names = new ArrayList<>();
                for (History.Ref r : refs.destinations()) {
                    repo.findByIdAndTripId(r.id(), tripId).ifPresent(d -> {
                        if (d.getVersion() == r.version()) {
                            repo.delete(d);
                        } else {
                            names.add(d.getName());
                        }
                    });
                }
                repo.flush();
                names.addAll(entries.removeUnchanged(tripId, refs.entries()));
                kept = names.isEmpty() ? "" : " (kept " + String.join(", ", names) + ": changed since)";
            }
            default -> { // DAY_REORDERED
                DayOrder before = history.read(e.getBefore(), DayOrder.class);
                DayOrder after = history.read(e.getAfter(), DayOrder.class);
                if (!order(tripId, after.dayIndex()).equals(after.ids())) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "That day changed since; undo would overwrite newer edits");
                }
                setOrder(tripId, before.dayIndex(), before.ids());
            }
        }
        repo.flush();
        history.record(tripId, userId, "UNDO", "undid: " + e.getSummary() + kept, null, Map.of("eventId", eventId));
    }

    private Destination current(UUID tripId, Snapshot expected) {
        Destination d = repo.findByIdAndTripId(expected.id(), tripId).orElseThrow(
            () -> new ResponseStatusException(HttpStatus.CONFLICT, "It was removed since; nothing to undo"));
        if (d.getVersion() != expected.version()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "It changed since; undo would overwrite newer edits");
        }
        return d;
    }

    private List<UUID> order(UUID tripId, int dayIndex) {
        return repo.findByTripIdAndDayIndex(tripId, dayIndex).stream()
            .sorted((a, b) -> Integer.compare(a.getPosition(), b.getPosition())).map(Destination::getId).toList();
    }

    private List<Destination> setOrder(UUID tripId, int dayIndex, List<UUID> ids) {
        Map<UUID, Destination> onDay = repo.findByTripIdAndDayIndex(tripId, dayIndex).stream()
            .collect(Collectors.toMap(Destination::getId, Function.identity()));
        if (ids.size() != onDay.size() || !onDay.keySet().equals(new HashSet<>(ids))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Day changed since you loaded it; refresh and retry");
        }
        for (int i = 0; i < ids.size(); i++) {
            onDay.get(ids.get(i)).schedule(dayIndex, i);
        }
        return ids.stream().map(onDay::get).toList();
    }

    /** Validates first, then changes the entity, so a rejected edit never leaves it half-updated. */
    private void apply(Destination d, Input in) {
        Integer day = in.dayIndex();
        if (day != null && (day < 0 || day >= trips.dayCount(d.getTripId()))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Day is outside the trip");
        }
        if (in.visitAfter() != null && in.visitBefore() != null && !in.visitAfter().isBefore(in.visitBefore())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Best-time window must start before it ends");
        }
        if (day == null) {
            d.schedule(null, null);
        } else if (!day.equals(d.getDayIndex())) {
            d.schedule(day, repo.maxPosition(d.getTripId(), day) + 1);
        }
        d.details(in.name(), in.address(), in.lat(), in.lng(), in.notes(), in.durationMin(), in.startTime(), in.locked(), in.flexibility());
        d.hints(in.visitAfter(), in.visitBefore(), in.dayTrip());
    }

    private static String describeUpdate(Snapshot before, Destination d) {
        if (!Objects.equals(before.dayIndex(), d.getDayIndex())) {
            return d.getDayIndex() == null ? "moved " + d.getName() + " to Unscheduled" : "moved " + d.getName() + " to Day " + (d.getDayIndex() + 1);
        }
        if (before.locked() != d.isLocked()) {
            return (d.isLocked() ? "locked " : "unlocked ") + d.getName();
        }
        return "updated " + d.getName();
    }

    private Destination find(UUID tripId, UUID id) {
        return repo.findByIdAndTripId(id, tripId).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Destination not found"));
    }
}
