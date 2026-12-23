# Corridor60 3D v4 — Irregular 6-Zone Smart City Loop & P&DC Lab

## What's Upgraded in v4 (on top of all v3 features)
- **Irregular Winding Closed-Loop Smart City Map (`CatmullRomCurve3`):** Replaced the straight-ish S-curve with a twisting 12.0 km closed loop.
- **6 Distinct Speed Zones (`CAM A` → `CAM F`):**
  1. `CAM A → B` — **School Zone** (30 km/h base, speed hump, zebra crosswalk, flashing amber beacons)
  2. `CAM B → C` — **Hospital Zone** (40 km/h base, raised crosswalk, flashing beacons, hospital building with red cross)
  3. `CAM C → D` — **Residential** (50 km/h base)
  4. `CAM D → E` — **Downtown** (60 km/h base, skyscraper skyline)
  5. `CAM E → F` — **School Zone 2** (30 km/h base, speed hump, zebra crosswalk, flashing amber beacons)
  6. `CAM F → A` — **Arterial Loop** (70 km/h base)
- **Anti-Overspeeding Features:**
  - **Safety Shield (ISA)** toggle (`I` key or button) capping vehicle speed to the active zone's weather-adjusted limit.
  - **Dynamic LED VMS Gantry Signs** showing active weather-adjusted speed limits at every checkpoint.
  - **Speed Warning Audio Beep** (toggleable) + flashing red HUD sign when exceeding the active zone limit.
  - **Physical Speed Humps** & warning banner in School and Hospital zones.
  - **School-Zone Extra Fine** calculation in the Flask backend E-Challan receipt.
- **Upgraded Live 2D Minimap:** Color-coded irregular loop showing all 6 gantries (`A`–`F`), AI vehicles, and player position.
- **4 Camera Views (`C`):** Chase, Low Sport, Aerial Overview, and Hood View.
- **All v3 P&DC features fully preserved:** Flask API, MS-MPI (`speed_mpi.py`), CUDA (`speed_cuda.py`), NumPy/Pure-Loop baselines (`speed_sequential.py`), Amdahl's Law charts, Rank Breakdown, CSV replay (`sample_traffic_log.csv`), Leaderboard, Weather selector, Emergency Green Wave.

## Run
```powershell
python app.py
```
Open http://127.0.0.1:5000 in your browser.
