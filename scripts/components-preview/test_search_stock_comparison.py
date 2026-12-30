import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("search_stock_comparison", Path(__file__).with_name("search-stock-comparison.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class SearchStockContractTests(unittest.TestCase):
    def test_exact_pinned_reference_and_first_party_fixture_contract(self):
        self.assertEqual(module.UPSTREAM, "38ed8b9b2792e80cc6878230f395318a9c1d4d61")
        self.assertEqual(module.ORIGINS["official"], "http://127.0.0.1:4202")
        source = (Path(__file__).parents[2] / "src/components/prism-controls/LabSearchParityFixture.tsx").read_text()
        self.assertIn("PrismLayeredSearch", source)
        self.assertIn("Authored sample", source)
        self.assertIn("signal.aborted", source)
        self.assertNotIn("fetch(", source)

    def test_report_capture_set_and_user_visible_interactions_are_named(self):
        source = Path(__file__).with_name("search-stock-comparison.py").read_text()
        for state in ("closed", "query-results", "keyboard-selected", "escape-cleared"):
            self.assertIn(state, source)
        for witness in ("press_sequentially(\"n\")", "event.isTrusted", "missingPinnedResults", "document.fonts.ready", "ArrowDown", "Enter", "Escape", "sha256", "full_page=False"):
            self.assertIn(witness, source)


if __name__ == "__main__":
    unittest.main()
