"""Polite HTTP: identifying User-Agent, per-host rate limits, retries with
exponential backoff (honouring Retry-After), an on-disk response cache, and a
resumable multi-connection downloader for large dump files."""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import random
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

from pipeline import PIPELINE_VERSION, paths

RETRY_STATUS = {429, 500, 502, 503, 504}


def user_agent() -> str:
    contact = os.environ.get("OL_CONTACT_EMAIL")
    who = contact or "+https://github.com/nagadarshan-ai/ReadMood"
    return f"ReadMood/{PIPELINE_VERSION} ({who})"


class RateLimiter:
    """At most `per_sec` request starts per second (shared by all tasks)."""

    def __init__(self, per_sec: float) -> None:
        self.interval = 1.0 / per_sec
        self._next = 0.0
        self._lock = asyncio.Lock()

    async def wait(self) -> None:
        async with self._lock:
            now = time.monotonic()
            delay = self._next - now
            self._next = max(now, self._next) + self.interval
        if delay > 0:
            await asyncio.sleep(delay)


@dataclass
class Polite:
    """Cached, rate-limited JSON/text client for one service."""

    namespace: str
    per_sec: float = 1.0
    max_retries: int = 6
    timeout: float = 90.0

    def __post_init__(self) -> None:
        self.limiter = RateLimiter(self.per_sec)
        self.cache_dir = paths.ensure(paths.cache(self.namespace))
        self.client = httpx.AsyncClient(
            headers={"User-Agent": user_agent()},
            timeout=self.timeout,
            follow_redirects=True,
            http2=False,
        )
        self.hits = 0
        self.fetches = 0

    async def __aenter__(self) -> Polite:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.client.aclose()

    def _key(self, method: str, url: str, params: Any, data: Any) -> Path:
        blob = json.dumps([method, url, params, data], sort_keys=True, default=str)
        h = hashlib.sha256(blob.encode()).hexdigest()
        return self.cache_dir / h[:2] / f"{h}.json"

    async def request(
        self,
        method: str,
        url: str,
        *,
        params: dict[str, Any] | None = None,
        data: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
        cache: bool = True,
        ok_status: tuple[int, ...] = (200,),
        validate: Callable[[str], bool] | None = None,
    ) -> tuple[int, str]:
        """Return (status, body). Cached bodies are replayed without a request."""
        key = self._key(method, url, params, data)
        if cache and key.exists():
            self.hits += 1
            stored = json.loads(key.read_text(encoding="utf-8"))
            return int(stored["status"]), str(stored["body"])
        for attempt in range(self.max_retries + 1):
            await self.limiter.wait()
            try:
                r = await self.client.request(
                    method, url, params=params, data=data, headers=headers
                )
            except (httpx.TransportError, httpx.TimeoutException):
                if attempt == self.max_retries:
                    raise
                await asyncio.sleep(_backoff(attempt))
                continue
            if r.status_code in RETRY_STATUS and attempt < self.max_retries:
                retry_after = r.headers.get("Retry-After", "")
                wait = float(retry_after) if retry_after.isdigit() else _backoff(attempt)
                await asyncio.sleep(min(wait, 300))
                continue
            self.fetches += 1
            body = r.text
            if r.status_code == 200 and validate and not validate(body):
                # e.g. WDQS sends 200 + truncated JSON on timeout: never cache, retry
                if attempt < self.max_retries:
                    await asyncio.sleep(_backoff(attempt))
                    continue
                raise RuntimeError(f"invalid response body from {url} after retries")
            if cache and r.status_code in (*ok_status, 404):
                key.parent.mkdir(parents=True, exist_ok=True)
                tmp = key.with_suffix(".tmp")
                tmp.write_text(json.dumps({"status": r.status_code, "body": body}), "utf-8")
                tmp.replace(key)
            return r.status_code, body
        raise RuntimeError("unreachable")

    async def get_json(self, url: str, **kw: Any) -> Any:
        status, body = await self.request("GET", url, **kw)
        if status == 404:
            return None
        if status != 200:
            raise httpx.HTTPStatusError(f"{status} for {url}", request=None, response=None)  # type: ignore[arg-type]
        return json.loads(body)


def _backoff(attempt: int) -> float:
    return float(min(2**attempt, 120) + random.random())


# --------------------------------------------------------------------------- downloads


@dataclass(frozen=True)
class RemoteFile:
    url: str
    size: int
    md5: str | None = None
    mirrors: tuple[str, ...] = ()  # alternative hosts serving the same path


async def download(
    f: RemoteFile, dest: Path, *, connections: int = 8, chunk: int = 1 << 20
) -> Path:
    """Resumable segmented download. Parts live in <dest>.parts/ until the file
    is complete and its MD5 matches; then they are joined and removed."""
    if dest.exists() and dest.stat().st_size == f.size:
        return dest
    parts_dir = paths.ensure(dest.with_name(dest.name + ".parts"))
    # The segment layout is fixed at first start, so a resume with a different
    # `connections` value cannot misplace bytes.
    layout = parts_dir / "layout.json"
    if layout.exists():
        saved = json.loads(layout.read_text())
        if saved["size"] != f.size:
            raise RuntimeError(f"{dest.name}: remote size changed; delete {parts_dir}")
        connections = int(saved["connections"])
    elif any(parts_dir.iterdir()):
        connections = len(list(parts_dir.glob("[0-9][0-9][0-9]")))  # pre-layout runs
    layout.write_text(json.dumps({"size": f.size, "connections": connections}))
    seg = -(-f.size // connections)
    ranges = [(i, i * seg, min(f.size, (i + 1) * seg) - 1) for i in range(connections)]
    hosts = [f.url, *f.mirrors]
    progress = {"bytes": sum(_part_size(parts_dir, i) for i, _, _ in ranges)}
    started = time.monotonic()
    initial = progress["bytes"]

    async def fetch(i: int, start: int, end: int, client: httpx.AsyncClient) -> None:
        part = parts_dir / f"{i:03d}"
        for attempt in range(50):
            have = _part_size(parts_dir, i)
            if start + have > end:
                return
            url = hosts[(i + attempt) % len(hosts)]
            try:
                headers = {"Range": f"bytes={start + have}-{end}"}
                async with client.stream("GET", url, headers=headers) as r:
                    if r.status_code != 206:
                        raise httpx.HTTPError(f"expected 206, got {r.status_code}")
                    with part.open("ab") as out:
                        async for block in r.aiter_bytes(chunk):
                            out.write(block)
                            progress["bytes"] += len(block)
            except (httpx.HTTPError, httpx.StreamError):
                await asyncio.sleep(_backoff(min(attempt, 6)))
        raise RuntimeError(f"segment {i} of {dest.name} failed after 50 attempts")

    async def report() -> None:
        while True:
            await asyncio.sleep(60)
            done = progress["bytes"]
            rate = (done - initial) / max(1.0, time.monotonic() - started)
            eta = (f.size - done) / rate / 60 if rate else float("inf")
            print(
                f"  {dest.name}: {done / f.size:6.1%}  {rate / 1e6:5.2f} MB/s  eta {eta:6.1f} min",
                flush=True,
            )

    timeout = httpx.Timeout(60.0, read=120.0)
    async with httpx.AsyncClient(
        headers={"User-Agent": user_agent()}, timeout=timeout, follow_redirects=True
    ) as client:
        reporter = asyncio.create_task(report())
        try:
            await asyncio.gather(*(fetch(i, s, e, client) for i, s, e in ranges))
        finally:
            reporter.cancel()

    tmp = dest.with_name(dest.name + ".joining")
    md5 = hashlib.md5()
    with tmp.open("wb") as out:
        for i, _, _ in ranges:
            with (parts_dir / f"{i:03d}").open("rb") as src:
                while block := src.read(1 << 24):
                    md5.update(block)
                    out.write(block)
    if tmp.stat().st_size != f.size:
        raise RuntimeError(f"{dest.name}: size {tmp.stat().st_size} != {f.size}")
    if f.md5 and md5.hexdigest() != f.md5:
        tmp.unlink()
        for p in parts_dir.iterdir():
            p.unlink()
        raise RuntimeError(f"{dest.name}: md5 mismatch; parts discarded, re-run to retry")
    tmp.replace(dest)
    for p in parts_dir.iterdir():
        p.unlink()
    parts_dir.rmdir()
    return dest


def _part_size(parts_dir: Path, i: int) -> int:
    p = parts_dir / f"{i:03d}"
    return p.stat().st_size if p.exists() else 0
