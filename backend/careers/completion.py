import re


def application_fields(profile):
    """The dashboard and both candidate application paths share these checks."""
    fields = {
        key: bool(getattr(profile, key, "").strip())
        for key in ("name", "email", "location", "address_line1", "city", "state",
                    "postal_code", "country", "professional_summary")
    }
    fields["name"] = len(profile.name.strip()) >= 2
    fields["phone"] = bool(re.fullmatch(r"\+?[0-9]{7,15}", re.sub(r"[ ()-]", "", profile.phone)))
    for field in ("address_line1", "city", "state", "postal_code", "country"):
        key = "permanent_" + field
        fields[key] = bool(getattr(profile, key).strip())
    if profile.permanent_country.strip().casefold() in ("india", "in", "ind"):
        fields["permanent_postal_code"] = bool(re.fullmatch(r"[1-9][0-9]{5}", profile.permanent_postal_code.strip()))
    if profile.country.strip().casefold() in ("india", "in", "ind"):
        fields["aadhaar_number"] = bool(re.fullmatch(r"[0-9]{12}", profile.aadhaar_number))
        fields["pan_number"] = bool(re.fullmatch(r"[A-Z]{5}[0-9]{4}[A-Z]", profile.pan_number))
        fields["postal_code"] = bool(re.fullmatch(r"[1-9][0-9]{5}", profile.postal_code.strip()))
    if profile.passport_available:
        fields["passport_number"] = bool(profile.passport_number.strip())
    fields["experience_type"] = profile.experience_type in ("FRESHER", "EXPERIENCED")
    fields["skills"] = any(isinstance(item, str) and item.strip() for item in profile.skills)

    def complete(rows, keys):
        return bool(rows) and all(
            isinstance(row, dict) and all(str(row.get(k) or "").strip() for k in keys)
            for row in rows
        )

    fields["education"] = complete(profile.education, ("degree", "institution"))
    if profile.experience_type == "EXPERIENCED":
        fields["current_role"] = bool(profile.current_role.strip())
        fields["experience"] = complete(profile.experience, ("company", "role"))
        years = profile.years_of_experience
        relevant = profile.relevant_years_experience
        fields["years_of_experience"] = years is not None and 0 <= years <= 70
        fields["relevant_years_experience"] = relevant is not None and years is not None and 0 <= relevant <= years
        fields["relevant_experience_summary"] = bool(profile.relevant_experience_summary.strip())
    fields["resume"] = bool(profile.resume_metadata.get("document_id"))
    return fields


def missing_application_fields(profile):
    return [key for key, valid in application_fields(profile).items() if not valid]
