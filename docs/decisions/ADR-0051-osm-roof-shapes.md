# ADR-0051 — Sloped roofs from OpenStreetMap `roof:shape` tags

- **Status:** Accepted
- **Extends:** ADR-0022 (measured roofs), which is unchanged for Norway.

## Context

ADR-0022 gives imported buildings measured sloped roofs, but only where Kartverket's 1 m lidar
surface model exists (Norway, NN2000 datum). Everywhere else the import keeps the `roofs-flat`
wording and draws every building as a box. Denmark and Sweden are among the best-mapped corners of
OpenStreetMap — Copenhagen's buildings in particular largely carry `roof:shape`, `roof:angle` and
`roof:orientation` — but the OpenMapTiles `building` layer publishes only `render_height` and
`render_min_height`, so that data never reached the studio.

The import already fetches the full OpenStreetMap bbox once per frame for the water outlines and
the mapped trees (`deps.osm`, ADR-0027). That same answer contains every building way and
multipolygon relation with its roof tags. Reading it costs no extra request and no new dependency.

## Decision

1. **Read the tags.** `features/import/roofTags.ts` parses the building ways and multipolygon
   relations that carry a sloped `roof:shape` (`gabled`, `gable`, `hipped`, `pyramidal`,
   `half-hipped`, `gambrel`, `mansard`) and turns each into the same gable schema ADR-0022 uses
   (`shape: 'gabled'`). Single-pitch and curved shapes — `skillion`, `lean_to`, `shed`, `saltbox`,
   `dome`, `onion`, `round`, `butterfly`, `sawtooth`, `complex` — are left flat, because a centred
   ridge would misstate them.
2. **Match by geometry, not by id.** The vector-tile feature id is not guaranteed to equal the OSM
   id, so a roof-tagged ring is assigned to the tile footprint whose centroid it contains and which
   contains its centroid (mutual containment), with an area ratio of at most 5 so a merged
   courtyard block cannot claim one part's roof.
3. **Height semantics.** The tile `render_height` is the ridge height, so the building never grows
   a storey it did not have. Pitch is `roof:angle` (default 30°); the ridge bearing is
   `roof:ridge:direction` / `roof:direction`, else `roof:orientation` (`along`/`across`), else the
   footprint's dominant axis. The pitch is capped so the eaves stay above 2 m, and a building that
   would need a shallower-than-8° pitch stays flat.
4. **Scope.** Tags apply only when there is no surface model (`surface === null`), i.e. outside
   Norway or when the lidar download fails. Norway's measured-lidar behaviour and the ADR-0022
   evidence numbers are unchanged. The `roofs-flat` warning then names the OpenStreetMap source
   and the approximation.
5. **No contract change.** The existing optional `ContextBuilding.roof` field is reused; no schema
   version bump, no new dependency, no new route, no new screen.

## Claims and limitations

- Wording: "Roofs from OpenStreetMap `roof:shape` tags (illustrative): N pitched (drawn as simple
  gables), the rest flat." Never "surveyed" or "as built".
- Hipped, pyramidal, gambrel and mansard roofs are approximated as a single gable; skillion, dome,
  onion, sawtooth and other shapes are drawn flat.
- Heights are still the OpenMapTiles `render_height` estimate (the ridge is taken from it), not a
  measurement.
- Coverage is whatever the map has tagged: a building without a sloped `roof:shape` stays a flat
  box. Multipolygon roofs whose tags live on the outer ways rather than the relation are not read.
- Sun, wind and noise still use each building's mean roof height, exactly as in ADR-0022.

## Evidence

- `roofTags.test.ts` covers parsing (ways and relations), the shape allow/deny list, pitch capping,
  the bearing override, the flat fallback, and the geometric match.
- `assemble.test.ts` ("draws sloped roofs from OpenStreetMap roof:shape tags…") runs the full
  import with the recorded Oslo tiles and matching roof-tagged OSM ways and asserts the roofs and
  the source wording.