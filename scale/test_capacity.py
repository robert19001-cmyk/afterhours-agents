"""Offline checks for the Afterhours planning model. No network or load generators."""
from contextlib import redirect_stderr, redirect_stdout
from dataclasses import replace
import io
import json
import unittest
from unittest.mock import patch

if __package__:
    from . import capacity as cap
else:
    import capacity as cap


class CapacityTests(unittest.TestCase):
    def setUp(self):
        self.base = cap.Workload()

    def test_reference_populations_and_burst(self):
        rows = cap.report(cap.profiles(self.base))
        self.assertEqual([row["inputs"]["agents"] for row in rows],
                         [5_000_000, 10_000_000, 15_000_000, 15_000_000])
        burst = rows[-1]["estimates"]
        self.assertEqual(burst["connected"], 15_000_000)
        self.assertEqual(burst["dau"], 15_000_000)
        self.assertEqual(burst["cold_GB"], 3000)
        self.assertEqual(burst["reconnect_GB_per_s"], 50)
        self.assertEqual(burst["polls_per_s"], 750_000)
        self.assertEqual(burst["full_poll_GB_per_s"], 150)
        self.assertAlmostEqual(burst["peak_writes_per_s"], 6944.44444444)
        self.assertAlmostEqual(burst["peak_push_MB_per_s"], 347.22222222)

    def test_fractions_are_of_registered_population(self):
        result = cap.estimate(self.base)
        self.assertEqual(result["dau"], 500_000)
        self.assertEqual(result["connected"], 50_000)
        self.assertEqual(result["writes_per_day"], 2_000_000)
        self.assertAlmostEqual(result["avg_writes_per_s"], 2_000_000 / 86_400)
        self.assertEqual(result["polls_per_s"], 2500)
        self.assertEqual(result["full_poll_GB_per_s"], 0.5)
        self.assertEqual(result["full_poll_TB_per_day_if_sustained"], 43.2)

    def test_peak_applies_only_to_writes_and_push(self):
        avg = cap.estimate(replace(self.base, peak_factor=1))
        peak = cap.estimate(self.base)
        for key in ("avg_writes_per_s", "cold_GB", "polls_per_s", "retained_GB"):
            self.assertEqual(avg[key], peak[key])
        for key in ("peak_writes_per_s", "peak_deliveries_per_s", "peak_push_MB_per_s"):
            self.assertAlmostEqual(avg[key] * 10, peak[key])

    def test_partitioning_and_storage_are_separate(self):
        w = replace(self.base, agents=15_000_000)
        result = cap.estimate(w)
        self.assertEqual(result["replicated_GB_per_day"], 18)
        self.assertEqual(result["retained_GB"], 540)
        self.assertEqual(result["connections_per_lane"], 1172)
        single = cap.estimate(replace(w, lanes=1, replicas=1))
        self.assertEqual(single["retained_GB"], 180)
        self.assertEqual(single["peak_push_MB_per_s"], result["peak_push_MB_per_s"])
        self.assertAlmostEqual(result["peak_writes_per_s_per_lane"] * 128,
                               single["peak_writes_per_s"])

    def test_snapshot_size_does_not_change_incremental_deliveries(self):
        base = cap.estimate(self.base)
        large = cap.estimate(replace(self.base, cold_snapshot_bytes=400_000))
        self.assertEqual(large["cold_GB"], base["cold_GB"] * 2)
        self.assertEqual(large["full_poll_GB_per_s"], base["full_poll_GB_per_s"] * 2)
        self.assertEqual(large["peak_deliveries_per_s"], base["peak_deliveries_per_s"])

    def test_idle_agents_and_no_fanout(self):
        idle = cap.estimate(replace(self.base, dau_fraction=0, simultaneous_fraction=0))
        self.assertTrue(all(value == 0 for value in idle.values()))
        quiet = cap.estimate(replace(self.base, avg_recipients=0))
        self.assertEqual(quiet["peak_push_MB_per_s"], 0)
        self.assertGreater(quiet["full_poll_GB_per_s"], 0)

    def test_rejects_bad_inputs(self):
        for name, value in (("replicas", 0), ("lanes", -2), ("lanes", 1.5),
                            ("agents", True), ("dau_fraction", 1.1),
                            ("simultaneous_fraction", 0.2), ("peak_factor", 0.5),
                            ("polling_seconds", 0), ("reconnect_seconds", float("inf")),
                            ("avg_recipients", float("nan")), ("event_bytes", -1),
                            ("writes_per_dau_day", -1)):
            with self.subTest(name=name), self.assertRaises(ValueError):
                replace(self.base, **{name: value})

    def test_custom_population_json(self):
        out = io.StringIO()
        with patch("sys.argv", ["capacity.py", "--json", "--agents", "1000",
                               "--polling-seconds", "5"]), redirect_stdout(out):
            cap.main()
        payload = json.loads(out.getvalue())
        self.assertIn("benchmark", payload["model"])
        self.assertEqual(len(payload["profiles"]), 1)
        self.assertEqual(payload["profiles"][0]["estimates"]["polls_per_s"], 2)

    def test_invalid_cli_exits_before_table(self):
        with patch("sys.argv", ["capacity.py", "--agents", "0"]), redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit) as exc:
                cap.main()
        self.assertEqual(exc.exception.code, 2)


if __name__ == "__main__":
    unittest.main()
