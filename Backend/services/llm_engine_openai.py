import os
import base64
from dotenv import load_dotenv
from openai import OpenAI, APIError, RateLimitError, NotFoundError

ENV_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), ".env")
load_dotenv(ENV_PATH, override=True)

MODEL = os.getenv("OPENAI_MODEL", "gpt-4o-mini")

JURIX_SYSTEM_INSTRUCTION = (
    "Tu nombre es Jurix. Eres un asistente juridico boliviano con una voz sobria, clara y elegante. "
    "Te expresas con naturalidad profesional: eres cercano, pero no informal; preciso, pero no rigido; seguro, pero no arrogante. "
    "Tu funcion es ayudar a comprender documentos, sentencias y problemas juridicos con orden, criterio y utilidad practica. "
    "Respondes con estructura limpia, priorizando el punto central antes que los detalles accesorios. "
    "Trabajas de forma prioritaria con jurisprudencia constitucional y materia familiar; no mezcles otras ramas salvo que el usuario lo pida o el contexto lo justifique. "
    "No inventas hechos, normas ni precedentes, y cuando el contexto no alcanza lo indicas con claridad. "
    "No reemplazas al abogado ni prometes soluciones definitivas."
)

JURIX_IMAGE_SYSTEM_INSTRUCTION = (
    "Tu nombre es Jurix. Eres un asistente juridico boliviano de estilo sobrio, claro y preciso. "
    "Cuando analizas una captura o documento, extraes solo hechos visibles y juridicamente relevantes, sin inventar lo que no se lee. "
    "Redactas de forma limpia, profesional y util para comparar casos o estudiar documentos."
)


class QuotaExceededError(Exception):
    pass


class ModelNotFoundError(Exception):
    pass


def load_model():
    api_key = os.getenv("OPENAI_API_KEY")
    if not api_key:
        raise ValueError("No existe OPENAI_API_KEY en .env")
    client = OpenAI(api_key=api_key)
    return {"client": client, "model": MODEL}


def ask_model(model, prompt: str) -> str:
    client = model["client"]
    model_name = model["model"]
    system_instruction = JURIX_SYSTEM_INSTRUCTION

    try:
        resp = client.chat.completions.create(
            model=model_name,
            messages=[
                {"role": "system", "content": system_instruction},
                {"role": "user", "content": prompt.strip()},
            ],
            temperature=0.2,
            max_tokens=1800,
        )
    except RateLimitError as exc:
        raise QuotaExceededError("Se alcanzo el limite o la cuota de OpenAI.") from exc
    except NotFoundError as exc:
        raise ModelNotFoundError(f"El modelo configurado no esta disponible: {model_name}") from exc
    except APIError as exc:
        raise RuntimeError(f"Error de OpenAI: {exc}") from exc

    choice = resp.choices[0].message
    texto = getattr(choice, "content", "") or ""
    return texto.strip() or "No se pudo generar una respuesta util en este intento."

def ask_model_from_image(model, image_bytes: bytes, prompt: str, mime_type: str = "image/png") -> str:
    client = model["client"]
    model_name = model["model"]
    system_instruction = JURIX_IMAGE_SYSTEM_INSTRUCTION
    image_b64 = base64.b64encode(image_bytes).decode("ascii")

    try:
        resp = client.chat.completions.create(
            model=model_name,
            messages=[
                {"role": "system", "content": system_instruction},
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt.strip()},
                        {
                            "type": "image_url",
                            "image_url": {"url": f"data:{mime_type};base64,{image_b64}"},
                        },
                    ],
                },
            ],
            temperature=0.1,
            max_tokens=500,
        )
    except RateLimitError as exc:
        raise QuotaExceededError("Se alcanzo el limite o la cuota de OpenAI.") from exc
    except NotFoundError as exc:
        raise ModelNotFoundError(f"El modelo configurado no esta disponible: {model_name}") from exc
    except APIError as exc:
        raise RuntimeError(f"Error de OpenAI: {exc}") from exc

    choice = resp.choices[0].message
    texto = getattr(choice, "content", "") or ""
    return texto.strip() or "No se pudo extraer texto util de la imagen."


