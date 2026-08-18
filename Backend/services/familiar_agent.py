from __future__ import annotations

import re
from typing import Any, Callable


RAGTool = Callable[..., str]
LLMTool = Callable[[Any, str], str]


SUBTOPICS: dict[str, tuple[str, ...]] = {
    "divorcio": ("divorcio", "disolucion del matrimonio", "separacion de hecho"),
    "bienes_gananciales": ("bien ganancial", "bienes gananciales", "comunidad ganancial", "division de bienes"),
    "bienes_propios": ("bien propio", "herencia", "donacion", "antes del matrimonio"),
    "negocio": ("negocio", "empresa", "ganancias", "administracion", "utilidades"),
    "deuda": ("deuda", "prestamo", "credito bancario", "obligacion"),
    "mejoras": ("mejora", "construccion", "terreno heredado"),
    "prueba": ("prueba", "documentos", "acreditar", "demostrar"),
    "medidas_provisionales": ("medida provisional", "medida cautelar", "embargo", "anotar", "ocultar", "transferir"),
}


def _normalize(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").lower()).strip()


def detect_subtopics(question: str) -> list[str]:
    normalized = _normalize(question)
    detected = [name for name, keywords in SUBTOPICS.items() if any(keyword in normalized for keyword in keywords)]
    return detected or ["analisis_general"]


def _extract_sources(context: str) -> list[dict[str, Any]]:
    grouped: dict[tuple[str, str, str], dict[str, Any]] = {}
    for block in (context or "").split("\n---\n"):
        header = block.split("\n", 1)[0].strip()
        if not header.startswith("[") or "]" not in header:
            continue
        label = header[1:header.find("]")]

        def field(name: str) -> str:
            match = re.search(rf"(?:^|\s\|\s){name}:([^|]+)", label, re.IGNORECASE)
            return match.group(1).strip() if match else ""

        document = label.split(" | ", 1)[0].strip()
        pair = field("pareja_key")
        source_type = field("tipo_fuente") or field("tipo_documento")
        page = field("pagina")
        key = (document, pair, source_type)
        item = grouped.setdefault(key, {
            "documento": document,
            "pareja_key": pair,
            "tipo_fuente": source_type,
            "paginas": [],
        })
        if page and page not in item["paginas"]:
            item["paginas"].append(page)
    return list(grouped.values())


def _sources_mentioned_in_response(sources: list[dict[str, Any]], response: str) -> list[dict[str, Any]]:
    """Alinea las fuentes visibles con las fuentes que el agente realmente citó."""
    normalized_response = _normalize(response)
    used_pairs: set[str] = set()
    used_norma = "ley 603" in normalized_response or "codigo de las familias" in normalized_response

    for source in sources:
        pair = _normalize(str(source.get("pareja_key") or ""))
        document = _normalize(str(source.get("documento") or ""))
        if pair and pair in normalized_response:
            used_pairs.add(pair)
        elif document and document in normalized_response:
            used_pairs.add(pair or document)

    filtered = []
    for source in sources:
        pair = _normalize(str(source.get("pareja_key") or ""))
        source_type = _normalize(str(source.get("tipo_fuente") or ""))
        document = _normalize(str(source.get("documento") or ""))
        if pair and pair in used_pairs:
            filtered.append(source)
        elif source_type == "norma" and used_norma and ("603" in document or "codigo de las familias" in document):
            filtered.append(source)
    return filtered or sources


def _build_subquery(question: str, subtopic: str) -> str:
    if subtopic == "analisis_general":
        return question
    label = subtopic.replace("_", " ")
    return f"{question}\nEnfoca la búsqueda en: {label}."


def _merge_contexts(contexts: list[str], max_chars: int = 24000) -> str:
    blocks: list[str] = []
    seen: set[str] = set()
    total = 0
    for context in contexts:
        for block in (context or "").split("\n---\n"):
            block = block.strip()
            if not block or block in seen:
                continue
            remaining = max_chars - total
            if remaining <= 0:
                return "\n---\n".join(blocks)
            block = block[:remaining]
            blocks.append(block)
            seen.add(block)
            total += len(block)
    return "\n---\n".join(blocks)


def _build_agent_prompt(question: str, history: str, plan: list[str], context: str) -> str:
    plan_text = ", ".join(plan)
    return f"""
Eres Jurix, un agente juridico boliviano especializado en Derecho de las Familias.

Pregunta del usuario:
{question}

Historial conversacional (no es fuente jurídica y no debe usarse para citar normas o jurisprudencia):
{history or "Sin historial relevante."}

Plan de analisis ejecutado:
{plan_text}

Contexto normativo y jurisprudencial recuperado:
{context or "Sin contexto suficiente."}

Instrucciones:
- Responde en espanol formal, claro y util.
- Si es un caso hipotetico, separa: hechos proporcionados, hechos que requieren prueba, analisis juridico, pruebas sugeridas, medidas provisionales y conclusion.
- Distingue expresamente entre hechos, inferencias y conclusiones provisionales.
- Ignora cualquier número de Auto Supremo, artículo o criterio que aparezca solo en el historial; una cita es válida únicamente si aparece en los encabezados o en el texto del contexto recuperado.
- Para divorcio, comunidad de gananciales, bienes propios, deudas conyugales y mejoras, prioriza la Ley 603 sobre protocolos o leyes de otras materias.
- No uses como fundamento principal la Ley 548, Ley 348 o protocolos de género si el punto consultado es patrimonial, salvo que el contexto demuestre una relación directa.
- Evita requisitos o umbrales que no aparezcan en el contexto, como "contribución significativa". Describe únicamente la contribución que pueda probarse y su relación con las ganancias.
- Usa solamente el contexto recuperado para afirmar criterios normativos y jurisprudenciales.
- No inventes articulos, normas, numeros de resolucion, paginas ni precedentes.
- Usa expresiones como "podría", "debe probarse" o "dependerá de la valoración judicial" cuando la conclusión dependa de hechos no comprobados.
- Si la fuente recuperada no basta, dilo claramente.
- No afirmes que un negocio es ganancial solo por la colaboración de un cónyuge: distingue titularidad, aportes, frutos/ganancias y lo que requiere prueba.
- No afirmes que una deuda es común o personal sin explicar que depende de su destino probado.
- Cuando el contexto muestre expresamente un artículo de una ley, cítalo con su número y nombre de ley. Si no aparece el artículo en el contexto, no inventes el número.
- Cuando uses un Auto Supremo, explica brevemente qué criterio aporta al punto analizado; no lo incluyas solo como una lista.
- Incluye una sección "Jurisprudencia y normativa aplicada". Para cada Auto Supremo o norma que realmente utilices, presenta esta ficha obligatoria:
  Fuente: nombre exacto y página recuperada.
  Criterio visible: qué parte o regla aparece realmente en el fragmento.
  Relación con el caso: por qué se parece o resulta útil para este caso hipotético.
  Límite: qué aspecto no permite concluir esa fuente por sí sola.
- Si el contexto recuperado contiene la jurisprudencia relacionada de una pareja, explica también esa jurisprudencia en una ficha separada e indica si confirma, complementa o limita el criterio del Auto Supremo.
- En consultas sobre divorcio, bienes gananciales, bienes propios o deudas conyugales, incluye expresamente una ficha de la Ley 603 si existe un fragmento normativo recuperado. Indica el artículo y las páginas solo si aparecen de forma visible en el contexto.
- No cierres con afirmaciones definitivas como "María tiene derecho" o "la deuda es común". Usa "podría solicitar", "podría corresponder" o "dependerá de la prueba y valoración judicial", salvo que el contexto normativo permita una conclusión directa.
- Para bienes discutidos, no uses las fórmulas "debe ser considerado", "deben ser considerados" o "es automáticamente ganancial". Sustitúyelas por "podría considerarse" y explica la prueba necesaria.
- Para aportes provenientes de bienes propios, no afirmes que "deben incluirse" en la división: descríbelos como posible crédito, reembolso o compensación, sujeto a trazabilidad y valoración judicial.
- En la ficha de la Ley 603, si el fragmento no muestra el número de artículo, escribe expresamente: "El fragmento recuperado no permite identificar con certeza el número del artículo".
- Incluye una sección "Posibles decisiones judiciales" con escenarios condicionados a la prueba: reconocimiento o exclusión de bienes, compensación por aportes o mejoras, calificación de la deuda y medidas provisionales. No presentes ningún escenario como resultado seguro.
- No cites una fuente en el análisis si no puedes completar su ficha con el fragmento recuperado.
- Si el fragmento no permite explicar el criterio o la similitud, escribe "No se puede determinar con certeza a partir del fragmento recuperado" y no completes con conocimiento externo.
- No cites Autos Supremos que no aparezcan en el contexto recuperado.
- No muestres este plan ni el contexto tecnico.
- No agregues una sección "Fuentes utilizadas": el Backend la devuelve por separado en el campo `fuentes`.
- Recuerda que el analisis es orientativo y no reemplaza asesoramiento legal profesional.

Respuesta:
""".strip()


def run_familiar_agent(
    question: str,
    history: str,
    llm: Any,
    ask_model: LLMTool,
    buscar_contexto: RAGTool,
    buscar_normativa: RAGTool | None = None,
) -> dict[str, Any]:
    plan = detect_subtopics(question)
    contexts = [buscar_contexto(_build_subquery(question, topic), top_k=4, matter="familiar") for topic in plan]
    if buscar_normativa is not None:
        contexts.extend(
            buscar_normativa(_build_subquery(f"Ley 603 y normativa familiar. {question}", topic), top_k=3)
            for topic in plan
        )
    merged_context = _merge_contexts(contexts)
    # Completa automáticamente el documento hermano de cada Auto Supremo
    # recuperado, usando pareja_key, antes de llamar al modelo.
    try:
        from services.rag_engine import completar_parejas_familiares
        merged_context = completar_parejas_familiares(merged_context, question)
    except Exception:
        # La respuesta sigue funcionando si el complemento no está disponible.
        pass
    prompt = _build_agent_prompt(question, history, plan, merged_context)
    response = ask_model(llm, prompt).strip()
    sources = _sources_mentioned_in_response(_extract_sources(merged_context), response)
    return {
        "response": response,
        "fuentes": sources,
        "agent_plan": plan,
        "context_found": bool(merged_context.strip()),
    }
