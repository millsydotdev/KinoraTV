"""Focused contract tests for strict, provenance-bound Tab Bar comparison."""
import importlib.util
from pathlib import Path
import unittest
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
GATE_PATH = ROOT / "scripts/components-preview/tab-bar-comparison-gate.py"
SPEC = importlib.util.spec_from_file_location("tab_bar_gate", GATE_PATH)
GATE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(GATE)


class TabBarGateContractTests(unittest.TestCase):
    def test_probe_does_not_create_or_infer_gl_readiness(self):
        self.assertNotIn("getContext", GATE.PROBE)
        self.assertIn("composites", GATE.PROBE)
        self.assertIn("has_visible_host_composite", GATE_PATH.read_text())
        self.assertIn("CanvasRenderingContext2D", GATE.INIT_OBSERVER)
        self.assertIn("canvasEntries.get(source)", GATE.INIT_OBSERVER)

    def test_observer_records_only_successful_real_draws(self):
        self.assertIn("original.call(this, kind, ...args)", GATE.INIT_OBSERVER)
        self.assertIn("result=method.apply(this,drawArgs)", GATE.INIT_OBSERVER)
        self.assertLess(GATE.INIT_OBSERVER.index("result=method.apply"), GATE.INIT_OBSERVER.index("active.draws++"))

    def test_source_and_design_asset_digests_are_pinned(self):
        self.assertEqual(GATE.PINNED_OFFICIAL_LOCK_SHA256, "51f170397f43fab52961677eb168f26cf3fc68092ba579f0965fce5e02689893")
        self.assertEqual(GATE.PINNED_PLAYWRIGHT, "1.62.0")
        self.assertEqual(GATE.GEIST_FONT_SHA256, "d1be403247b5ee7cb136b88a600508b6a6f5ffd8076c26d34547624fb16818ee")
        self.assertEqual(GATE.GEIST_OFL_SHA256, "6a873c900f584109b13ae0aaf81d6e3cf0a68751a216b03f7b6c68d547057bb4")

    def test_host_ready_marker_is_preserved_for_composite_gate(self):
        source = GATE_PATH.read_text()
        self.assertIn("rendererHostReady:group.hasAttribute('data-glass-ready')", GATE.PROBE)
        self.assertIn('"rendererHostReady"] is True, group["canvas"], group["composites"]', source)
        self.assertIn('rendererReady:false', GATE.PROBE)
        self.assertNotIn('has_visible_host_composite(\n                            group["rendererReady"] is True', source)

    def test_isolated_reference_uses_actual_demo_imports_and_local_font(self):
        reference=(ROOT/'scripts/components-preview/official-tab-bar-reference-route.tsx').read_text()
        self.assertIn("import Basic from './docs/demos/glass-tab-bar-basic'",reference)
        self.assertIn("import Lens from './docs/demos/glass-tab-bar-lens'",reference)
        self.assertIn("import './styles.css'",reference)
        self.assertNotIn('createFileRoute',reference)
        self.assertIn("'/parity-fonts/geist-latin-variable.woff2'",reference)
        self.assertIn("!document.querySelector('header,footer,nav')",GATE.PROBE)
        self.assertIn('"isolatedMatchedBackdrop":isolated',GATE_PATH.read_text())

    def test_actual_label_geometry_excludes_decorative_icon_rect(self):
        self.assertIn(":scope > span:not([aria-hidden])",GATE.PROBE)
        self.assertIn('a["textLabel"]==b["textLabel"]==a["label"]',GATE_PATH.read_text())

    def test_http_status_and_resource_url_stay_required(self):
        source=GATE_PATH.read_text()
        self.assertIn('if receipt.status>=400',source)
        self.assertIn('"url":receipt.url,"status":receipt.status',source)
        self.assertIn('all(not entries for entries in routes_by_side[side].values())',source)
        self.assertIn('hashlib.sha256(f.body()).hexdigest()',source)

    def test_websocket_admission_is_exact_loopback_origin_not_arbitrary_localhost(self):
        origin=urlsplit("http://127.0.0.1:4202/capture-tab-bar-reference.html")
        self.assertTrue(GATE.admitted_websocket("ws://127.0.0.1:4202/?token=hmr",origin))
        for rejected in ("ws://127.0.0.1:4201/", "wss://127.0.0.1:4202/",
                         "ws://localhost:4202/", "ws://example.org/", "ws://user@127.0.0.1:4202/"):
            self.assertFalse(GATE.admitted_websocket(rejected,origin), rejected)
        source=GATE_PATH.read_text()
        self.assertIn("page.route_web_socket('**/*',guard_websocket)",source)
        self.assertIn('record["blockedWebSockets"].append',source)
        self.assertIn("socket.connect_to_server()",source)

    def test_late_observer_error_or_owner_change_cannot_reuse_clean_earlier_sample(self):
        url="http://127.0.0.1:4202/capture-tab-bar-reference.html?variant=lens"
        clean={"navigation":url,"currentNavigation":url,"errors":[]}
        self.assertTrue(GATE.clean_observer_receipt(clean,url))
        for receipt in (None, {}, {**clean,"errors":None}, {**clean,"errors":["context error"]},
                        {**clean,"currentNavigation":url+"#other"}, {**clean,"navigation":"about:blank"}):
            self.assertFalse(GATE.clean_observer_receipt(receipt,url))
        source=GATE_PATH.read_text()
        self.assertLess(source.index('page.screenshot('),source.index('["observerAfterCapture"]=page.evaluate'))
        self.assertLess(source.index('["observerAfterCapture"]=page.evaluate'),source.index('["observerTerminal"]=page.evaluate'))
        self.assertIn('clean_observer_receipt(report["pages"][side].get("observerAfterCapture"),expected_urls[side])',source)

    def test_reference_accessibility_cascade_matches_liquid_specificity_and_prefixed_filter(self):
        css=(ROOT/'src/tab-bar-comparison.css').read_text()
        scope=".tabbar-stage[data-tabbar-palette='reference'] "
        variants=":is(.kinora-tabbar-wrap--frosted,.kinora-tabbar-wrap--liquid) "
        # Equal specificity with the normal liquid lens rule, appearing later.
        # Both filter spellings must be reset for both host and selector lens.
        for marker,palette in (("@media(prefers-reduced-transparency:reduce)",("var(--tabbar-palette-surface)","var(--nav-selected-fill)")),
                               ("@media(forced-colors:active)",("Canvas","Highlight"))):
            media=css.split(marker,1)[1]
            for target,background in zip((".kinora-tabbar",".kinora-tabbar-lens"),palette):
                block=media.split(scope+variants+target+"{",1)[1].split("}",1)[0]
                self.assertIn("background:"+background,block)
                self.assertIn("backdrop-filter:none;",block)
                self.assertIn("-webkit-backdrop-filter:none;",block)

    def test_capture_status_does_not_claim_parity(self):
        self.assertIn("no automatic visual parity verdict", GATE_PATH.read_text())
        self.assertIn('"visualParity": False', GATE_PATH.read_text())


if __name__ == "__main__":
    unittest.main()
