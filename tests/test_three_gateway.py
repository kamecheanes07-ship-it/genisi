import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient
import app.main as main


class ThreeGatewayRemovalTests(unittest.TestCase):
    def test_legacy_external_3d_gateway_is_removed(self):
        with patch.dict('os.environ', {'ENVIRONMENT': 'development', 'SESSION_SECRET': 'test-session-secret-that-is-at-least-32-chars'}), patch.object(main, "initialize_genisi_auth", return_value=None):
            with TestClient(main.app) as client:
                response = client.post('/api/models/3d/generate', json={'prompt': 'cube'})
        self.assertIn(response.status_code, (404, 405))

    def test_atlas_tool_remains_the_only_3d_generation_path(self):
        route_paths = {getattr(route, 'path', None) for route in main.app.routes}
        self.assertNotIn('/api/models/3d/generate', route_paths)


if __name__ == '__main__':
    unittest.main()
