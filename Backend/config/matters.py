from __future__ import annotations

import re
import unicodedata

ACTIVE_MATTERS = ("familiar", "constitucional")

MATTER_KEYWORDS = {
    "familiar": [
        "asistencia familiar",
        "apremio",
        "guarda",
        "visitas",
        "regimen de visitas",
        "filiacion",
        "alimentos",
        "menor de edad",
        "interes superior del nino",
        "liquidacion de asistencia",
        "proceso familiar",
        "familia",
        # Matrimonio, divorcio y comunidad de bienes (Ley 603).
        "divorcio",
        "disolucion del matrimonio",
        "disolución del matrimonio",
        "matrimonio civil",
        "separacion de hecho",
        "separación de hecho",
        "bienes gananciales",
        "bien ganancial",
        "comunidad ganancial",
        "division de bienes",
        "división de bienes",
        "bienes propios",
        "gananciales",
        "ley 603",
        "codigo de las familias",
        "código de las familias",
        "herencia",
        "mejoras en terreno heredado",
    ],
    "constitucional": [
        "debido proceso",
        "defensa",
        "tutela judicial efectiva",
        "accion de libertad",
        "amparo constitucional",
        "nulidad de obrados",
        "notificacion defectuosa",
        "libertad personal",
        "garantia constitucional",
        "cpe",
        "constitucional",
        "tribunal constitucional",
    ],
}

SUBMATTER_KEYWORDS = {
    "familiar": [
        ("asistencia_familiar", ["asistencia familiar", "liquidacion de asistencia", "alimentos", "cuota alimentaria"]),
        ("apremio", ["mandamiento de apremio", "apremio", "aprehension"]),
        ("guarda", ["guarda", "tenencia"]),
        ("visitas", ["visitas", "regimen de visitas"]),
        ("filiacion", ["filiacion"]),
        ("notificacion_familiar", ["notificacion", "citacion"]),
    ],
    "constitucional": [
        ("accion_de_libertad", ["accion de libertad", "libertad personal", "privacion de libertad"]),
        ("debido_proceso", ["debido proceso", "tutela judicial efectiva", "defensa"]),
        ("amparo_constitucional", ["amparo constitucional", "amparo"]),
        ("nulidad_de_obrados", ["nulidad de obrados", "notificacion defectuosa"]),
        ("control_de_legalidad", ["control de legalidad", "control jurisdiccional"]),
    ],
}

SUBMATTER_LABELS = {
    "asistencia_familiar": "asistencia familiar",
    "apremio": "apremio",
    "guarda": "guarda",
    "visitas": "regimen de visitas",
    "filiacion": "filiacion",
    "notificacion_familiar": "notificacion familiar",
    "accion_de_libertad": "accion de libertad",
    "debido_proceso": "debido proceso",
    "amparo_constitucional": "amparo constitucional",
    "nulidad_de_obrados": "nulidad de obrados",
    "control_de_legalidad": "control de legalidad",
    "familiar_general": "materia familiar",
    "constitucional_general": "materia constitucional",
}

BRANCH_KEYWORDS = {"familiar", "constitucional", "penal", "civil", "laboral", "administrativo"}

PENAL_STRONG_KEYWORDS = {
    "penal",
    "delito",
    "robo",
    "homicidio",
    "lesiones",
    "condena",
    "fiscal",
    "ministerio publico",
    "victima",
    "agravado",
    "procesado",
    "preso",
    "prision",
    "pena",
    "robo agravado",
    "robo simple",
    "estafa",
    "violacion",
    "femicidio",
    "asalt",
}

PENAL_WEAK_KEYWORDS = {
    "aprehension",
    "detenido",
    "imputado",
    "acusado",
}


def normalize_matter(text: str | None) -> str:
    cleaned = (text or "").strip().lower()
    cleaned = unicodedata.normalize("NFKD", cleaned)
    cleaned = "".join(ch for ch in cleaned if not unicodedata.combining(ch))
    cleaned = re.sub(r"\s+", " ", cleaned)
    return cleaned


def infer_matter(text: str | None) -> str | None:
    normalized = normalize_matter(text)
    if not normalized:
        return None

    score = {matter: 0 for matter in ACTIVE_MATTERS}
    for matter, keywords in MATTER_KEYWORDS.items():
        for keyword in keywords:
            if keyword in normalized:
                score[matter] += 1

    best_matter = max(score, key=score.get)
    if score[best_matter] <= 0:
        return None
    return best_matter


def infer_submatter(text: str | None, matter: str | None = None) -> str | None:
    normalized = normalize_matter(text)
    if not normalized:
        return None

    detected_matter = (matter or infer_matter(text) or "").strip().lower()
    candidates = SUBMATTER_KEYWORDS.get(detected_matter) or []
    for submatter, keywords in candidates:
        if any(keyword in normalized for keyword in keywords):
            return submatter

    if detected_matter == "familiar":
        return "familiar_general"
    if detected_matter == "constitucional":
        return "constitucional_general"
    return None


def infer_topic(text: str | None, matter: str | None = None) -> str | None:
    submatter = infer_submatter(text, matter=matter)
    if not submatter:
        return None
    return SUBMATTER_LABELS.get(submatter, submatter.replace("_", " "))


def classify_document(text: str | None) -> dict[str, str | None]:
    matter = infer_matter(text)
    submatter = infer_submatter(text, matter=matter)
    topic = infer_topic(text, matter=matter)
    return {"materia": matter, "submateria": submatter, "tema_principal": topic}


def is_branch_followup(text: str | None) -> bool:
    normalized = normalize_matter(text)
    if not normalized:
        return False

    words = normalized.split()
    if len(words) > 8:
        return False

    has_branch = any(branch in normalized for branch in BRANCH_KEYWORDS)
    if not has_branch:
        return False

    legal_hints = (
        "sentencia",
        "scp",
        "demanda",
        "proceso",
        "caso",
        "documento",
        "expediente",
        "articulo",
        "codigo",
        "resolucion",
        "juez",
        "tribunal",
        "fallo",
    )
    return not any(token in normalized for token in legal_hints)


def matches_matter(text: str, matter: str | None) -> bool:
    if not matter:
        return True
    normalized = normalize_matter(text)
    keywords = MATTER_KEYWORDS.get(matter.lower()) or []
    return any(keyword in normalized for keyword in keywords)


def looks_like_penal(text: str | None) -> bool:
    normalized = normalize_matter(text)
    if not normalized:
        return False
    if any(keyword in normalized for keyword in PENAL_STRONG_KEYWORDS):
        return True
    weak_hits = sum(1 for keyword in PENAL_WEAK_KEYWORDS if keyword in normalized)
    return weak_hits >= 2


def _detect_supported_branch(*texts: str | None) -> str | None:
    normalized_texts = [normalize_matter(text) for text in texts if text and normalize_matter(text)]
    if not normalized_texts:
        return None

    # Prioriza señales explícitas del documento o del nombre del archivo.
    for text in normalized_texts:
        detected = infer_matter(text)
        if detected in ACTIVE_MATTERS:
            return detected

    combined = " ".join(normalized_texts)
    if "constitucional" in combined:
        return "constitucional"
    if "familiar" in combined:
        return "familiar"
    return None


def classify_supported_branch(*texts: str | None) -> str | None:
    supported_branch = _detect_supported_branch(*texts)
    if supported_branch:
        return supported_branch

    combined = " ".join(normalize_matter(text) for text in texts if text)
    if not combined:
        return None
    if looks_like_penal(combined):
        return None
    return _detect_supported_branch(combined)


def classify_supported_branch_ordered(*texts: str | None) -> str | None:
    ordered_texts = [normalize_matter(text) for text in texts if text and normalize_matter(text)]
    if not ordered_texts:
        return None

    # Primero intenta identificar la rama soportada desde el documento/filename.
    supported_branch = _detect_supported_branch(*ordered_texts)
    if supported_branch:
        return supported_branch

    # Solo rechaza penal cuando no hay una señal explícita de constitucional/familiar.
    combined = " ".join(ordered_texts)
    if looks_like_penal(combined):
        return None

    return None
