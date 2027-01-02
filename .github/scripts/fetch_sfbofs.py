#!/usr/bin/env python3
"""
Fetch SFBOFS current field data from NOAA S3 and output per-hour JSON files.

Downloads NetCDF files from the NOAA SF Bay Operational Forecast System,
extracts surface u/v velocity, regrids to regular lat/lon, and writes
JSON files for hours 0-48.

Requires: netCDF4, scipy, numpy, matplotlib
"""

import json
import logging
import os
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor, as_completed
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.request import urlopen, Request
from urllib.error import URLError

import numpy as np

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger(__name__)

S3_BUCKET = "https://noaa-nos-ofs-pds.s3.amazonaws.com"
MODEL_RUNS = ["21", "15", "09", "03"]

BOUNDS = {
    "south": 37.40,
    "north": 38.12,      # Vallejo
    "west": -122.78,     # past the Lightship and Duxbury buoys; the model itself ends near 122.9 W
    "east": -122.10,
}

GRID_SPACING = 0.002  # ~200m

GG_BOUNDS = {
    "south": 37.78,
    "north": 37.86,
    "west": -122.53,
    "east": -122.42,
}
GG_GRID_SPACING = 0.001  # ~100m

OUTPUT_DIR = Path(__file__).resolve().parent.parent.parent / "static" / "data" / "sfbofs"
OUTPUT_DIR_GG = Path(__file__).resolve().parent.parent.parent / "static" / "data" / "sfbofs_gg"


def _s3_url(date_str: str, run_hour: str, forecast_hour: int = 0) -> str:
    d = datetime.strptime(date_str, "%Y%m%d")
    return (
        f"{S3_BUCKET}/sfbofs/netcdf/{d.year}/{d.month:02d}/{d.day:02d}/"
        f"sfbofs.t{run_hour}z.{date_str}.fields.f{forecast_hour:03d}.nc"
    )


def _download_file(url: str, dest: str) -> bool:
    try:
        req = Request(url, headers={"User-Agent": "AIS-Tracker/1.0"})
        with urlopen(req, timeout=120) as resp:
            with open(dest, "wb") as f:
                while True:
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    f.write(chunk)
        return True
    except (URLError, TimeoutError, OSError) as e:
        logger.debug(f"Download failed: {url} — {e}")
        return False


def _head_ok(url: str) -> bool:
    try:
        req = Request(url, method="HEAD", headers={"User-Agent": "AIS-Tracker/1.0"})
        with urlopen(req, timeout=10):
            return True
    except (URLError, TimeoutError, OSError):
        return False


def _find_latest_run() -> tuple[str, str] | None:
    now = datetime.now(timezone.utc)
    for days_back in range(2):
        d = now - timedelta(days=days_back)
        date_str = d.strftime("%Y%m%d")
        for run in MODEL_RUNS:
            run_hour = int(run)
            if days_back == 0 and now.hour < run_hour + 1:
                logger.debug(f"Skipping {date_str} t{run}z (too recent)")
                continue
            url0 = _s3_url(date_str, run, 0)
            ok0 = _head_ok(url0)
            logger.info(f"Check {date_str} t{run}z: hour_00={'OK' if ok0 else '404'}")
            if ok0:
                logger.info(f"Found SFBOFS run: {date_str} t{run}z")
                return (date_str, run)
    return None


def _wet_mask(ds, grid_lon_2d, grid_lat_2d):
    """True where a grid point lies inside an FVCOM mesh triangle, else False.

    Returns None (no masking) if the file has no mesh connectivity.
    """
    from matplotlib.tri import Triangulation

    if not all(k in ds.variables for k in ("nv", "lat", "lon")):
        logger.warning("No FVCOM mesh (nv/lat/lon) in file; land cells will not be masked")
        return None
    node_lat = np.array(ds.variables["lat"][:], dtype=np.float64)
    node_lon = np.array(ds.variables["lon"][:], dtype=np.float64)
    node_lon = np.where(node_lon > 180, node_lon - 360, node_lon)
    tris = np.array(ds.variables["nv"][:], dtype=np.int64).T - 1  # 1-based Fortran indices
    finder = Triangulation(node_lon, node_lat, tris).get_trifinder()
    return finder(grid_lon_2d, grid_lat_2d) >= 0


def _extract_and_regrid(nc_path: str, forecast_hour: int, bounds=BOUNDS, grid_spacing=GRID_SPACING) -> dict | None:
    import netCDF4 as nc
    from scipy.interpolate import griddata

    try:
        ds = nc.Dataset(nc_path, "r")
    except Exception as e:
        logger.error(f"Failed to open NetCDF: {e}")
        return None

    try:
        lat_var = lon_var = u_var = v_var = None
        for name in ["latc", "lat"]:
            if name in ds.variables:
                lat_var = name
                break
        for name in ["lonc", "lon"]:
            if name in ds.variables:
                lon_var = name
                break
        for name in ["u", "water_u"]:
            if name in ds.variables:
                u_var = name
                break
        for name in ["v", "water_v"]:
            if name in ds.variables:
                v_var = name
                break

        if not all([lat_var, lon_var, u_var, v_var]):
            logger.error(f"Missing variables. Found: lat={lat_var}, lon={lon_var}, u={u_var}, v={v_var}")
            return None

        lats = ds.variables[lat_var][:]
        lons = ds.variables[lon_var][:]

        if np.max(lons) > 180:
            lons = np.where(lons > 180, lons - 360, lons)

        u_data = ds.variables[u_var]
        v_data = ds.variables[v_var]

        if u_data.ndim == 3:
            u_surface = u_data[0, 0, :]
            v_surface = v_data[0, 0, :]
        elif u_data.ndim == 2:
            u_surface = u_data[0, :]
            v_surface = v_data[0, :]
        else:
            u_surface = u_data[:]
            v_surface = v_data[:]

        if hasattr(u_surface, 'filled'):
            u_surface = u_surface.filled(0.0)
            v_surface = v_surface.filled(0.0)

        u_surface = np.array(u_surface, dtype=np.float64)
        v_surface = np.array(v_surface, dtype=np.float64)
        lats = np.array(lats, dtype=np.float64)
        lons = np.array(lons, dtype=np.float64)

        # m/s to knots
        MS_TO_KN = 1.94384
        u_surface *= MS_TO_KN
        v_surface *= MS_TO_KN

        margin = 0.05
        mask = (
            (lats >= bounds["south"] - margin) &
            (lats <= bounds["north"] + margin) &
            (lons >= bounds["west"] - margin) &
            (lons <= bounds["east"] + margin)
        )

        lats_sub = lats[mask]
        lons_sub = lons[mask]
        u_sub = u_surface[mask]
        v_sub = v_surface[mask]

        if len(lats_sub) < 10:
            logger.error("Too few points in bounding box")
            return None

        ny = round((bounds["north"] - bounds["south"]) / grid_spacing) + 1   # int() lost a row to 79.99999
        nx = round((bounds["east"] - bounds["west"]) / grid_spacing) + 1

        grid_lat = np.linspace(bounds["south"], bounds["north"], ny)
        grid_lon = np.linspace(bounds["west"], bounds["east"], nx)
        grid_lon_2d, grid_lat_2d = np.meshgrid(grid_lon, grid_lat)

        points = np.column_stack([lons_sub, lats_sub])
        u_grid = griddata(points, u_sub, (grid_lon_2d, grid_lat_2d), method="linear", fill_value=0.0)
        v_grid = griddata(points, v_sub, (grid_lon_2d, grid_lat_2d), method="linear", fill_value=0.0)

        # griddata triangulates the element centres afresh, so its convex hull
        # spans land (the peninsula, Marin, Angel Island) and invents currents
        # there. Keep only grid points inside one of the model's own wet
        # triangles; 0/0 is what the browser treats as land.
        wet = _wet_mask(ds, grid_lon_2d, grid_lat_2d)
        if wet is not None:
            u_grid[~wet] = 0.0
            v_grid[~wet] = 0.0

        u_grid = np.round(u_grid, 3)
        v_grid = np.round(v_grid, 3)

        return {
            "bounds": bounds,
            "nx": nx,
            "ny": ny,
            "source": "NOAA SFBOFS",
            "fetched_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
            "forecast_hour": forecast_hour,
            "u": u_grid.tolist(),
            "v": v_grid.tolist(),
        }
    finally:
        ds.close()


def _process_hour(args: tuple) -> tuple[int, dict | None, dict | None]:
    """Download and process a single forecast hour. Produces both main and GG grids."""
    forecast_hour, date_str, run_hour, model_run_label = args
    url = _s3_url(date_str, run_hour, forecast_hour=forecast_hour)

    with tempfile.NamedTemporaryFile(suffix=".nc", delete=False) as tmp:
        tmp_path = tmp.name

    try:
        if not _download_file(url, tmp_path):
            logger.warning(f"Failed to download hour {forecast_hour}")
            return (forecast_hour, None, None)

        result = _extract_and_regrid(tmp_path, forecast_hour)
        result_gg = _extract_and_regrid(tmp_path, forecast_hour, bounds=GG_BOUNDS, grid_spacing=GG_GRID_SPACING)
        if result:
            result["model_run"] = model_run_label
        if result_gg:
            result_gg["model_run"] = model_run_label
        return (forecast_hour, result, result_gg)
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


def _grid_changed() -> bool:
    """True if the hours on disk were cut to other bounds than today's: one run must not mix two grids."""
    for folder, b, step in ((OUTPUT_DIR, BOUNDS, GRID_SPACING), (OUTPUT_DIR_GG, GG_BOUNDS, GG_GRID_SPACING)):
        want = (round((b["east"] - b["west"]) / step) + 1, round((b["north"] - b["south"]) / step) + 1)
        for f in sorted(folder.glob("hour_*.json"))[:1]:
            g = json.loads(f.read_text())
            if (g.get("nx"), g.get("ny")) != want:
                return True
    return False


def main():
    run_info = _find_latest_run()
    if not run_info:
        logger.error("No SFBOFS data available on S3")
        sys.exit(1)

    date_str, run_hour = run_info

    # Load meta to check what we already have
    meta_path = OUTPUT_DIR.parent / "meta.json"
    meta = {}
    if meta_path.exists():
        try:
            meta = json.loads(meta_path.read_text())
        except Exception:
            pass

    same_run = meta.get("sfbofs_run") == f"{date_str}_t{run_hour}z" and not _grid_changed()
    cached_hours = meta.get("sfbofs_hours", 0)
    cached_max = meta.get("sfbofs_max_hour", -1)

    # Check if GG high-res files also exist
    gg_complete = all((OUTPUT_DIR_GG / f"hour_{h:02d}.json").exists() for h in range(49)) if OUTPUT_DIR_GG.exists() else False

    if same_run and cached_hours >= 49 and gg_complete:
        logger.info(f"SFBOFS already complete ({date_str} t{run_hour}z, {cached_hours}h), skipping")
        return

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUT_DIR_GG.mkdir(parents=True, exist_ok=True)

    # For a new run, clear stale hour files from the previous run first
    # so hours that don't exist in the new run don't serve old data
    if not same_run:
        for old in OUTPUT_DIR.glob("hour_*.json"):
            old.unlink()
        for old in OUTPUT_DIR_GG.glob("hour_*.json"):
            old.unlink()
        logger.info("Cleared old run hour files")

    # Build a human-readable model run label, e.g. "t15z 04/19"
    d = datetime.strptime(date_str, "%Y%m%d")
    model_run_label = f"t{run_hour}z {d.month:02d}/{d.day:02d}"

    # SFBOFS forecast files: f000 = cycle time, f001 = +1h, ..., f048 = +48h
    if same_run:
        hours_to_fetch = [h for h in range(49)
                          if not (OUTPUT_DIR / f"hour_{h:02d}.json").exists()
                          or not (OUTPUT_DIR_GG / f"hour_{h:02d}.json").exists()]
        existing_count = 49 - len(hours_to_fetch)
        logger.info(f"Run {date_str} t{run_hour}z: {existing_count} hours complete, fetching up to {len(hours_to_fetch)} missing")
    else:
        hours_to_fetch = list(range(49))
        existing_count = 0
        logger.info(f"New run {date_str} t{run_hour}z: fetching up to 49 hours")

    new_success = 0
    max_hour = cached_max if same_run else -1
    if hours_to_fetch:
        # Process in batches of 4 (parallel within batch, sequential between batches)
        # Break when an entire batch fails (NOAA hasn't published those hours yet)
        batch_size = 4
        for i in range(0, len(hours_to_fetch), batch_size):
            batch = hours_to_fetch[i:i + batch_size]
            args = [(h, date_str, run_hour, model_run_label) for h in batch]
            batch_success = 0
            with ProcessPoolExecutor(max_workers=4) as pool:
                futures = {pool.submit(_process_hour, a): a[0] for a in args}
                for future in as_completed(futures):
                    hour, result, result_gg = future.result()
                    if result:
                        out_path = OUTPUT_DIR / f"hour_{hour:02d}.json"
                        out_path.write_text(json.dumps(result))
                        new_success += 1
                        batch_success += 1
                        max_hour = max(max_hour, hour)
                        logger.info(f"Wrote hour {hour:02d} ({existing_count + new_success}/49)")
                    if result_gg:
                        out_gg = OUTPUT_DIR_GG / f"hour_{hour:02d}.json"
                        out_gg.write_text(json.dumps(result_gg))
                    if not result:
                        logger.warning(f"Failed hour {hour}")
            if batch_success == 0:
                logger.info(f"Batch starting at hour {batch[0]} had no successes — NOAA likely hasn't published beyond hour {max_hour}")
                break

    total_success = existing_count + new_success
    logger.info(f"SFBOFS: {total_success}/49 hours available (max hour {max_hour}, {new_success} newly fetched)")

    # Save run ID as soon as any hours succeed so incremental logic kicks in on next retry
    if new_success > 0:
        meta["sfbofs_run"] = f"{date_str}_t{run_hour}z"
    meta["sfbofs_hours"] = total_success
    meta["sfbofs_max_hour"] = max_hour
    meta["sfbofs_updated"] = datetime.now(timezone.utc).isoformat()
    meta_path.write_text(json.dumps(meta, indent=2))

    if total_success == 0:
        sys.exit(1)


if __name__ == "__main__":
    main()
