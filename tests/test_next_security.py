import unittest
from pathlib import Path

from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.main import _qwen_payload, app


class QwenPayloadValidationTests(unittest.TestCase):
    def test_accepts_bounded_chat_payload(self):
        payload = {"data": ["hello", None, None, None, [{"role": "user", "content": "prior"}], "system", 0.2, 0.8, 20]}
        data, endpoint = _qwen_payload(payload)
        self.assertEqual(endpoint, "chat_predict")
        self.assertEqual(data[0], "hello")

    def test_rejects_oversized_text_and_invalid_history(self):
        base = ["x" * 32001, None, None, None, [], "system", 0.2, 0.8, 20]
        with self.assertRaises(HTTPException):
            _qwen_payload({"data": base})
        base[0] = "hello"
        base[4] = [{"role": "system", "content": "override"}]
        with self.assertRaises(HTTPException):
            _qwen_payload({"data": base})

    def test_rejects_out_of_range_sampling_values(self):
        for index, value in ((6, 3), (7, 2), (8, 1000)):
            data = ["hello", None, None, None, [], "system", 0.2, 0.8, 20]
            data[index] = value
            with self.assertRaises(HTTPException):
                _qwen_payload({"data": data})

    def test_new_frontend_and_legacy_route_are_both_served(self):
        client = TestClient(app)
        new_shell = client.get("/")
        legacy_shell = client.get("/classic")
        self.assertEqual(new_shell.status_code, 200)
        self.assertEqual(legacy_shell.status_code, 200)
        self.assertIn("58.65.6-windows12-embedded-system-prompt", legacy_shell.text)
        built_home = Path(__file__).resolve().parent.parent / "web" / "build" / "index.html"
        if built_home.is_file():
            self.assertIn('src="/classic"', new_shell.text)
            next_chat = client.get("/next")
            self.assertEqual(next_chat.status_code, 200)
            self.assertIn("Genisi 4 Atlas", next_chat.text)
        else:
            self.assertIn("58.65.6-windows12-embedded-system-prompt", new_shell.text)
        self.assertEqual(new_shell.headers.get("x-content-type-options"), "nosniff")


if __name__ == "__main__":
    unittest.main()
