"""Zero-key high-scale Deep Research engine (dozens to 100+ websites with live SSE streaming)."""

from __future__ import annotations

import asyncio
import html as html_lib
import json
import re
import time
import urllib.parse
import uuid
import xml.etree.ElementTree as ET
from typing import Any, AsyncIterator

import httpx
from bs4 import BeautifulSoup
from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/research", tags=["research"])

_RESEARCH_STORE: dict[str, dict[str, Any]] = {}
_MAX_CACHE = 40
_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
)


class ResearchRequest(BaseModel):
    query: str = Field(..., min_length=2)
    max_sources: int = Field(default=60, ge=6, le=120)
    lang: str = Field(default="auto")


class ReportRequest(BaseModel):
    research_id: str | None = None
    query: str | None = None
    title: str | None = None


def _is_arabic(text: str) -> bool:
    return bool(re.search(r"[\u0600-\u06FF]", text or ""))


def _domain_of(url: str) -> str:
    try:
        host = urllib.parse.urlparse(url).netloc.lower()
        return host[4:] if host.startswith("www.") else host
    except Exception:
        return ""


def _expand_queries(query: str, is_ar: bool, max_queries: int = 10) -> list[str]:
    q = query.strip()
    if is_ar:
        pool = [
            q,
            f"{q} أحدث أخبار",
            f"{q} تحليل شامل",
            f"{q} إحصائيات بيانات",
            f"{q} أبحاث دراسات",
            f"{q} مقارنة مميزات عيوب",
            f"{q} مستقبل توقعات",
            f"{q} overview analysis",
            f"{q} latest research data",
            f"{q} statistics report",
        ]
    else:
        pool = [
            q,
            f"{q} latest news",
            f"{q} in-depth analysis",
            f"{q} research study paper",
            f"{q} statistics data 2025 2026",
            f"{q} expert review comparison",
            f"{q} pros cons challenges",
            f"{q} technical overview guide",
            f"{q} market trends forecast",
            f"{q} official documentation report",
        ]
    return pool[:max_queries]


async def _google_news_rss(client: httpx.AsyncClient, query: str, is_ar: bool, limit: int = 15) -> list[dict[str, str]]:
    hl, gl, ceid = ("ar", "DZ", "DZ:ar") if is_ar else ("en-US", "US", "US:en")
    url = f"https://news.google.com/rss/search?q={urllib.parse.quote(query)}&hl={hl}&gl={gl}&ceid={ceid}"
    out: list[dict[str, str]] = []
    try:
        r = await client.get(url, headers={"User-Agent": _UA}, timeout=7.0)
        if r.status_code != 200:
            return out
        root = ET.fromstring(r.text)
        for item in root.findall(".//item")[:limit]:
            title = (item.findtext("title") or "").strip()
            link = (item.findtext("link") or "").strip()
            pub = (item.findtext("pubDate") or "").strip()
            desc_raw = item.findtext("description") or ""
            desc = re.sub(r"<[^>]+>", " ", html_lib.unescape(desc_raw))
            desc = re.sub(r"\s+", " ", desc).strip()
            if title and link:
                out.append({
                    "title": title,
                    "url": link,
                    "snippet": desc[:340],
                    "published": pub,
                    "engine": "google-news-rss",
                    "domain": _domain_of(link),
                })
    except Exception:
        pass
    return out


async def _bing_rss_search(client: httpx.AsyncClient, query: str, limit: int = 15) -> list[dict[str, str]]:
    url = f"https://www.bing.com/search?q={urllib.parse.quote(query)}&format=rss"
    out: list[dict[str, str]] = []
    try:
        r = await client.get(url, headers={"User-Agent": _UA}, timeout=7.0)
        if r.status_code != 200:
            return out
        root = ET.fromstring(r.text)
        for item in root.findall(".//item")[:limit]:
            title = (item.findtext("title") or "").strip()
            link = (item.findtext("link") or "").strip()
            pub = (item.findtext("pubDate") or "").strip()
            desc = re.sub(r"<[^>]+>", " ", html_lib.unescape(item.findtext("description") or ""))
            desc = re.sub(r"\s+", " ", desc).strip()
            if title and link.startswith("http"):
                out.append({
                    "title": title,
                    "url": link,
                    "snippet": desc[:340],
                    "published": pub,
                    "engine": "bing-rss",
                    "domain": _domain_of(link),
                })
    except Exception:
        pass
    return out


async def _ddg_html_search(client: httpx.AsyncClient, query: str, limit: int = 15) -> list[dict[str, str]]:
    url = f"https://html.duckduckgo.com/html/?q={urllib.parse.quote(query)}"
    out: list[dict[str, str]] = []
    try:
        r = await client.get(url, headers={"User-Agent": _UA}, timeout=7.0)
        if r.status_code != 200:
            return out
        soup = BeautifulSoup(r.text, "html.parser")
        for res in soup.select(".result")[:limit]:
            a = res.select_one("a.result__a")
            sn = res.select_one(".result__snippet")
            if not a:
                continue
            href = a.get("href") or ""
            if "uddg=" in href:
                qs = urllib.parse.parse_qs(urllib.parse.urlparse(href).query)
                href = qs.get("uddg", [href])[0]
            title = a.get_text(" ", strip=True)
            snippet = sn.get_text(" ", strip=True) if sn else ""
            if title and href.startswith("http"):
                out.append({
                    "title": title,
                    "url": href,
                    "snippet": snippet[:340],
                    "published": "",
                    "engine": "duckduckgo",
                    "domain": _domain_of(href),
                })
    except Exception:
        pass
    return out


async def _wikipedia_search(client: httpx.AsyncClient, query: str, is_ar: bool, limit: int = 10) -> list[dict[str, str]]:
    host = "ar.wikipedia.org" if is_ar else "en.wikipedia.org"
    url = f"https://{host}/w/api.php?action=query&list=search&srsearch={urllib.parse.quote(query)}&srlimit={limit}&format=json&utf8=1"
    out: list[dict[str, str]] = []
    try:
        r = await client.get(url, headers={"User-Agent": "GenisiResearch/2.0"}, timeout=6.5)
        if r.status_code != 200:
            return out
        data = r.json()
        for it in data.get("query", {}).get("search", [])[:limit]:
            title = it.get("title", "")
            if not title:
                continue
            page_url = f"https://{host}/wiki/{urllib.parse.quote(title.replace(' ', '_'))}"
            snippet = re.sub(r"<[^>]+>", " ", html_lib.unescape(it.get("snippet", "")))
            out.append({
                "title": title,
                "url": page_url,
                "snippet": re.sub(r"\s+", " ", snippet).strip()[:340],
                "published": it.get("timestamp", ""),
                "engine": "wikipedia",
                "domain": host,
            })
    except Exception:
        pass
    return out


async def _hn_algolia_search(client: httpx.AsyncClient, query: str, limit: int = 12) -> list[dict[str, str]]:
    url = f"https://hn.algolia.com/api/v1/search?query={urllib.parse.quote(query)}&hitsPerPage={limit}"
    out: list[dict[str, str]] = []
    try:
        r = await client.get(url, headers={"User-Agent": _UA}, timeout=6.0)
        if r.status_code != 200:
            return out
        for hit in r.json().get("hits", [])[:limit]:
            link = hit.get("url") or f"https://news.ycombinator.com/item?id={hit.get('objectID')}"
            title = (hit.get("title") or hit.get("story_title") or "").strip()
            if title and link.startswith("http"):
                out.append({
                    "title": title,
                    "url": link,
                    "snippet": f"Hacker News discussion ({hit.get('points') or 0} pts, {hit.get('num_comments') or 0} comments).",
                    "published": str(hit.get("created_at") or ""),
                    "engine": "hackernews",
                    "domain": _domain_of(link),
                })
    except Exception:
        pass
    return out


async def _openalex_search(client: httpx.AsyncClient, query: str, limit: int = 10) -> list[dict[str, str]]:
    url = f"https://api.openalex.org/works?search={urllib.parse.quote(query)}&per-page={limit}"
    out: list[dict[str, str]] = []
    try:
        r = await client.get(url, headers={"User-Agent": "GenisiResearch/2.0 (mailto:research@genisi.ai)"}, timeout=6.5)
        if r.status_code != 200:
            return out
        for w in r.json().get("results", [])[:limit]:
            title = (w.get("title") or "").strip()
            doi = w.get("doi") or ""
            link = doi or (w.get("primary_location") or {}).get("landing_page_url") or w.get("id") or ""
            if title and link.startswith("http"):
                year = w.get("publication_year") or ""
                cites = w.get("cited_by_count") or 0
                out.append({
                    "title": title,
                    "url": link,
                    "snippet": f"Academic paper ({year}, cited by {cites}).",
                    "published": str(year),
                    "engine": "openalex",
                    "domain": _domain_of(link),
                })
    except Exception:
        pass
    return out


async def _fetch_page_excerpt(
    client: httpx.AsyncClient,
    src: dict[str, str],
    sem: asyncio.Semaphore,
    max_chars: int = 900,
) -> dict[str, str]:
    url = src.get("url", "")
    if not url or "news.google.com/rss/articles" in url:
        return {**src, "content": src.get("snippet", "")}
    async with sem:
        try:
            r = await client.get(url, headers={"User-Agent": _UA}, follow_redirects=True, timeout=4.5)
            ctype = r.headers.get("content-type", "")
            if r.status_code != 200 or "html" not in ctype.lower():
                return {**src, "content": src.get("snippet", "")}
            soup = BeautifulSoup(r.text[:160000], "html.parser")
            for tag in soup(["script", "style", "noscript", "header", "footer", "nav", "aside"]):
                tag.decompose()
            text = " ".join(p.get_text(" ", strip=True) for p in soup.find_all(["p", "h1", "h2", "h3", "li"]))
            text = re.sub(r"\s+", " ", text).strip()
            return {**src, "content": text[:max_chars] if text else src.get("snippet", "")}
        except Exception:
            return {**src, "content": src.get("snippet", "")}


def _dedupe(items: list[dict[str, str]], limit: int) -> list[dict[str, str]]:
    seen: set[str] = set()
    out: list[dict[str, str]] = []
    for it in items:
        raw_url = it.get("url", "").split("#")[0].rstrip("/")
        key = raw_url.lower()
        if not key or key in seen:
            continue
        seen.add(key)
        if not it.get("domain"):
            it["domain"] = _domain_of(raw_url)
        out.append(it)
        if len(out) >= limit:
            break
    return out


def _format_context(query: str, sources: list[dict[str, Any]], max_sources_in_ctx: int = 45) -> str:
    parts = [
        f"# Deep Research Context ({len(sources)} websites scanned): {query}",
        "",
    ]
    for i, s in enumerate(sources[:max_sources_in_ctx], start=1):
        body = (s.get("content") or s.get("snippet") or "").strip()
        parts.append(f"[{i}] {s.get('title', 'Source')} ({s.get('domain') or s.get('engine', '')})")
        parts.append(f"URL: {s.get('url', '')}")
        if s.get("published"):
            parts.append(f"Date: {s['published']}")
        if body:
            parts.append(body[:550])
        parts.append("")
    return "\n".join(parts).strip()


def _store_session(entry: dict[str, Any]) -> None:
    if len(_RESEARCH_STORE) >= _MAX_CACHE:
        oldest = min(_RESEARCH_STORE.items(), key=lambda kv: kv[1].get("created_at", 0))[0]
        _RESEARCH_STORE.pop(oldest, None)
    _RESEARCH_STORE[entry["research_id"]] = entry


def _sse(event: dict[str, Any]) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False)}\n\n"


@router.get("/status")
def research_status() -> dict[str, Any]:
    return {
        "ok": True,
        "engine": "genisi-deep-research-v2",
        "mode": "multi-engine-parallel",
        "max_sources": 120,
        "cached_sessions": len(_RESEARCH_STORE),
    }


@router.post("/quick")
async def quick_research(req: ResearchRequest) -> dict[str, Any]:
    is_ar = _is_arabic(req.query) if req.lang == "auto" else req.lang.startswith("ar")
    async with httpx.AsyncClient(follow_redirects=True, timeout=8.0) as client:
        batches = await asyncio.gather(
            _ddg_html_search(client, req.query, limit=12),
            _google_news_rss(client, req.query, is_ar, limit=12),
            _bing_rss_search(client, req.query, limit=12),
            _wikipedia_search(client, req.query, is_ar, limit=6),
            return_exceptions=True,
        )
    merged: list[dict[str, str]] = []
    for b in batches:
        if isinstance(b, list):
            merged.extend(b)
    sources = _dedupe(merged, min(req.max_sources, 30))
    return {"ok": True, "query": req.query, "count": len(sources), "sources": sources}


@router.post("/deep")
async def deep_research(req: ResearchRequest) -> dict[str, Any]:
    is_ar = _is_arabic(req.query) if req.lang == "auto" else req.lang.startswith("ar")
    queries = _expand_queries(req.query, is_ar, max_queries=10)
    limit = min(max(req.max_sources, 20), 120)

    async with httpx.AsyncClient(follow_redirects=True, timeout=10.0) as client:
        search_tasks = []
        for q in queries:
            search_tasks.append(_ddg_html_search(client, q, limit=15))
            search_tasks.append(_bing_rss_search(client, q, limit=15))
            search_tasks.append(_google_news_rss(client, q, is_ar, limit=12))
        search_tasks.append(_wikipedia_search(client, req.query, is_ar, limit=10))
        search_tasks.append(_hn_algolia_search(client, req.query, limit=12))
        search_tasks.append(_openalex_search(client, req.query, limit=12))
        if is_ar:
            search_tasks.append(_wikipedia_search(client, req.query, False, limit=8))

        batches = await asyncio.gather(*search_tasks, return_exceptions=True)
        merged: list[dict[str, str]] = []
        for b in batches:
            if isinstance(b, list):
                merged.extend(b)

        candidates = _dedupe(merged, limit)
        sem = asyncio.Semaphore(16)
        enriched = await asyncio.gather(
            *[_fetch_page_excerpt(client, s, sem, max_chars=800) for s in candidates],
            return_exceptions=True,
        )
        sources = [e for e in enriched if isinstance(e, dict)]

    research_id = uuid.uuid4().hex[:12]
    domains = sorted({s.get("domain", "") for s in sources if s.get("domain")})
    entry = {
        "research_id": research_id,
        "query": req.query,
        "queries_used": queries,
        "sources": sources,
        "domains_count": len(domains),
        "context": _format_context(req.query, sources),
        "created_at": time.time(),
    }
    _store_session(entry)
    return {
        "ok": True,
        "research_id": research_id,
        "query": req.query,
        "queries_used": queries,
        "total_discovered": len(merged),
        "count": len(sources),
        "domains_count": len(domains),
        "sources": sources,
        "context": entry["context"],
    }


@router.post("/deep/stream")
async def deep_research_stream(req: ResearchRequest) -> StreamingResponse:
    """Stream live multi-engine Deep Research progress across dozens to 100+ websites."""

    async def gen() -> AsyncIterator[str]:
        is_ar = _is_arabic(req.query) if req.lang == "auto" else req.lang.startswith("ar")
        queries = _expand_queries(req.query, is_ar, max_queries=10)
        limit = min(max(req.max_sources, 30), 120)

        yield _sse({
            "stage": "expanding",
            "message": f"Expanding into {len(queries)} search angles across 6 engines...",
            "queries": queries,
        })

        merged: list[dict[str, str]] = []
        async with httpx.AsyncClient(follow_redirects=True, timeout=10.0) as client:
            tasks = []
            for q in queries:
                tasks.append(_ddg_html_search(client, q, limit=15))
                tasks.append(_bing_rss_search(client, q, limit=15))
                tasks.append(_google_news_rss(client, q, is_ar, limit=12))
            tasks.append(_wikipedia_search(client, req.query, is_ar, limit=10))
            tasks.append(_hn_algolia_search(client, req.query, limit=12))
            tasks.append(_openalex_search(client, req.query, limit=12))
            if is_ar:
                tasks.append(_wikipedia_search(client, req.query, False, limit=8))

            completed = 0
            total_tasks = len(tasks)
            for coro in asyncio.as_completed(tasks):
                try:
                    batch = await coro
                    if isinstance(batch, list):
                        merged.extend(batch)
                except Exception:
                    pass
                completed += 1
                if completed % 4 == 0 or completed == total_tasks:
                    unique_so_far = _dedupe(merged, limit)
                    domains = sorted({s.get("domain", "") for s in unique_so_far if s.get("domain")})
                    yield _sse({
                        "stage": "searching",
                        "progress": int((completed / total_tasks) * 50),
                        "discovered": len(unique_so_far),
                        "domains_count": len(domains),
                        "sample_domains": domains[:10],
                        "message": f"Discovered {len(unique_so_far)} pages across {len(domains)} websites...",
                    })

            candidates = _dedupe(merged, limit)
            sem = asyncio.Semaphore(16)
            read_tasks = [_fetch_page_excerpt(client, s, sem, max_chars=800) for s in candidates]
            sources: list[dict[str, Any]] = []
            total_cand = max(len(candidates), 1)
            for i, coro in enumerate(asyncio.as_completed(read_tasks), start=1):
                try:
                    item = await coro
                    if isinstance(item, dict):
                        sources.append(item)
                except Exception:
                    pass
                if i % 6 == 0 or i == total_cand:
                    yield _sse({
                        "stage": "reading",
                        "progress": 50 + int((i / total_cand) * 45),
                        "read": len(sources),
                        "total": len(candidates),
                        "message": f"Reading {len(sources)} / {len(candidates)} websites...",
                    })

        domains = sorted({s.get("domain", "") for s in sources if s.get("domain")})
        research_id = uuid.uuid4().hex[:12]
        context = _format_context(req.query, sources)
        entry = {
            "research_id": research_id,
            "query": req.query,
            "queries_used": queries,
            "sources": sources,
            "domains_count": len(domains),
            "context": context,
            "created_at": time.time(),
        }
        _store_session(entry)

        yield _sse({
            "stage": "done",
            "progress": 100,
            "research_id": research_id,
            "query": req.query,
            "total_discovered": len(merged),
            "count": len(sources),
            "domains_count": len(domains),
            "sources": [{"title": s.get("title", ""), "url": s.get("url", ""), "domain": s.get("domain", ""), "engine": s.get("engine", "")} for s in sources],
            "context": context,
            "message": f"Analyzed {len(sources)} pages across {len(domains)} websites.",
        })

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/{research_id}/sources")
def get_research_sources(research_id: str) -> dict[str, Any]:
    entry = _RESEARCH_STORE.get(research_id)
    if not entry:
        raise HTTPException(404, "Research session not found")
    return {"ok": True, "research_id": research_id, "sources": entry["sources"], "domains_count": entry.get("domains_count", 0)}


@router.get("/{research_id}/context")
def get_research_context(research_id: str) -> dict[str, Any]:
    entry = _RESEARCH_STORE.get(research_id)
    if not entry:
        raise HTTPException(404, "Research session not found")
    return {"ok": True, "research_id": research_id, "context": entry["context"]}


@router.post("/write-report")
async def write_research_report(req: ReportRequest) -> dict[str, Any]:
    entry = _RESEARCH_STORE.get(req.research_id) if req.research_id else None
    if not entry and req.query:
        res = await deep_research(ResearchRequest(query=req.query, max_sources=60))
        entry = _RESEARCH_STORE.get(res["research_id"])
    if not entry:
        raise HTTPException(400, "Provide a valid research_id or query")
    title = req.title or entry["query"]
    lines = [f"# {title}", "", f"Sources analyzed: **{len(entry['sources'])}** across **{entry.get('domains_count', 0)}** websites.", "", "## Key Sources"]
    for i, s in enumerate(entry["sources"][:40], start=1):
        lines.append(f"{i}. [{s.get('title', 'Source')}]({s.get('url', '')}) — {s.get('domain', '')}")
    return {
        "ok": True,
        "research_id": entry["research_id"],
        "report_markdown": "\n".join(lines),
        "sources_count": len(entry["sources"]),
        "domains_count": entry.get("domains_count", 0),
    }
