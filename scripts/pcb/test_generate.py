import json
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

    def test_pair_changes_only_reference_and_presence_label(self) -> None:
        with TemporaryDirectory() as tmp:
            root = Path(tmp) / "pairs"
            generate(root, 42, 1, paired=True)
            a, b = sorted(root.glob("PCB-*"))
            boards = [(p / "project/demo.kicad_pcb").read_text() for p in (a, b)]
            self.assertNotEqual(*boards)
            self.assertEqual(*(s.replace("U99", "U98") for s in boards))
            questions = [json.loads((p / "task.json").read_text())["questions"] for p in (a, b)]
            self.assertEqual(*questions)
            answers = [
                json.loads((p / "private/answers.json").read_text())["expected"] for p in (a, b)
            ]
            self.assertEqual({x.pop("absent") for x in answers}, {"found", "not_found"})
            self.assertEqual(*answers)
