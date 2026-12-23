import unittest
from subprocess import TimeoutExpired
from unittest.mock import patch

from scripts.pcb.probe import probe


class ProbeTests(unittest.TestCase):
    def test_unavailable(self) -> None:
        with patch("scripts.pcb.probe.shutil.which", return_value=None):
            self.assertEqual(probe("missing")["status"], "unavailable")

    def test_empty_version(self) -> None:
        with (
            patch("scripts.pcb.probe.shutil.which", return_value="cli"),
            patch("scripts.pcb.probe.run", return_value=""),
        ):
            self.assertEqual(probe("cli")["status"], "version_error")

    def test_partial_help_never_counts_as_a_check(self) -> None:
        with (
            patch("scripts.pcb.probe.shutil.which", return_value="cli"),
            patch(
                "scripts.pcb.probe.run",
                side_effect=["example", "--format json", TimeoutExpired("cli", 10)],
            ) as run,
        ):
            result = probe("cli")
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["drc"], "not_run")
        self.assertTrue(result["commands"]["drc"]["advertises_json"])
        self.assertFalse(result["commands"]["erc"]["available"])
        self.assertEqual(run.call_args_list[1].args, ("cli", "pcb", "drc", "--help"))
