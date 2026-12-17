"""Render the ten-page HR offer letter."""
import json
import re
from base64 import b64encode
from datetime import date
from decimal import Decimal
from html import escape
from pathlib import Path

import pymupdf
from rest_framework import serializers


TEMPLATE_DIRECTORY = Path(__file__).parent / "offer-policy" / "v2"
BRAND_WORDMARK = TEMPLATE_DIRECTORY / "senzoft-wordmark-transparent.png"

EMPLOYMENT_ROWS = (
    ("Designation", "role"),
    ("Department", "department"),
    ("Nature of Employment", "Full-time, permanent, subject to satisfactory completion of probation"),
    ("Place of Work", "workplace"),
    ("Work Arrangement and Hours", "arrangement"),
    ("Date of Joining", "joining_date"),
    ("Reporting Manager", "manager"),
    ("Annual Cost to Company (CTC)", "ctc"),
    ("Variable Pay", "Not applicable"),
    ("Probation Period", "Six (6) months from the date of joining"),
    ("Notice Period", "Thirty (30) days during probation; ninety (90) days after confirmation"),
    ("Minimum Service Period", "Six (6) months from the date of joining, as per Annexure B"),
)

SALARY_ROWS = (
    ("A. Fixed Pay (Gross)", None),
    ("Basic Salary", "Basic salary"),
    ("House Rent Allowance (HRA)", "House rent allowance"),
    ("Special Allowance", "Special allowance"),
    ("Total Fixed Pay", "Gross pay"),
    ("B. Employer Contributions and Retirals", None),
    ("Employer Provident Fund", "Employer provident fund"),
    ("Employer ESI Contribution", "Employer ESI"),
    ("Gratuity Provision", "Gratuity provision"),
    ("Total Employer Contributions", "Total employer contributions"),
    ("Total Cost to Company", "Annual CTC"),
    ("Gross Pay", "Gross pay"),
    ("C. Employee Deductions", None),
    ("Employee Provident Fund", "Employee provident fund"),
    ("Employee ESI Contribution", "Employee ESI"),
    ("Professional Tax", "Chennai profession tax"),
    ("Net Take-home Pay", "Net pay before TDS"),
)


def money(value):
    if value == "":
        return "—"
    integer, fraction = f"{Decimal(value):.2f}".split(".")
    tail = integer[-3:]
    head = integer[:-3]
    groups = []
    while head:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return ",".join(groups + [tail]) + ("." + fraction if fraction != "00" else "")


def document_values(letter, signed_name=""):
    joining = date.fromisoformat(letter["joining_date"]).strftime("%d %B %Y").lstrip("0") if letter.get("joining_date") else "—"
    offered = date.fromisoformat(letter["offer_date"]).strftime("%d %B %Y") if letter.get("offer_date") else "—"
    rows = {row["label"]: row for row in letter.get("compensation", {}).get("rows", [])}
    has_compensation = bool(rows)
    if not rows:
        labels = ["Basic salary", "House rent allowance", "Special allowance", "Gross pay", "Employer provident fund", "Employer ESI", "Gratuity provision", "Annual CTC", "Employee provident fund", "Employee ESI", "Chennai profession tax", "Net pay before TDS", "Estimated income tax (TDS)", "Estimated take-home"]
        rows = {label: {"monthly": "", "annual": ""} for label in labels}
    rows["Total employer contributions"] = {
        period: str(sum(Decimal(rows[label][period]) for label in
                        ["Employer provident fund", "Employer ESI", "Gratuity provision"])) if has_compensation else ""
        for period in ["monthly", "annual"]
    }
    values = {
        **letter,
        "reference_line": f"Offer reference: {letter['reference'] or 'Pending'} | Date: {offered}",
        "contact": f"Email: {letter.get('email', '')} | Mobile: {letter.get('phone', '')}",
        "subject": f"Subject: Offer of Employment – {letter['role']}",
        "greeting": f"Dear {letter['name']},",
        "reporting_instruction": f"5. Report as instructed for {letter['workplace'] or 'the stated place of work'} on {joining}. A Letter of Appointment will be issued upon completion of joining formalities.",
        "workplace_clause": f"2. Place of Work and Transfer. Your initial place of work is {letter['workplace'] or 'to be confirmed'}. The Company may transfer or depute you to any office, client site or group company, giving advance notice where your conditions of service change.",
        "working_hours_clause": f"8. Working Hours. Your work arrangement and hours are {letter['arrangement'] or 'to be confirmed'}. You may be required to work beyond these hours, on weekly offs or in other shifts for client or business needs. Remuneration covers all normal hours worked; overtime is payable where required by law.",
        "joining_date": joining,
        "ctc": (
            f"₹{money(letter['annual_ctc'])} per year. Annexure A lists fixed pay, employer "
            "contributions, employee deductions and estimated take-home pay."
            if letter["annual_ctc"] else "Pending annual CTC. See Annexure A for the salary breakdown."
        ),
        "employee_line": f"Employee Name: {letter['name']} | Designation: {letter['role']}",
        "effective_line": f"Employee ID: To be issued on joining | Effective from: {joining}",
        "declaration": f"I, {letter['name']}, solemnly declare that:",
        "name_line": f"Name: {letter['name']}",
        "acceptance": f"I, {letter['name']}, acknowledge that I have read, understood and accepted the terms of this Offer Letter and Annexures A to G, including confidentiality, return of Company property, the minimum service period, notice period and POSH policy, subject to applicable law.",
        "joining_confirmation": f"I accept the offer of employment and confirm my joining on {joining}.",
        "signature": f"Candidate Signature: {signed_name}",
        "notes": "\n".join(filter(None, [f"Aadhaar ending: {letter['aadhaar_last4']}" if letter.get('aadhaar_last4') and not letter.get('aadhaar_number') else '', letter.get('notes', '')])),
    }
    basis = {"capped": "the ₹25,000 contribution ceiling", "uncapped": "full applicable wages", "exempt": "employee exemption from PF coverage"}[letter["pf"]]
    if letter.get("compensation", {}).get("structure") in {"ctc_less_employer_pf", "ctc_less_employer_pf_and_gratuity"}:
        basis = {
            "capped": "half CTC and basic pay, each subject to the contribution ceiling",
            "uncapped": "half CTC for employer PF and basic pay for employee PF",
            "exempt": "employee exemption from PF coverage",
        }[letter["pf"]]
    values["pf_note"] = f"PF is estimated using {basis}, subject to applicable wage and membership rules. Professional tax is an annual estimate; actual deductions may vary by payroll period."
    for label, row in rows.items():
        for period in ["monthly", "annual"]:
            values[f"{period}:{label}"] = money(row[period])
    return values


def render_table(page, rect, headings, rows, widths, numeric=False):
    artwork = pymupdf.Rect(rect.x0 - 2, rect.y0 - 1, rect.x1 + 2, rect.y1)
    page.add_redact_annot(artwork, fill=(1, 1, 1))
    page.apply_redactions(images=0, graphics=0)
    columns = "".join(f'<th style="width:{width}pt">{escape(heading)}</th>' for heading, width in zip(headings, widths))
    body = []
    for kind, cells in rows:
        if kind == "section":
            body.append(f'<tr class="section"><td colspan="{len(headings)}">{escape(cells[0])}</td></tr>')
        else:
            body.append(f'<tr class="{kind}">' + "".join(f"<td>{escape(cell)}</td>" for cell in cells) + "</tr>")
    align = "td + td, th + th { text-align: right; white-space: nowrap; }" if numeric else ""
    padding = "3pt" if numeric else "4pt"
    css = f"""
        body {{ margin: 0; color: #242424; font-family: Arial, sans-serif; font-size: 10pt; line-height: 1.27; }}
        table {{ width: 100%; border-collapse: collapse; }}
        td, th {{ border: 0.6pt solid #c8bbb3; padding: {padding} 7pt; text-align: left; vertical-align: middle; }}
        th, .section td {{ background: #f8ddce; font-weight: bold; }}
        .total td {{ background: #fcf1ea; font-weight: bold; }}
        {align}
    """
    spare, _ = page.insert_htmlbox(rect, f"<table><tr>{columns}</tr>{''.join(body)}</table>", css=css, scale_low=.78)
    if spare < 0:
        raise serializers.ValidationError("The offer details are too long for the table.")


def render_company_footer(page):
    orange = (1, .29, 0)
    ink = (.36, .40, .45)
    width = page.rect.width
    page.draw_line((0, 781), (width, 781), color=orange, width=5)

    def write(x, y, text, size, target_width, color, *, bold=False):
        start = pymupdf.Point(x, y)
        font = "hebo" if bold else "helv"
        natural = pymupdf.get_text_length(text, fontname=font, fontsize=size)
        page.insert_text(start, text, fontname=font, fontsize=size, color=color,
                         fill=color, render_mode=2 if bold else 0, border_width=.024,
                         morph=(start, pymupdf.Matrix(target_width / natural, 1)))

    title = "SENZOFT SOFTWARE SOLUTIONS PRIVATE LIMITED"
    write(24, 797, "     ".join(" ".join(word) for word in title.split()), 13, width * .74, orange, bold=True)
    address = ("Sy. No. 203/10B, Featherlite, The Address, 200 Feet Radial Road, "
               "Zamin Pallavaram, Chennai, Tamil Nadu - 600044")
    write(24, 812, address, 10, width - 49, ink)
    contacts = ("www.senzoft.com", "info@senzoft.com", "+91 90472 11722",
                "044-48265624", "CIN NO: U62013TN2026PTC200833")
    lengths = [pymupdf.get_text_length(item, fontname="helv", fontsize=10) for item in contacts]
    scale = (width - 56 - 12 * (len(contacts) - 1)) / sum(lengths)
    x = 24
    for index, (item, length) in enumerate(zip(contacts, lengths)):
        if index:
            page.draw_line((x + 6, 816), (x + 6, 828), color=orange, width=1.2)
            x += 12
        write(x, 825, item, 10, length * scale, ink)
        x += length * scale


def refresh_branding(document, modern=False):
    first_page = document[0]
    images = first_page.get_image_info(xrefs=True)
    for size in ((910, 173), (991, 114)):
        old_artwork = next(image for image in images if (image["width"], image["height"]) == size)
        first_page.delete_image(old_artwork["xref"])
    watermark = next(image for image in images if (image["width"], image["height"]) == (588, 516))

    first_page.replace_image(watermark["xref"], filename=str(TEMPLATE_DIRECTORY / "watermark.png"))

    orange = (0.97, 0.29, 0.03)
    wordmark_xref = 0
    for page in document:
        page.add_redact_annot((40, 781, 430, 815), fill=False)
        page.apply_redactions(images=0, graphics=0)
        width = page.rect.width
        options = {"xref": wordmark_xref} if wordmark_xref else {"filename": str(BRAND_WORDMARK)}
        logo_top = 15 if modern else 8
        wordmark_xref = page.insert_image((306, logo_top, width - 12, logo_top + 91), **options)
        page.draw_line((0, 96), (width, 96), color=orange, width=5)
        if modern:
            render_company_footer(page)
            continue
        page.draw_line((0, 781), (width, 781), color=orange, width=4)
        ink = (0.27, 0.32, 0.38)
        page.insert_text((24, 796), "SENZOFT SOFTWARE SOLUTIONS PRIVATE LIMITED",
                         fontname="hebo", fontsize=12, color=orange)
        page.insert_text((24, 807),
                         "Sy. No. 203/10B, Featherlite, The Address, 200 Feet Radial Road, "
                         "Zamin Pallavaram, Chennai, Tamil Nadu - 600044",
                         fontname="hebo", fontsize=8.5, color=ink)
        contact = ("www.senzoft.com", "info@senzoft.com", "+91 90472 11722",
                   "044-48265624", "CIN NO: U62013TN2026PTC200833")
        x, font_size = 24, 8.5
        for index, text in enumerate(contact):
            if index:
                page.draw_line((x + 4, 810), (x + 4, 819), color=orange, width=1)
                x += 9
            page.insert_text((x, 817), text, fontname="hebo", fontsize=font_size, color=ink)
            x += pymupdf.get_text_length(text, fontname="hebo", fontsize=font_size)


def render_opening(page, letter, values):
    page.add_redact_annot((20, 105, 575, 365), fill=False)
    page.apply_redactions(images=0, graphics=0)
    offered = date.fromisoformat(letter["offer_date"]).strftime("%d %B %Y") if letter.get("offer_date") else "Pending"
    name = escape(letter.get("name") or "Candidate")
    digits = letter.get("aadhaar_number", "")
    aadhaar = " ".join(digits[i:i+4] for i in range(0, 12, 4)) if len(digits) == 12 and digits.isdigit() else ""
    address = escape(letter.get("address", "")).replace("\n", "<br>")
    content = f"""
        <div style="text-align:right;font-weight:bold">Ref No.: {escape(letter.get('reference') or 'Pending')}<br>Date: {offered}</div>
        <p>{escape(letter.get('salutation', ''))} {name}<br>{address}{"<br>" if address else ""}
        <span style="font-size:12pt">{escape(values['contact'])}
        {f"<br>Aadhaar: {aadhaar}" if aadhaar else ""}</span></p>
        <p>Subject: Offer of Employment</p>
        <p>Dear <b>{name},</b></p>
        <p>We are pleased to offer you employment with Senzoft Software Solutions Private Limited as
        <b>{escape(letter.get('role') or 'Designation')}</b>. Based on your qualifications, experience,
        and performance during the selection process, we are confident that you will be a valuable
        addition to our organization.</p>
        <p>Your appointment shall be governed by the following terms and conditions:</p>
        <b style="font-size:16pt">1. Position</b>"""
    spare, _ = page.insert_htmlbox((28, 111, 567, 361), content, scale_low=.70,
        css="body {margin:0;font-family:Arial,sans-serif;font-size:12pt;line-height:1.22} p {margin:8pt 0}")
    if spare < 0:
        raise serializers.ValidationError({"address": "Shorten the candidate details to fit the first page."})


def render_salary_notes(page, pf_note):
    # Keep the template wording while flowing the variable PF note with the other bullets.
    area = pymupdf.Rect(53, 575, 550, 752)
    blocks = page.get_text("blocks", clip=area, sort=True)
    notes = [" ".join(block[4].split()) for block in blocks if block[4].strip()]
    if len(notes) == 5:
        # The first two lines of the salary note are separate PDF blocks.
        notes[:2] = [" ".join(notes[:2])]
    if len(notes) != 4:
        return False
    notes.insert(1, pf_note)
    page.add_redact_annot(area, fill=False)
    page.apply_redactions(images=0, graphics=0)
    # The old bullet marks are embedded graphics, separate from the note text.
    page.draw_rect((53, 575, 66, 752), color=None, fill=(1, 1, 1))
    content = "".join(f"<li>{escape(note)}</li>" for note in notes)
    spare, _ = page.insert_htmlbox(area, f"<ul>{content}</ul>", css="""
        body, ul { margin: 0; padding: 0; font: 10pt Arial, sans-serif; line-height: 1.4; }
        ul { padding-left: 18pt; }
        li { margin-bottom: 5pt; }
    """, scale_low=.8)
    if spare < 0:
        raise serializers.ValidationError("Salary notes do not fit the offer template.")
    return True


def space_fixed_headings(document):
    # Centre each heading in the space between the surrounding fixed text or tables.
    for index, headings in (
        (1, [(310, 329, 319, 13), (402, 421, 411, 13)]),
        (6, [(137, 153, 147, 11), (396, 411, 402, 11)]),
    ):
        page = document[index]
        for top, bottom, baseline, size in headings:
            area = pymupdf.Rect(53, top, 548, bottom)
            title = page.get_text(clip=area).strip()
            if title == "1.SummaryofBenefits":
                title = "1. Summary of Benefits"
            page.add_redact_annot(area, fill=False)
            page.apply_redactions(images=0, graphics=0)
            page.insert_text((53.8, baseline), title, fontname="hebo", fontsize=size,
                             color=(.83, .31, .10))


def render_policy_sections(document, values):
    # Read the original clauses before removing the fixed-layout text. Join the
    # two paragraphs that span pages and break only at whole clause boundaries.
    areas = {index: pymupdf.Rect(42, 98, 575, 702 if index == 8 else 753)
             for index in (3, 4, 5, 8)}
    sections = {index: [] for index in areas}
    for index, area in areas.items():
        target = index
        source = document[index].get_text(clip=area, sort=True)
        for raw in source.splitlines():
            line = raw.strip()
            if not line:
                continue
            if re.match(r"^(?:Annexure [BFG] |[A-G]\. |\d+\. )", line):
                target = index
                if line.startswith("10. "):
                    target = 4
                elif line.startswith("18. "):
                    target = 5
                sections[target].append(line)
            else:
                sections[target][-1] += " " + line

    for key, after in (("workplace_clause", "1. "), ("working_hours_clause", "C. ")):
        position = next(i for i, text in enumerate(sections[3]) if text.startswith(after))
        sections[3].insert(position + 1, values[key])

    for index, paragraphs in sections.items():
        page = document[index]
        html = []
        for text in paragraphs:
            if text.startswith("Annexure "):
                html.append(f"<h2>{escape(text)}</h2>")
            elif re.match(r"^[A-G]\. ", text):
                html.append(f"<h3>{escape(text)}</h3>")
            else:
                number, _, clause = text.partition(". ")
                title, _, body = clause.partition(". ")
                body = re.sub(r" (?=\([a-d]\) )", "<br>", escape(body))
                html.append(f"<p><b>{number}. {escape(title)}.</b> {body}</p>")
        page.add_redact_annot(areas[index], fill=False)
        page.apply_redactions(images=0, graphics=0)
        css = """
            body { margin: 0; font: 10.5pt Arial, sans-serif; line-height: 1.35; }
            h2, h3 { color: #df500b; margin: 14pt 0 8pt; line-height: 1.25; }
            h2 { font-size: 15pt; }
            h3 { font-size: 12pt; }
            p { margin: 0 0 10pt; text-align: justify; }
            body > :first-child { margin-top: 0; }
        """
        spare, _ = page.insert_htmlbox((53.8, 106, 550, areas[index].y1),
                                       "".join(html), css=css, scale_low=.8)
        if spare < 0:
            raise serializers.ValidationError("The employment terms do not fit. Shorten the work arrangement or location.")


def render_acceptance_details(page, signed_date, signed_place):
    # Replace the printed date and place lines only after acceptance.
    page.add_redact_annot((52, 216, 550, 249), fill=(1, 1, 1))
    page.apply_redactions(images=0, graphics=0)
    for y, text in ((217, "Date: " + signed_date.strftime("%d %B %Y")),
                    (231, "Place: " + (signed_place or "__________________"))):
        page.insert_htmlbox((53.8, y, 550, y + 15), escape(text),
                            css="body { margin:0; font: 10.5pt Arial, sans-serif; white-space:nowrap; }")


def render_offer_pdf(letter, signed_name="", *, signed_date=None, signed_place=""):
    values = document_values(letter, signed_name)
    with pymupdf.open(TEMPLATE_DIRECTORY / "template.pdf") as document:
        modern = letter.get("template_version") == "v3"
        refresh_branding(document, modern)
        if signed_date:
            render_acceptance_details(document[9], signed_date, signed_place)
        if modern:
            space_fixed_headings(document)
            declaration_page = document[7]
            declaration_page.add_redact_annot((53, 439, 550, 462), fill=False)
            declaration_page.apply_redactions(images=0, graphics=0)
            declaration_page.insert_htmlbox(
                (53.8, 437, 550, 462), "Annexure E &ndash; Candidate Declaration",
                css="body {margin:0; font:bold 18pt Arial, sans-serif; color:#df500b;}",
            )
            render_policy_sections(document, values)
            render_opening(document[0], letter, values)
            if render_salary_notes(document[2], values["pf_note"]):
                values.pop("pf_note")
        fields = json.loads((TEMPLATE_DIRECTORY / "fields.json").read_text(encoding="utf-8"))
        for field in fields:
            if modern and field["page"] == 3:
                continue
            if field["page"] == 0 and (modern or field["rect"][1] >= 370):
                continue
            if field["page"] == 2 and field["key"].startswith(("monthly:", "annual:")):
                continue
            value = str(values.get(field["key"], ""))
            if not value:
                continue
            style = f"body {{ margin: 0; font-family: Arial, sans-serif; font-size: {field['size']}pt; line-height: 1.28; font-weight: {'bold' if field['bold'] else 'normal'}; text-align: {field['align']}; }}"
            rect = pymupdf.Rect(field["rect"])
            if modern and field["key"] == "declaration":
                rect = pymupdf.Rect(53.8, 462, 550, 483)
                style = "body { margin: 0; font: 12pt Arial, sans-serif; line-height: 1.2; }"
            elif modern and field["key"] in {"employee_line", "effective_line", "acceptance"}:
                rect.y0 += 4
                rect.y1 += 4 if field["key"] in {"employee_line", "effective_line"} else 0
            spare, _ = document[field["page"]].insert_htmlbox(
                rect, escape(value).replace("\n", "<br>"), css=style, scale_low=.65,
            )
            if spare < 0:
                raise serializers.ValidationError({field["key"]: "This value is too long for the offer template. Shorten it before issuing."})
        employment = [("", (label, values.get(detail, detail) or "—")) for label, detail in EMPLOYMENT_ROWS]
        render_table(document[0], pymupdf.Rect(53, 369, 541, 675), ("Particulars", "Details"), employment, (140, 318))
        salary = []
        for label, key in SALARY_ROWS:
            if key is None:
                salary.append(("section", (label,)))
                continue
            if key == "Annual CTC" and letter.get("compensation", {}).get("structure") == "ctc_less_employer_pf":
                label = "Total CTC (Gross + Employer PF)"
            elif key == "Annual CTC" and letter.get("compensation", {}).get("structure") == "ctc_less_employer_pf_and_gratuity":
                label = "Total CTC (Gross + Employer PF + Gratuity)"
            kind = "total" if label.startswith(("Total", "Net")) or label == "Gross Pay" else ""
            salary.append((kind, (label, values[f"monthly:{key}"], values[f"annual:{key}"])))
        render_table(document[2], pymupdf.Rect(53, 180, 542, 542), ("Salary Component", "Monthly (₹)", "Annual (₹)"),
                     salary, (252, 96, 96), numeric=True)
        return document.tobytes(garbage=4, deflate=True)


def render_offer_document(letter, signed_name="", *, signed_date=None, signed_place=""):
    pdf = render_offer_pdf(letter, signed_name, signed_date=signed_date, signed_place=signed_place)
    return {"pdf": b64encode(pdf).decode("ascii")}
