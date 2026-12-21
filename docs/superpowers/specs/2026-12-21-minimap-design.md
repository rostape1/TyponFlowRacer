# Minimap in the Vision Pro app: NOAA chart, Typon, the fleet, the marks

Status: design (2026-12-21), approved by the owner in chat ("ok MapKit but ideally it shows the nautical charts").
Small change. Builds on the laylines (`2026-12-21-laylines-design.md`) and the app's panels (`docs/visionos.md`).

## Why

From behind the helm (immersed, Onboard or Behind) it is very hard to tell where you are on the course. A small
chart beside you says it at a glance: where Typon is, where the next mark is, where the other boats are.

## Goals

- A **chart panel** beside the race, as the controls and the helm panel are (an ornament of the volume), shown
  in the replay and at the helm, open by default; **✕** closes it, a **Map** button on the controls reopens it.
- **The NOAA nautical chart** (the web app's default layer, `gis.charttools.noaa.gov` …/NOAACharts/MapServer,
  ArcGIS tiles where lod = zoom − 2, up to zoom 16) drawn over Apple's map, which shows only where NOAA has no tile.
- On it: **Typon** (orange, pointing her heading); at the helm **the real Typon** as a faded ghost; **the rivals and
  the fleet** with their names, where their tracks have them at that moment; **the marks**, the next one
  highlighted; **the two laylines** at the helm; **Typon's track** behind her.
- **North up**, following Typon and zoomed to keep her and the next mark in view; pinch to zoom yourself.

## Non-goals

- Offline tiles (the web app's are on the Pi; the app reads the internet, as it does for the race files).
- Heading-up view, measuring tools, tapping boats for details.

## Approaches considered

- **MapKit with NOAA's chart tiles (chosen):** a real chart with depths and buoys, pinch-zoom free; needs internet.
- SwiftUI `Map` alone: Apple's map, no nautical chart (the owner asked for charts; SwiftUI's `Map` has no tile layer,
  so the chart needs `MKMapView` with an `MKTileOverlay`).
- Drawing the boats on a blank canvas, or the board's chart image: no coastline, or locked inside the 3D files.

## Left to the builder

- Panel size and placement; marker shapes and sizes; how often the map re-centres (smoothly, not every frame).
- Which boats count as "known": every boat in the race file with a position at that time (rivals and fleet).
