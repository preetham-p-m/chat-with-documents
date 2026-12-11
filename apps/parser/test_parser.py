from io import BytesIO

import fitz
from fastapi.testclient import TestClient

from main import app

client = TestClient(app)


def make_table_pdf() -> bytes:
    doc = fitz.open()
    page = doc.new_page()

    # Title heading
    page.insert_text((50, 50), "1. Pricing Schedule", fontsize=16)
    page.insert_text((50, 80), "Below is the active enterprise pricing table.", fontsize=11)

    # Draw bordered table (3 rows x 3 cols)
    x0, y0 = 50, 110
    col_w = 140
    row_h = 28
    rows = [
        ["Tier", "Monthly", "Overage"],
        ["Starter", "$49", "$0.02/pg"],
        ["Enterprise", "$499", "$0.01/pg"],
    ]
    for r_idx, row in enumerate(rows):
        for c_idx, val in enumerate(row):
            rect = fitz.Rect(
                x0 + c_idx * col_w,
                y0 + r_idx * row_h,
                x0 + (c_idx + 1) * col_w,
                y0 + (r_idx + 1) * row_h,
            )
            page.draw_rect(rect, color=(0, 0, 0), width=1)
            page.insert_text((rect.x0 + 6, rect.y0 + 18), val, fontsize=11)

    page.insert_text((50, 230), "All fees are billed annually in USD.", fontsize=11)
    buf = BytesIO()
    doc.save(buf)
    doc.close()
    return buf.getvalue()


def test_health() -> None:
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


def test_extract_table_and_dedup_prose() -> None:
    pdf_bytes = make_table_pdf()
    resp = client.post(
        "/extract",
        files={"file": ("pricing.pdf", pdf_bytes, "application/pdf")},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["pageCount"] == 1
    assert data["warnings"] == []

    types = [b["type"] for b in data["blocks"]]
    assert "table" in types
    table_blocks = [b for b in data["blocks"] if b["type"] == "table"]
    assert len(table_blocks) == 1
    assert "| Tier | Monthly | Overage |" in table_blocks[0]["content"]
    assert "| Enterprise | $499 | $0.01/pg |" in table_blocks[0]["content"]

    text_blocks = [b["content"] for b in data["blocks"] if b["type"] == "text"]
    joined_text = "\n".join(text_blocks)
    assert "All fees are billed annually in USD." in joined_text
    # Ensure table cell text wasn't duplicated as loose prose
    assert "$499" not in joined_text
