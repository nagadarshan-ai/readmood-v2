"""Google Books API — gap filling by ISBN only (descriptions, page counts).

Runs inside the daily quota. Keeps only the fields listed in KEEP; everything
else in the response is discarded. Gap filling is invoked by `enrich`
(milestone 4) for editions that still lack a description or page count.
"""

from __future__ import annotations

import os
from typing import Any

from pipeline import net

SOURCE = "googlebooks"
BASE = "https://www.googleapis.com/books/v1/volumes"
KEEP = ("id", "pageCount", "description", "language", "publishedDate")


class GoogleBooks:
    def __init__(self, daily_quota: int = 1000) -> None:
        self.key = os.environ.get("GOOGLE_BOOKS_KEY")
        self.http = net.Polite(SOURCE, per_sec=1.0)
        self.remaining = daily_quota

    async def by_isbn(self, isbn13: str) -> dict[str, Any] | None:
        if self.remaining <= 0:
            return None
        params = {"q": f"isbn:{isbn13}", "maxResults": "1", "projection": "lite"}
        if self.key:
            params["key"] = self.key
        before = self.http.fetches
        data = await self.http.get_json(BASE, params=params)
        self.remaining -= self.http.fetches - before
        items = (data or {}).get("items") or []
        if not items:
            return None
        info = items[0].get("volumeInfo", {})
        kept = {k: info.get(k) for k in KEEP if k in info}
        kept["id"] = items[0].get("id")
        return kept

    async def close(self) -> None:
        await self.http.client.aclose()
