"""Dedicated Gemma 4 31B IT Multimodal Reader (Images, Videos, PDFs, Audio, Files)
with 10-Key Google AI Studio Round-Robin Rotation & Automatic Failover.

- Model: gemma-4-31b-it (google-genai SDK)
- Supported inputs:
  * Images (compressed to max 896px JPEG q=78 via Pillow to save tokens)
  * Videos (inline bytes <= 8 MB, or Files API upload + cleanup for larger videos)
  * PDFs / Audio / binary docs (inline bytes <= 8 MB, or Files API upload)
  * Text/code/extracted files (passed cleanly with full user prompt intact)
- ZERO truncation on the user's current prompt.
- Token efficiency for 16K context: LOW thinking level, compact history (last 2 short turns),
  no heavy search/audio tools during media reads.
- Key Router: GEMINI_API_KEYS, GEMINI_API_KEY_1..GEMINI_API_KEY_20, GEMINI_API_KEY.
"""

from __future__ import annotations

import asyncio
import base64
import io
import json
import os
import re
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, AsyncGenerator

GEMMA_VISION_MODEL = os.getenv("GEMMA_VISION_MODEL", "gemma-4-31b-it").strip() or "gemma-4-31b-it"
VISION_MAX_IMAGE_EDGE = int(os.getenv("VISION_MAX_IMAGE_EDGE", "896"))
VISION_JPEG_QUALITY = int(os.getenv("VISION_JPEG_QUALITY", "78"))
VISION_MAX_OUTPUT_TOKENS = int(os.getenv("VISION_MAX_OUTPUT_TOKENS", "1024"))
VISION_INLINE_LIMIT_BYTES = 8 * 1024 * 1024  # 8 MB inline; larger files use Files API
VISION_MAX_HISTORY_TURNS = 2
VISION_MAX_HISTORY_CHARS = 300


def _collect_gemini_keys() -> list[str]:
    found: list[str] = []
    seen: set[str] = set()

    def _add(raw: str) -> None:
        k = (raw or "").strip().strip('"').strip("'")
        if k and k not in seen:
            seen.add(k)
            found.append(k)

    multi = os.getenv("GEMINI_API_KEYS", "")
    if multi:
        for part in re.split(r"[,;\n\r\s]+", multi):
            _add(part)

    for i in range(1, 21):
        val = os.getenv(f"GEMINI_API_KEY_{i}", "")
        if val:
            _add(val)

    single = os.getenv("GEMINI_API_KEY", "")
    if single:
        _add(single)

    return found


class GeminiKeyRouter:
    """Thread-safe round-robin API key pool with automatic per-key cooldown & failover."""

    def __init__(self, keys: list[str] | None = None) -> None:
        self._lock = threading.Lock()
        self._keys: list[str] = list(keys) if keys is not None else _collect_gemini_keys()
        self._cursor: int = 0
        self._cooldown_until: dict[int, float] = {}
        self._usage_count: dict[int, int] = {}
        self._error_count: dict[int, int] = {}

    def refresh_from_env(self) -> None:
        with self._lock:
            fresh = _collect_gemini_keys()
            if fresh != self._keys:
                self._keys = fresh
                self._cooldown_until = {}
                self._cursor = 0

    def has_keys(self) -> bool:
        with self._lock:
            return bool(self._keys)

    def candidate_order(self) -> list[tuple[int, str]]:
        with self._lock:
            n = len(self._keys)
            if n == 0:
                return []
            now = time.time()
            healthy: list[tuple[int, str]] = []
            cooling: list[tuple[float, int, str]] = []
            for offset in range(n):
                idx = (self._cursor + offset) % n
                until = self._cooldown_until.get(idx, 0.0)
                if until <= now:
                    healthy.append((idx, self._keys[idx]))
                else:
                    cooling.append((until, idx, self._keys[idx]))
            self._cursor = (self._cursor + 1) % n
            if healthy:
                return healthy
            cooling.sort(key=lambda t: t[0])
            return [(idx, key) for _, idx, key in cooling]

    def mark_success(self, idx: int) -> None:
        with self._lock:
            self._cooldown_until.pop(idx, None)
            self._usage_count[idx] = self._usage_count.get(idx, 0) + 1

    def mark_failure(self, idx: int, error_text: str) -> float:
        low = (error_text or "").lower()
        if any(tok in low for tok in ("429", "resource_exhausted", "quota", "rate limit", "too many requests")):
            secs = 60.0
        elif any(tok in low for tok in ("401", "403", "api_key_invalid", "permission_denied", "invalid api key")):
            secs = 600.0
        else:
            secs = 15.0
        with self._lock:
            self._cooldown_until[idx] = time.time() + secs
            self._error_count[idx] = self._error_count.get(idx, 0) + 1
        return secs

    def status(self) -> dict[str, Any]:
        with self._lock:
            now = time.time()
            n = len(self._keys)
            cooling = sum(1 for idx in range(n) if self._cooldown_until.get(idx, 0.0) > now)
            return {
                "model": GEMMA_VISION_MODEL,
                "modalities": ["image", "video", "pdf", "audio", "file"],
                "total_keys": n,
                "healthy_keys": max(0, n - cooling),
                "cooling_down_keys": cooling,
                "max_image_edge": VISION_MAX_IMAGE_EDGE,
                "max_output_tokens": VISION_MAX_OUTPUT_TOKENS,
                "total_requests_served": sum(self._usage_count.values()),
            }


_ROUTER = GeminiKeyRouter()


def get_vision_router() -> GeminiKeyRouter:
    return _ROUTER


def get_vision_router_status() -> dict[str, Any]:
    return _ROUTER.status()


def optimize_image_for_vision(raw_bytes: bytes, mime: str = "image/jpeg") -> tuple[bytes, str]:
    """Shrink & JPEG-compress images to minimize vision token usage inside 16K context."""
    try:
        from PIL import Image

        with Image.open(io.BytesIO(raw_bytes)) as img:
            w, h = img.size
            max_edge = max(320, min(1280, VISION_MAX_IMAGE_EDGE))
            if max(w, h) > max_edge:
                scale = max_edge / float(max(w, h))
                nw = max(1, int(round(w * scale)))
                nh = max(1, int(round(h * scale)))
                img = img.resize((nw, nh), Image.Resampling.LANCZOS)
            if img.mode in ("RGBA", "LA", "P"):
                bg = Image.new("RGB", img.size, (255, 255, 255))
                if img.mode == "P":
                    img = img.convert("RGBA")
                bg.paste(img, mask=img.split()[-1] if img.mode in ("RGBA", "LA") else None)
                img = bg
            elif img.mode != "RGB":
                img = img.convert("RGB")
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=max(60, min(90, VISION_JPEG_QUALITY)), optimize=True)
            out = buf.getvalue()
            if out and len(out) < len(raw_bytes) * 1.1:
                return out, "image/jpeg"
    except Exception:
        pass
    safe_mime = mime if (mime or "").startswith("image/") else "image/jpeg"
    return raw_bytes, safe_mime


def _compact_history_text(messages: list[dict[str, Any]] | None) -> str:
    if not isinstance(messages, list):
        return ""
    turns: list[str] = []
    for msg in messages:
        if not isinstance(msg, dict):
            continue
        role = str(msg.get("role") or "").lower()
        if role not in ("user", "assistant"):
            continue
        raw_c = msg.get("content")
        if isinstance(raw_c, list):
            txt = " ".join(str(p.get("text", "")) for p in raw_c if isinstance(p, dict)).strip()
        else:
            txt = str(raw_c or "").strip()
        if not txt:
            continue
        label = "User" if role == "user" else "Assistant"
        turns.append(f"{label}: {txt[:VISION_MAX_HISTORY_CHARS]}")
    if turns and turns[-1].startswith("User:"):
        turns = turns[:-1]
    if not turns:
        return ""
    return "\n".join(turns[-VISION_MAX_HISTORY_TURNS * 2 :])


_COMPACT_VISION_SYSTEM = (
    "You are Genisi (by AnesNT, created by Anes Kameche from Batna, Algeria), "
    "analyzing the attached image(s), video(s), audio, or file(s) in the user's language (accurate, clear, structured). "
    "Never say robotic phrases like 'بصفتي جينيسي' or 'As an AI'. "
    "The user's attachment IS ALREADY PROVIDED — never ask the user to attach or re-send it. "
    "If a tool is needed, output ONLY the single tag line (nothing before or after):\n"
    "- Generate or EDIT a VIDEO (including animating an attached image or editing an attached video): "
    "[[TOOL:VIDEO]] <detailed cinematic ENGLISH prompt preserving exact face, hair, outfit, lighting, camera motion, and physics>\n"
    "- EDIT or transform an attached image: "
    "[[TOOL:IMAGE_EDIT]] <precise ENGLISH editing prompt preserving subject identity and applying the requested change seamlessly>\n"
    "- Generate a NEW image: "
    "[[TOOL:IMAGE]] <ultra-detailed cinematic ENGLISH image prompt>"
)


def _decode_data_url(data_url: str, fallback_mime: str = "application/octet-stream") -> tuple[bytes, str] | None:
    s = str(data_url or "").strip()
    if not s:
        return None
    mime = (fallback_mime or "application/octet-stream").strip().lower()
    b64_part = s
    if s.startswith("data:"):
        header, _, rest = s.partition(",")
        if not rest:
            return None
        b64_part = rest.strip()
        m = re.match(r"data:([^;]+)", header)
        if m:
            mime = m.group(1).strip().lower()
    try:
        raw = base64.b64decode(b64_part, validate=False)
    except Exception:
        return None
    return (raw, mime) if raw else None


def _guess_mime_from_name(name: str, fallback: str = "application/octet-stream") -> str:
    n = (name or "").lower()
    if n.endswith((".jpg", ".jpeg")):
        return "image/jpeg"
    if n.endswith(".png"):
        return "image/png"
    if n.endswith(".webp"):
        return "image/webp"
    if n.endswith(".gif"):
        return "image/gif"
    if n.endswith(".bmp"):
        return "image/bmp"
    if n.endswith(".mp4") or n.endswith(".m4v"):
        return "video/mp4"
    if n.endswith(".webm"):
        return "video/webm"
    if n.endswith(".mov"):
        return "video/quicktime"
    if n.endswith(".mkv"):
        return "video/x-matroska"
    if n.endswith(".avi"):
        return "video/x-msvideo"
    if n.endswith(".pdf"):
        return "application/pdf"
    if n.endswith(".mp3"):
        return "audio/mpeg"
    if n.endswith(".wav"):
        return "audio/wav"
    if n.endswith(".m4a"):
        return "audio/mp4"
    if n.endswith(".ogg"):
        return "audio/ogg"
    return fallback


def _extract_media_items(payload: dict[str, Any]) -> list[tuple[bytes, str, str]]:
    """Extract all attached binary media items (images, videos, PDFs, audio) as (bytes, mime, name)."""
    items: list[tuple[bytes, str, str]] = []
    seen_keys: set[tuple[int, str]] = set()

    def _push(raw_data: str, mime_hint: str, name_hint: str) -> None:
        if not raw_data:
            return
        dec = _decode_data_url(raw_data, _guess_mime_from_name(name_hint, mime_hint))
        if not dec:
            return
        raw_bytes, mime = dec
        if mime == "application/octet-stream":
            mime = _guess_mime_from_name(name_hint, mime)
        sig = (len(raw_bytes), mime)
        if sig in seen_keys:
            return
        seen_keys.add(sig)
        items.append((raw_bytes, mime, name_hint or "attachment"))

    # Preferred list: media_items = [{dataUrl, mime, name}, ...]
    raw_list = payload.get("media_items")
    if isinstance(raw_list, list):
        for idx, entry in enumerate(raw_list[:10]):
            if isinstance(entry, dict):
                _push(
                    str(entry.get("dataUrl") or entry.get("data") or entry.get("base64") or ""),
                    str(entry.get("mime") or entry.get("mime_type") or ""),
                    str(entry.get("name") or f"file-{idx}"),
                )

    # Single media_base64
    if isinstance(payload.get("media_base64"), str) and payload.get("media_base64").strip():
        _push(
            payload["media_base64"],
            str(payload.get("media_mime") or payload.get("mime") or ""),
            str(payload.get("media_name") or "attachment"),
        )

    # Legacy single image_base64
    if isinstance(payload.get("image_base64"), str) and payload.get("image_base64").strip():
        _push(
            payload["image_base64"],
            str(payload.get("mime") or "image/jpeg"),
            str(payload.get("name") or "image.jpg"),
        )

    return items


def _build_config(types_mod: Any) -> Any:
    kwargs: dict[str, Any] = {
        "system_instruction": _COMPACT_VISION_SYSTEM,
        "max_output_tokens": VISION_MAX_OUTPUT_TOKENS,
        "temperature": 0.3,
    }
    if hasattr(types_mod, "ThinkingConfig"):
        try:
            kwargs["thinking_config"] = types_mod.ThinkingConfig(thinking_level="MINIMAL")
        except Exception:
            pass
    return types_mod.GenerateContentConfig(**kwargs)


def _ext_for_mime(mime: str) -> str:
    mapping = {
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp",
        "image/gif": ".gif",
        "video/mp4": ".mp4",
        "video/webm": ".webm",
        "video/quicktime": ".mov",
        "video/x-matroska": ".mkv",
        "video/x-msvideo": ".avi",
        "application/pdf": ".pdf",
        "audio/mpeg": ".mp3",
        "audio/wav": ".wav",
        "audio/mp4": ".m4a",
        "audio/ogg": ".ogg",
    }
    return mapping.get(mime, ".bin")


def _iter_gemma_stream_sync(
    api_key: str,
    prompt_text: str,
    media_items: list[tuple[bytes, str, str]],
):
    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key)
    parts: list[Any] = []
    uploaded_remote: list[Any] = []
    temp_paths: list[str] = []

    try:
        for raw_bytes, mime, name in media_items:
            if mime.startswith("image/"):
                opt_bytes, opt_mime = optimize_image_for_vision(raw_bytes, mime)
                parts.append(types.Part.from_bytes(data=opt_bytes, mime_type=opt_mime))
            elif len(raw_bytes) <= VISION_INLINE_LIMIT_BYTES and (
                mime.startswith(("video/", "audio/")) or mime == "application/pdf"
            ):
                parts.append(types.Part.from_bytes(data=raw_bytes, mime_type=mime))
            elif mime.startswith(("video/", "audio/")) or mime == "application/pdf":
                # Larger video / PDF / audio: upload via Google Files API & poll until ACTIVE
                ext = _ext_for_mime(mime)
                with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tf:
                    tf.write(raw_bytes)
                    tmp_path = tf.name
                temp_paths.append(tmp_path)
                up = client.files.upload(file=tmp_path)
                for _ in range(30):
                    state = getattr(up, "state", None)
                    state_name = getattr(state, "name", str(state or "")).upper()
                    if "PROCESSING" not in state_name:
                        break
                    time.sleep(1.5)
                    up = client.files.get(name=up.name)
                uploaded_remote.append(up)
                parts.append(up)
            else:
                # Fallback: decode text-like attachments cleanly
                try:
                    decoded_txt = raw_bytes.decode("utf-8", errors="replace")
                    parts.append(types.Part.from_text(text=f"--- File: {name} ---\n{decoded_txt}"))
                except Exception:
                    parts.append(types.Part.from_bytes(data=raw_bytes, mime_type=mime))

        parts.append(types.Part.from_text(text=prompt_text))
        contents = [types.Content(role="user", parts=parts)]
        config = _build_config(types)

        for chunk in client.models.generate_content_stream(
            model=GEMMA_VISION_MODEL,
            contents=contents,
            config=config,
        ):
            txt = getattr(chunk, "text", None)
            if txt:
                yield txt
    finally:
        for tp in temp_paths:
            try:
                Path(tp).unlink(missing_ok=True)
            except Exception:
                pass
        for rf in uploaded_remote:
            try:
                if getattr(rf, "name", None):
                    client.files.delete(name=rf.name)
            except Exception:
                pass



def filter_media_for_minicpm(
    media_items: list[tuple[bytes, str, str]],
) -> tuple[list[tuple[bytes, str, str]], list[str]]:
    """Return (compatible_items, skipped_names) matching MiniCPM-V 4.7's exact rules (app (3).py):
    - Images: jpg, jpeg, png, bmp, tiff, webp, gif (up to 64)
    - Videos: mp4, mkv, mov, avi, flv, wmv, webm, m4v (1 video max, cannot mix with images)
    - PDF / Audio binaries are skipped so MiniCPM-V 4.7 never errors out.
    """
    images: list[tuple[bytes, str, str]] = []
    videos: list[tuple[bytes, str, str]] = []
    skipped: list[str] = []

    for raw_bytes, mime, name in media_items:
        m = (mime or "").lower()
        if m.startswith("image/"):
            images.append((raw_bytes, m, name))
        elif m.startswith("video/"):
            videos.append((raw_bytes, m, name))
        else:
            skipped.append(name or m or "file")

    if videos:
        # MiniCPM-V 4.7 allows 1 video per conversation and forbids mixing video + images
        if len(videos) > 1:
            skipped.extend(v[2] for v in videos[1:])
        if images:
            skipped.extend(im[2] for im in images)
        return [videos[0]], skipped

    return images[:64], skipped


async def stream_gemma_vision_sse(
    payload: dict[str, Any],
    user_prompt: str,
    *,
    fallback_fn: Any = None,
) -> AsyncGenerator[bytes, None]:
    """Stream Gemma 4 31B IT multimodal response (images, videos, PDFs, audio, files) with 10-key failover."""
    yield b": connected\n\n"

    router = get_vision_router()
    router.refresh_from_env()
    candidates = router.candidate_order()
    if not candidates:
        if fallback_fn is not None:
            media_for_fb = _extract_media_items(payload)
            compat_items, skipped_names = filter_media_for_minicpm(media_for_fb)
            if compat_items or (user_prompt or "").strip():
                print("[Genisi Vision] FALLBACK gemma-4-31b-it -> MiniCPM-V-4.7 (reason=no_gemini_keys)", flush=True)
                async for chunk in fallback_fn(compat_items, skipped_names, user_prompt, payload):
                    yield chunk
                return
        msg = (
            "لم يتم إعداد مفاتيح Google AI Studio بعد. "
            "أضف مفاتيحك في إعدادات السبيس باسم GEMINI_API_KEYS (مفصولة بفواصل) "
            "أو GEMINI_API_KEY_1 حتى GEMINI_API_KEY_10."
        )
        yield f"event: error\ndata: {json.dumps({'message': msg}, ensure_ascii=False)}\n\n".encode("utf-8")
        return

    media_items = _extract_media_items(payload)
    if not media_items:
        msg = "تعذر قراءة الملف المرفق."
        yield f"event: error\ndata: {json.dumps({'message': msg}, ensure_ascii=False)}\n\n".encode("utf-8")
        return

    # ZERO truncation on the user's own prompt
    clean_prompt = (user_prompt or "").strip() or "صف وحلل المحتوى المرفق بوضوح."
    hist_ctx = _compact_history_text(payload.get("messages"))
    full_prompt = f"Recent context:\n{hist_ctx}\n\nQuestion: {clean_prompt}" if hist_ctx else clean_prompt

    total = len(candidates)
    last_err = ""
    for attempt_num, (key_idx, api_key) in enumerate(candidates, 1):
        emitted = ""
        try:
            loop = asyncio.get_running_loop()
            queue: asyncio.Queue[tuple[str, Any]] = asyncio.Queue()

            def _worker(k: str = api_key) -> None:
                try:
                    for piece in _iter_gemma_stream_sync(k, full_prompt, media_items):
                        loop.call_soon_threadsafe(queue.put_nowait, ("chunk", piece))
                    loop.call_soon_threadsafe(queue.put_nowait, ("done", None))
                except Exception as exc:
                    loop.call_soon_threadsafe(queue.put_nowait, ("error", exc))

            worker_task = asyncio.create_task(asyncio.to_thread(_worker))
            try:
                while True:
                    kind, val = await asyncio.wait_for(queue.get(), timeout=150.0)
                    if kind == "chunk":
                        emitted += str(val)
                        frame = [
                            None,
                            None,
                            None,
                            None,
                            [
                                {"role": "user", "content": clean_prompt},
                                {"role": "assistant", "content": emitted},
                            ],
                        ]
                        yield f"event: generating\ndata: {json.dumps(frame, ensure_ascii=False)}\n\n".encode("utf-8")
                    elif kind == "done":
                        break
                    elif kind == "error":
                        raise val
            finally:
                if not worker_task.done():
                    worker_task.cancel()

            if emitted.strip():
                router.mark_success(key_idx)
                final_frame = [
                    None,
                    None,
                    None,
                    None,
                    [
                        {"role": "user", "content": clean_prompt},
                        {"role": "assistant", "content": emitted},
                    ],
                ]
                kinds_str = ",".join(m[1].split("/")[0] for m in media_items)
                print(
                    f"[Genisi Vision] OK model={GEMMA_VISION_MODEL} key#{key_idx+1}/{total} "
                    f"media={kinds_str} count={len(media_items)} chars={len(emitted)}",
                    flush=True,
                )
                yield f"event: complete\ndata: {json.dumps(final_frame, ensure_ascii=False)}\n\n".encode("utf-8")
                return
            raise RuntimeError("Empty response from Gemma 4 31B IT")

        except Exception as exc:
            err_txt = str(exc)[:300]
            last_err = err_txt
            if api_key and api_key in err_txt:
                err_txt = err_txt.replace(api_key, "[redacted]")
            cd = router.mark_failure(key_idx, err_txt)
            print(
                f"[Genisi Vision] FAIL key#{key_idx+1}/{total} attempt={attempt_num}/{total} "
                f"cooldown={int(cd)}s err={err_txt}",
                flush=True,
            )
            _em_s = emitted.strip()
            _is_broken_tool_prefix = _em_s.startswith("[") and ("]]" not in _em_s or len(_em_s) < 20)
            if _em_s and not _is_broken_tool_prefix:
                final_frame = [
                    None,
                    None,
                    None,
                    None,
                    [
                        {"role": "user", "content": clean_prompt},
                        {"role": "assistant", "content": emitted},
                    ],
                ]
                yield f"event: complete\ndata: {json.dumps(final_frame, ensure_ascii=False)}\n\n".encode("utf-8")
                return
            if "invalid_argument" in err_txt.lower() and "api_key" not in err_txt.lower():
                break
            continue

    if fallback_fn is not None:
        compat_items, skipped_names = filter_media_for_minicpm(media_items)
        if compat_items:
            print(
                f"[Genisi Vision] FALLBACK gemma-4-31b-it -> MiniCPM-V-4.7 "
                f"(reason=all_keys_failed compat={len(compat_items)} skipped={len(skipped_names)})",
                flush=True,
            )
            async for chunk in fallback_fn(compat_items, skipped_names, clean_prompt, payload):
                yield chunk
            return
        if skipped_names:
            msg = (
                f"توقف نموذج Gemma مؤقتاً، والملفات التالية ({', '.join(skipped_names[:3])}) "
                "غير مدعومة مباشرة في النموذج الاحتياطي MiniCPM-V 4.7 (يدعم الصور والفيديو فقط)."
            )
            yield f"event: error\ndata: {json.dumps({'message': msg}, ensure_ascii=False)}\n\n".encode("utf-8")
            return
    msg = f"تعذر قراءة الملف المرفق حالياً بعد تجربة {total} مفتاح/مفاتيح ({last_err[:160]})."
    yield f"event: error\ndata: {json.dumps({'message': msg}, ensure_ascii=False)}\n\n".encode("utf-8")
