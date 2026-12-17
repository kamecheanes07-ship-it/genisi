import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

import app.main as main


class WebSearchParserTests(unittest.TestCase):
    def test_duckduckgo_parser_accepts_attribute_order_and_redirect_links(self):
        html = '''
        <a href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fnews" rel="nofollow" class="result__a">خبر &amp; جديد</a>
        <a class="result__snippet">تفاصيل الخبر</a>
        '''
        results = main._parse_ddg_html(html)
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["url"], "https://example.org/news")
        self.assertEqual(results[0]["title"], "خبر & جديد")
        self.assertEqual(results[0]["snippet"], "تفاصيل الخبر")

    def test_bing_rss_parser_reads_search_results(self):
        rss = '''<?xml version="1.0"?><rss><channel><item>
        <title>Algeria qualify &amp; advance</title><link>https://example.org/sport</link>
        <description>Latest team news</description></item></channel></rss>'''
        results = main._parse_bing_rss(rss)
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0]["title"], "Algeria qualify & advance")
        self.assertEqual(results[0]["url"], "https://example.org/sport")

    def test_search_falls_back_to_bing_rss_when_duckduckgo_markup_is_empty(self):
        requests = []
        rss = '''<rss><channel><item><title>Algeria national team news</title>
        <link>https://example.org/algeria</link><description>Team update</description></item></channel></rss>'''

        class FakeClient:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url, **kwargs):
                requests.append(url)
                if "html.duckduckgo.com" in url:
                    return httpx.Response(200, text="captcha / no result markup")
                if "lite.duckduckgo.com" in url:
                    return httpx.Response(503, text="unavailable")
                return httpx.Response(200, text=rss)

        with patch.dict('os.environ', {'ENVIRONMENT': 'development', 'SESSION_SECRET': 'test-session-secret-that-is-at-least-32-chars'}), patch.object(main, "_rate_limit"), patch.object(main, "initialize_genisi_auth", return_value=None), patch.object(main.httpx, "AsyncClient", side_effect=lambda **kwargs: FakeClient()):
            with TestClient(main.app) as client:
                response = client.post("/api/tools/web-search", json={"query": "أخبار المنتخب الجزائري 2026"})

        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(body["provider"], "www.bing.com")
        self.assertEqual(body["results"][0]["url"], "https://example.org/algeria")
        self.assertEqual(len(requests), 3)


if __name__ == "__main__":
    unittest.main()
