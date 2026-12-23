import numpy as np

# Highway & Corridor Zones: (Zone Name, Distance in km, Base Speed Limit in km/h)
HIGHWAY_ZONES = [
    ("Islamabad - Chakri", 34.0, 120.0),
    ("Chakri - Kallar Kahar", 82.0, 110.0),
    ("Kallar Kahar - Salt Range (Ghat)", 14.0, 60.0),
    ("Bhera - Salam", 46.0, 120.0),
    ("Sargodha - Pindi Bhattian", 58.0, 120.0),
    ("Khanqah Dogran - Sukheki", 32.0, 110.0),
    ("Sheikhupura - Lahore", 38.0, 100.0),
    ("Corridor60 Segment A->B", 5.0, 60.0),
    ("Corridor60 Segment B->C", 5.0, 60.0),
]

WEATHER_LIMIT_FACTOR = {
    "clear": 1.0,
    "rain": 0.80,
    "fog": 0.65,
    "night": 0.85,
    "school_rush": 0.67,
}


def generate_traffic_data(num_vehicles: int = 200_000, seed: int = 7, weather: str = "clear"):
    rng = np.random.default_rng(seed)
    num_zones = len(HIGHWAY_ZONES)
    factor = float(WEATHER_LIMIT_FACTOR.get(weather, 1.0))

    zone_distances = np.array([z[1] for z in HIGHWAY_ZONES], dtype=np.float32)
    zone_limits = np.array([max(30.0, round(z[2] * factor, 1)) for z in HIGHWAY_ZONES], dtype=np.float32)

    zone_ids = rng.integers(0, num_zones, size=num_vehicles, dtype=np.int32)
    t_entry = np.sort(rng.uniform(0.0, 24.0, size=num_vehicles).astype(np.float32))

    # ~78% legal, ~20% overspeeding, ~1% clone-plate/impossible travel (>250 km/h), ~1% emergency vehicles
    roll = rng.random(num_vehicles)
    speed_factor = np.where(
        roll < 0.78,
        rng.uniform(0.65, 0.99, size=num_vehicles),
        np.where(
            roll < 0.98,
            rng.uniform(1.05, 1.80, size=num_vehicles),
            rng.uniform(2.50, 4.50, size=num_vehicles),
        ),
    ).astype(np.float32)

    actual_speeds = zone_limits[zone_ids] * speed_factor
    travel_hours = zone_distances[zone_ids] / actual_speeds
    t_exit = (t_entry + travel_hours).astype(np.float32)

    # 1 = emergency vehicle (exempt), 0 = civilian
    is_emergency = (rng.random(num_vehicles) < 0.015).astype(np.uint8)
    # 1 = duplicate/cloned plate flag simulated
    is_clone_suspect = (roll >= 0.98).astype(np.uint8)

    return zone_ids, t_entry, t_exit, zone_distances, zone_limits, is_emergency, is_clone_suspect


if __name__ == "__main__":
    data = generate_traffic_data(100_000, weather="rain")
    print(f"Generated {len(data[0]):,} camera pairs across {len(data[3])} zones (rain limits: {data[4][:3]}).")
