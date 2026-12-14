"""Prepare the private reusable template from the HR-supplied PDF."""
import json
import sys
from pathlib import Path

import pymupdf


def prepare(source, destination):
    destination.mkdir(parents=True, exist_ok=True)
    document = pymupdf.open(source)
    fields = []

    def field(page_number, key, rect, size=10.5, bold=False, align="left"):
        page = document[page_number]
        area = pymupdf.Rect(rect)
        page.add_redact_annot(area, fill=False)
        fields.append(dict(page=page_number, key=key, rect=list(area), size=size, bold=bold, align=align))

    field(0, "reference_line", (53.8, 111, 550, 125), bold=True)
    field(0, "name", (53.8, 141, 550, 155), bold=True)
    field(0, "address", (53.8, 156, 550, 185))
    field(0, "contact", (53.8, 186, 550, 201))
    field(0, "subject", (53.8, 260, 550, 274), bold=True)
    field(0, "greeting", (53.8, 274, 550, 287))
    field(1, "reporting_instruction", (53.8, 476.3, 550, 503), 10.5)
    field(3, "workplace_clause", (53.8, 206.2, 568, 247), 10.5)
    field(3, "working_hours_clause", (53.8, 606.3, 555, 647), 10.5)
    for key, y in [("role",397.8),("department",420.3),("workplace",465.3),
                   ("arrangement",487.8),("joining_date",510.4),("manager",532.9),("ctc",555.4)]:
        field(0, key, (217.5, y-.5, 535, y+16), 10)
    field(2, "employee_line", (53.8,137.8,550,154.5), 12)
    field(2, "effective_line", (53.8,155,550,172), 12)
    rows = ["Basic salary", "House rent allowance", "Special allowance", "Gross pay",
            "Employer provident fund", "Employer ESI", "Gratuity provision", "Total employer contributions",
            "Annual CTC", "Gross pay", "Employee provident fund", "Employee ESI",
            "Chennai profession tax", "Net pay before TDS"]
    positions = [229.9,248.6,267.4,286.1,328.4,347.1,365.9,384.6,403.4,422.1,459.4,478.2,497,515.7]
    for row, y in zip(rows, positions):
        field(2, "monthly:"+row, (350,y-.5,435,y+13), 10, align="right")
        field(2, "annual:"+row, (450,y-.5,539,y+13), 10, align="right")
    field(2, "tax_summary", (54,534,550,549), 8)
    field(2, "pf_note", (71.8,607,548,634.5), 10.5)
    field(7, "declaration", (53.8,461.3,550,476), 10.5)
    field(7, "name_line", (53.8,747.6,218,762), 10.5)
    field(8, "name_line", (53.8,746,218,761), 10.5)
    field(9, "acceptance", (53.8,130,550,170.5), 10.5)
    field(9, "joining_confirmation", (53.8,170.8,550,184), 10.5)
    field(9, "signature", (53.8,184.3,550,197.5), 10.5)
    field(9, "name_line", (53.8,197.8,550,211), 10.5)
    field(9, "notes", (54,420,550,740), 10.5)
    for page in document:
        page.apply_redactions(images=0, graphics=0)
    document.set_metadata({})
    document.save(destination / "template.pdf", garbage=4, deflate=True)
    (destination / "fields.json").write_text(json.dumps(fields, indent=2), encoding="utf-8")
    assert "Archa" not in "".join(page.get_text() for page in document)


if __name__ == "__main__":
    prepare(Path(sys.argv[1]), Path(__file__).resolve().parents[1] / "backend/applications/offer-policy/v2")
