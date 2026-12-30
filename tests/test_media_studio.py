from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]


class MediaStudioUpgradeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        cls.backend = (ROOT / "app" / "main.py").read_text(encoding="utf-8")

    def test_image_studio_is_connected_to_real_image_routes(self):
        self.assertIn('id="view-images"', self.html)
        self.assertIn('id="imageModeSelect"', self.html)
        self.assertIn('id="imageReferenceInput"', self.html)
        self.assertIn("/api/models/image/generate", self.html)
        self.assertIn("/api/models/image/edit", self.html)
        self.assertIn("initGenisiMediaStudios();", self.html)

    def test_video_studio_has_only_supported_controls(self):
        self.assertIn('id="view-video"', self.html)
        self.assertIn('data-view="video"', self.html)
        self.assertIn('id="videoStartFrameInput"', self.html)
        self.assertIn('id="videoEndFrameInput"', self.html)
        self.assertIn('id="videoRatioSelect"', self.html)
        self.assertIn('id="videoSoundToggle"', self.html)
        self.assertIn("5 seconds", self.html)
        self.assertIn("/api/models/video/submit", self.html)
        self.assertIn("/api/models/video/status", self.html)

    def test_media_generation_routes_have_rate_limits(self):
        self.assertIn('"image-generate:" + _sha(_client_ip(request)), 8, 60', self.backend)
        self.assertIn('"image-edit:" + _sha(_client_ip(request)), 8, 60', self.backend)
        self.assertIn('"video-submit:" + _sha(_client_ip(request)), 4, 300', self.backend)

    def test_reference_frames_can_have_different_mime_types(self):
        self.assertIn('image2_mime = str(payload.get("image2_mime") or in_mime)', self.backend)
        self.assertIn('_resolve_public_img(image2_url, image2_b64, "2", image2_mime)', self.backend)

    def test_html_has_no_duplicate_ids(self):
        ids = re.findall(r'\bid=["\']([^"\']+)["\']', self.html)
        self.assertEqual(len(ids), len(set(ids)))

    def test_video_frame_inputs_use_native_label_activation(self):
        self.assertIn('for="videoStartFrameInput" id="videoStartFrameDrop"', self.html)
        self.assertIn('for="videoEndFrameInput" id="videoEndFrameDrop"', self.html)
        self.assertIn('class="media-file-input"', self.html)
        self.assertIn("if (button.tagName !== 'LABEL') button.addEventListener('click', () => input.click());", self.html)

    def test_legacy_theme_triggers_are_not_bound_when_absent(self):
        self.assertNotIn("$('themeMenuTrigger').addEventListener", self.html)
        self.assertNotIn("$('watermarkMenuTrigger').addEventListener", self.html)

    def test_switch_view_does_not_require_removed_header_buttons(self):
        self.assertIn("const topRightBar = $('topRightBar');", self.html)
        self.assertIn("if (topRightBar) topRightBar.classList.toggle", self.html)
        self.assertNotIn("getApp.classList", self.html)
        self.assertNotIn("upgrade.style.", self.html)
        self.assertIn("if ($('devModeMenuBtn'))", self.html)
        self.assertIn("if ($('shortcutsMenuBtn'))", self.html)


if __name__ == "__main__":
    unittest.main()

