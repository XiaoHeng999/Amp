import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from scripts.pcb.generate import VARIANTS, generate


class FixtureTests(unittest.TestCase):
    def test_reproducible_and_private(self) -> None:
        with TemporaryDirectory() as tmp:
            left, right = Path(tmp) / "a", Path(tmp) / "b"
            for root in (left, right):
                generate(root, 42, len(VARIANTS))
                self.assertEqual(len(list(root.glob("*/project/*.kicad_pcb"))), 12)
                self.assertFalse(list(root.glob("*/project/*.json")))
                with self.assertRaises(FileExistsError):
                    generate(root, 42, 1)
            for path in left.rglob("*"):
                if path.is_file():
                    self.assertEqual(
                        path.read_bytes(), (right / path.relative_to(left)).read_bytes()
                    )
