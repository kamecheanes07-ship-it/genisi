"""DocForge Office Suite REST API endpoints integrated into Genisi."""

from __future__ import annotations

import io
import re
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/docforge", tags=["docforge"])


def _safe_filename(name: str, ext: str) -> str:
    clean = re.sub(r"[^a-zA-Z0-9._-]+", "_", (name or "document").strip()).strip("._")
    if not clean:
        clean = "document"
    if not clean.lower().endswith(f".{ext}"):
        clean = f"{clean}.{ext}"
    return clean


def _has_module(mod: str) -> bool:
    try:
        __import__(mod)
        return True
    except Exception:
        return False


class DocCreateRequest(BaseModel):
    title: str = Field(default="Genisi Document")
    markdown: str = Field(default="")
    filename: str = Field(default="genisi-document")


class XlsxCreateRequest(BaseModel):
    title: str = Field(default="Sheet1")
    markdown: str = Field(default="")
    rows: list[list[Any]] = Field(default_factory=list)
    filename: str = Field(default="genisi-spreadsheet")


class PptxSlide(BaseModel):
    title: str
    bullets: list[str] = Field(default_factory=list)


class PptxCreateRequest(BaseModel):
    title: str = Field(default="Genisi Presentation")
    subtitle: str = Field(default="")
    markdown: str = Field(default="")
    slides: list[PptxSlide] = Field(default_factory=list)
    filename: str = Field(default="genisi-presentation")


@router.get("/status")
def docforge_status() -> dict[str, Any]:
    return {
        "ok": True,
        "engine": "docforge-mcp",
        "formats": {
            "docx": _has_module("docx"),
            "xlsx": _has_module("openpyxl"),
            "pptx": _has_module("pptx"),
            "pdf_write": _has_module("fpdf"),
            "pdf_read": _has_module("pypdf"),
        },
        "capabilities": [
            "create_docx",
            "create_xlsx",
            "create_pptx",
            "create_pdf",
            "read_office",
            "convert_docx_to_pdf",
            "search_replace_docx",
            "merge_docx",
        ],
    }


@router.post("/create/docx")
def create_docx_endpoint(req: DocCreateRequest) -> StreamingResponse:
    from docx import Document

    doc = Document()
    if req.title.strip():
        doc.add_heading(req.title.strip(), level=0)

    for raw in (req.markdown or "").splitlines():
        line = raw.rstrip()
        s = line.strip()
        if not s:
            continue
        if s.startswith("### "):
            doc.add_heading(s[4:].strip(), level=3)
        elif s.startswith("## "):
            doc.add_heading(s[3:].strip(), level=2)
        elif s.startswith("# "):
            doc.add_heading(s[2:].strip(), level=1)
        elif s.startswith(("- ", "* ")):
            doc.add_paragraph(s[2:].strip(), style="List Bullet")
        elif re.match(r"^\d+\.\s+", s):
            doc.add_paragraph(re.sub(r"^\d+\.\s+", "", s), style="List Number")
        else:
            doc.add_paragraph(s)

    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    fn = _safe_filename(req.filename or req.title, "docx")
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="{fn}"'},
    )


def _parse_markdown_table(md: str) -> list[list[str]]:
    rows: list[list[str]] = []
    for line in (md or "").splitlines():
        s = line.strip()
        if "|" not in s:
            continue
        cells = [c.strip() for c in s.strip("|").split("|")]
        if cells and all(re.match(r"^:?-{2,}:?$", c or "") for c in cells):
            continue
        rows.append(cells)
    return rows


@router.post("/create/xlsx")
def create_xlsx_endpoint(req: XlsxCreateRequest) -> StreamingResponse:
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill

    wb = Workbook()
    ws = wb.active
    ws.title = re.sub(r"[\\/*?:\[\]]+", " ", req.title or "Sheet1")[:31].strip() or "Sheet1"

    data_rows = req.rows if req.rows else _parse_markdown_table(req.markdown)
    if not data_rows and req.markdown.strip():
        data_rows = [[ln.strip()] for ln in req.markdown.splitlines() if ln.strip()]

    for r_idx, row in enumerate(data_rows, start=1):
        ws.append(row)
        if r_idx == 1:
            for cell in ws[1]:
                cell.font = Font(bold=True, color="FFFFFF")
                cell.fill = PatternFill(start_color="1F2937", end_color="1F2937", fill_type="solid")

    for col in ws.columns:
        max_len = max((len(str(c.value or "")) for c in col), default=10)
        ws.column_dimensions[col[0].column_letter].width = min(max(max_len + 2, 12), 50)

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    fn = _safe_filename(req.filename or req.title, "xlsx")
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fn}"'},
    )


def _markdown_to_slides(md: str) -> list[PptxSlide]:
    slides: list[PptxSlide] = []
    cur: PptxSlide | None = None
    for raw in (md or "").splitlines():
        s = raw.strip()
        if not s:
            continue
        if s.startswith(("# ", "## ")):
            if cur:
                slides.append(cur)
            cur = PptxSlide(title=re.sub(r"^#{1,2}\s+", "", s), bullets=[])
        else:
            if cur is None:
                cur = PptxSlide(title="Overview", bullets=[])
            cur.bullets.append(re.sub(r"^[-*]\s+", "", s))
    if cur:
        slides.append(cur)
    return slides


@router.post("/create/pptx")
def create_pptx_endpoint(req: PptxCreateRequest) -> StreamingResponse:
    from pptx import Presentation

    prs = Presentation()
    title_slide = prs.slides.add_slide(prs.slide_layouts[0])
    title_slide.shapes.title.text = req.title.strip() or "Genisi Presentation"
    if req.subtitle and len(title_slide.placeholders) > 1:
        title_slide.placeholders[1].text = req.subtitle.strip()

    slides = req.slides if req.slides else _markdown_to_slides(req.markdown)
    for sl in slides:
        s = prs.slides.add_slide(prs.slide_layouts[1])
        s.shapes.title.text = sl.title
        tf = s.placeholders[1].text_frame
        tf.clear()
        for i, b in enumerate(sl.bullets):
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            p.text = b

    buf = io.BytesIO()
    prs.save(buf)
    buf.seek(0)
    fn = _safe_filename(req.filename or req.title, "pptx")
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.presentationml.presentation",
        headers={"Content-Disposition": f'attachment; filename="{fn}"'},
    )


@router.post("/create/pdf")
def create_pdf_endpoint(req: DocCreateRequest) -> StreamingResponse:
    from fpdf import FPDF

    def _latin1(t: str) -> str:
        return (t or "").encode("latin-1", "replace").decode("latin-1")

    pdf = FPDF()
    pdf.add_page()
    pdf.set_auto_page_break(auto=True, margin=15)
    if req.title.strip():
        pdf.set_font("Helvetica", "B", 18)
        pdf.multi_cell(0, 10, _latin1(req.title.strip()))
        pdf.ln(3)

    for raw in (req.markdown or "").splitlines():
        s = raw.strip()
        if not s:
            pdf.ln(2)
            continue
        if s.startswith("# "):
            pdf.set_font("Helvetica", "B", 16)
            pdf.multi_cell(0, 9, _latin1(s[2:].strip()))
        elif s.startswith("## "):
            pdf.set_font("Helvetica", "B", 13)
            pdf.multi_cell(0, 8, _latin1(s[3:].strip()))
        elif s.startswith(("- ", "* ")):
            pdf.set_font("Helvetica", size=11)
            pdf.multi_cell(0, 7, _latin1(f"- {s[2:].strip()}"))
        else:
            pdf.set_font("Helvetica", size=11)
            pdf.multi_cell(0, 7, _latin1(s))

    data = bytes(pdf.output())
    buf = io.BytesIO(data)
    fn = _safe_filename(req.filename or req.title, "pdf")
    return StreamingResponse(
        buf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fn}"'},
    )


@router.post("/read")
async def read_office_endpoint(file: UploadFile = File(...)) -> dict[str, Any]:
    raw = await file.read()
    name = (file.filename or "").lower()
    ext = Path(name).suffix.lstrip(".")
    buf = io.BytesIO(raw)

    if ext == "docx":
        from docx import Document

        doc = Document(buf)
        paras = [p.text for p in doc.paragraphs if p.text.strip()]
        tables = [[[c.text.strip() for c in r.cells] for r in t.rows] for t in doc.tables]
        return {"ok": True, "format": "docx", "filename": file.filename, "paragraphs": len(paras), "tables": len(tables), "text": "\n".join(paras), "table_data": tables}

    if ext in ("xlsx", "xlsm"):
        from openpyxl import load_workbook

        wb = load_workbook(buf, data_only=True)
        sheets: dict[str, list[list[Any]]] = {}
        for sn in wb.sheetnames:
            ws = wb[sn]
            sheets[sn] = [[cell for cell in row] for row in ws.iter_rows(values_only=True)]
        return {"ok": True, "format": "xlsx", "filename": file.filename, "sheets": wb.sheetnames, "data": sheets}

    if ext == "pptx":
        from pptx import Presentation

        prs = Presentation(buf)
        slides = []
        for idx, sl in enumerate(prs.slides, start=1):
            texts = [sh.text.strip() for sh in sl.shapes if getattr(sh, "has_text_frame", False) and sh.text.strip()]
            slides.append({"slide": idx, "text": texts})
        return {"ok": True, "format": "pptx", "filename": file.filename, "slide_count": len(slides), "slides": slides}

    if ext == "pdf":
        from pypdf import PdfReader

        reader = PdfReader(buf)
        pages = [p.extract_text() or "" for p in reader.pages]
        return {"ok": True, "format": "pdf", "filename": file.filename, "pages": len(pages), "text": "\n\n".join(pages)}

    raise HTTPException(400, f"Unsupported format: .{ext}. Use docx, xlsx, pptx, or pdf.")


@router.post("/search-replace/docx")
async def search_replace_docx_endpoint(
    file: UploadFile = File(...),
    find: str = Form(...),
    replace: str = Form(""),
) -> StreamingResponse:
    from docx import Document

    raw = await file.read()
    doc = Document(io.BytesIO(raw))
    count = 0
    for p in doc.paragraphs:
        if find in p.text:
            count += p.text.count(find)
            p.text = p.text.replace(find, replace)
    for t in doc.tables:
        for row in t.rows:
            for cell in row.cells:
                if find in cell.text:
                    count += cell.text.count(find)
                    cell.text = cell.text.replace(find, replace)

    buf = io.BytesIO()
    doc.save(buf)
    buf.seek(0)
    fn = _safe_filename(f"edited_{file.filename or 'document'}", "docx")
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="{fn}"', "X-Replacements": str(count)},
    )


@router.post("/convert/docx-to-pdf")
async def convert_docx_to_pdf_endpoint(file: UploadFile = File(...)) -> StreamingResponse:
    from docx import Document
    from fpdf import FPDF

    raw = await file.read()
    doc = Document(io.BytesIO(raw))
    pdf = FPDF()
    pdf.add_page()
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.set_font("Helvetica", size=11)

    for p in doc.paragraphs:
        t = (p.text or "").encode("latin-1", "replace").decode("latin-1")
        if t.strip():
            pdf.multi_cell(0, 7, t)
            pdf.ln(1)

    buf = io.BytesIO(bytes(pdf.output()))
    stem = Path(file.filename or "document").stem
    fn = _safe_filename(stem, "pdf")
    return StreamingResponse(
        buf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{fn}"'},
    )


@router.post("/merge/docx")
async def merge_docx_endpoint(files: list[UploadFile] = File(...)) -> StreamingResponse:
    from docx import Document

    if len(files) < 2:
        raise HTTPException(400, "Upload at least 2 .docx files to merge.")

    merged = Document(io.BytesIO(await files[0].read()))
    for up in files[1:]:
        merged.add_page_break()
        sub = Document(io.BytesIO(await up.read()))
        for el in sub.element.body:
            if not el.tag.endswith("sectPr"):
                merged.element.body.append(el)

    buf = io.BytesIO()
    merged.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": 'attachment; filename="merged_document.docx"'},
    )
