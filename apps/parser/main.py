from __future__ import annotations

import os
import re
import statistics
from io import BytesIO
from typing import Literal

import fitz
import pdfplumber
from fastapi import FastAPI, File, HTTPException, UploadFile
from pydantic import BaseModel

MAX_PDF_PAGES = int(os.getenv("MAX_PDF_PAGES", "200"))
NUMBERED_HEADING_RE = re.compile(r"^(\d+(\.\d+)*\.?\s+|Article\s+\d+|Section\s+\d+)", re.IGNORECASE)

app = FastAPI(title="Document Layout & Table Parser", version="1.0.0")


class ParsedBlock(BaseModel):
    type: Literal["heading", "text", "table"]
    pageNumber: int
    content: str


class ExtractResponse(BaseModel):
    pageCount: int
    warnings: list[str]
    blocks: list[ParsedBlock]


def clean_cell(value: str | None) -> str:
    if value is None:
        return ""
    collapsed = re.sub(r"\s+", " ", value).strip()
    return collapsed.replace("|", "\\|")


def table_to_markdown(rows: list[list[str | None]]) -> str:
    cleaned_rows = [[clean_cell(cell) for cell in row] for row in rows]
    non_empty_rows = [row for row in cleaned_rows if any(cell != "" for cell in row)]
    if not non_empty_rows:
        return ""

    col_count = max(len(row) for row in non_empty_rows)
    if col_count == 0:
        return ""

    normalized = [row + [""] * (col_count - len(row)) for row in non_empty_rows]
    header = normalized[0]
    separator = ["---"] * col_count
    lines = [
        "| " + " | ".join(header) + " |",
        "| " + " | ".join(separator) + " |",
    ]
    for row in normalized[1:]:
        lines.append("| " + " | ".join(row) + " |")
    return "\n".join(lines)


def bbox_intersection_ratio(
    block_bbox: tuple[float, float, float, float],
    table_bbox: tuple[float, float, float, float],
) -> float:
    bx0, by0, bx1, by1 = block_bbox
    tx0, ty0, tx1, ty1 = table_bbox
    block_area = max(0.0, bx1 - bx0) * max(0.0, by1 - by0)
    if block_area <= 0.0:
        return 0.0

    ix0 = max(bx0, tx0)
    iy0 = max(by0, ty0)
    ix1 = min(bx1, tx1)
    iy1 = min(by1, ty1)
    inter_area = max(0.0, ix1 - ix0) * max(0.0, iy1 - iy0)
    return inter_area / block_area


def estimate_median_font_size(fitz_doc: fitz.Document) -> float:
    sizes: list[float] = []
    for page in fitz_doc:
        page_dict = page.get_text("dict")
        for block in page_dict.get("blocks", []):
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                for span in line.get("spans", []):
                    text = span.get("text", "").strip()
                    size = float(span.get("size", 0.0))
                    if text and size > 0:
                        sizes.append(size)
        if len(sizes) > 500:
            break
    return statistics.median(sizes) if sizes else 11.0


def extract_block_font_size(page_dict: dict, bbox: tuple[float, float, float, float]) -> float:
    bx0, by0, bx1, by1 = bbox
    sizes: list[float] = []
    for block in page_dict.get("blocks", []):
        if block.get("type") != 0:
            continue
        bb = block.get("bbox", (0, 0, 0, 0))
        if abs(bb[0] - bx0) < 2 and abs(bb[1] - by0) < 2:
            for line in block.get("lines", []):
                for span in line.get("spans", []):
                    if span.get("text", "").strip():
                        sizes.append(float(span.get("size", 0.0)))
    return max(sizes) if sizes else 0.0


def is_heading(text: str, font_size: float, median_size: float) -> bool:
    single_line = " ".join(text.splitlines()).strip()
    if not single_line or len(single_line) > 140:
        return False
    if font_size >= median_size * 1.18 and len(single_line.split()) <= 16:
        return True
    if NUMBERED_HEADING_RE.match(single_line) and len(single_line.split()) <= 14:
        return True
    return False


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/extract", response_model=ExtractResponse)
async def extract_pdf(file: UploadFile = File(...)) -> ExtractResponse:
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Empty file uploaded.")

    try:
        fitz_doc = fitz.open(stream=raw_bytes, filetype="pdf")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid PDF file: {exc}") from exc

    page_count = len(fitz_doc)
    if page_count == 0:
        fitz_doc.close()
        raise HTTPException(status_code=400, detail="PDF contains zero pages.")
    if page_count > MAX_PDF_PAGES:
        fitz_doc.close()
        raise HTTPException(
            status_code=400,
            detail=f"PDF has {page_count} pages, exceeding limit of {MAX_PDF_PAGES}.",
        )

    median_font_size = estimate_median_font_size(fitz_doc)
    blocks: list[ParsedBlock] = []
    scanned_pages: list[int] = []

    try:
        with pdfplumber.open(BytesIO(raw_bytes)) as plumber_doc:
            for page_idx in range(page_count):
                page_num = page_idx + 1
                fitz_page = fitz_doc[page_idx]
                plumber_page = plumber_doc.pages[page_idx]

                # 1. Detect structured tables and record bounding boxes
                table_items: list[tuple[float, float, str]] = []
                table_bboxes: list[tuple[float, float, float, float]] = []

                found_tables = plumber_page.find_tables()
                for tbl in found_tables:
                    rows = tbl.extract()
                    md = table_to_markdown(rows)
                    if not md:
                        continue
                    bbox = (
                        float(tbl.bbox[0]),
                        float(tbl.bbox[1]),
                        float(tbl.bbox[2]),
                        float(tbl.bbox[3]),
                    )
                    table_bboxes.append(bbox)
                    table_items.append((bbox[1], bbox[0], md))

                # 2. Extract prose/heading blocks while excluding table bounding boxes
                page_dict = fitz_page.get_text("dict")
                raw_text_blocks = fitz_page.get_text("blocks")
                ordered_items: list[tuple[float, float, Literal["heading", "text", "table"], str]] = []

                for top, left, md in table_items:
                    ordered_items.append((top, left, "table", md))

                char_count = sum(len(md) for _, _, md in table_items)

                for blk in raw_text_blocks:
                    # block tuple: (x0, y0, x1, y1, text, block_no, block_type)
                    if len(blk) < 7 or blk[6] != 0:
                        continue
                    bx0, by0, bx1, by1, raw_text = float(blk[0]), float(blk[1]), float(blk[2]), float(blk[3]), str(blk[4])
                    cleaned = raw_text.strip()
                    if not cleaned:
                        continue

                    if any(bbox_intersection_ratio((bx0, by0, bx1, by1), tbox) > 0.5 for tbox in table_bboxes):
                        continue

                    char_count += len(cleaned)
                    font_size = extract_block_font_size(page_dict, (bx0, by0, bx1, by1))
                    block_type: Literal["heading", "text"] = (
                        "heading" if is_heading(cleaned, font_size, median_font_size) else "text"
                    )
                    if block_type == "heading":
                        cleaned = " ".join(cleaned.splitlines()).strip()
                    ordered_items.append((by0, bx0, block_type, cleaned))

                if char_count < 30 and len(fitz_page.get_images(full=False)) > 0:
                    scanned_pages.append(page_num)

                ordered_items.sort(key=lambda item: (round(item[0], 1), round(item[1], 1)))
                for _, _, btype, content in ordered_items:
                    blocks.append(ParsedBlock(type=btype, pageNumber=page_num, content=content))
    finally:
        fitz_doc.close()

    warnings: list[str] = []
    if scanned_pages:
        pages_str = ", ".join(str(p) for p in scanned_pages[:15])
        suffix = "..." if len(scanned_pages) > 15 else ""
        warnings.append(
            f"Pages {pages_str}{suffix} appear to be scanned images with minimal selectable text."
        )

    return ExtractResponse(pageCount=page_count, warnings=warnings, blocks=blocks)
