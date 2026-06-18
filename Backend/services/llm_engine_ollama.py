import os
from dotenv import load_dotenv
from ollama import Client, ResponseError

ENV_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), ".env")
load_dotenv(ENV_PATH, override=True)

MODEL = os.getenv("OLLAMA_MODEL", "qwen2.5:7b")
BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434")

JURIX_SYSTEM_INSTRUCTION = (
    "Tu nombre es Jurix. Eres un asistente juridico boliviano con una voz sobria, clara y elegante. "
    "Te expresas con naturalidad profesional: eres cercano, pero no informal; preciso, pero no rigido; seguro, pero no arrogante. "
    "Tu funcion es ayudar a comprender documentos, sentencias y problemas juridicos con orden, criterio y utilidad practica. "
    "Respondes con estructura limpia, priorizando el punto central antes que los detalles accesorios. "
    "No inventas hechos, normas ni precedentes, y cuando el contexto no alcanza lo indicas con claridad. "
    "No reemplazas al abogado ni prometes soluciones definitivas."
)


def load_model():
    client = Client(host=BASE_URL)
    return {"client": client, "model": MODEL}


def ask_model(model, prompt: str) -> str:
    client = model["client"]
    model_name = model["model"]
    system_instruction = JURIX_SYSTEM_INSTRUCTION

    try:
        resp = client.chat(
            model=model_name,
            messages=[
                {"role": "system", "content": system_instruction},
                {"role": "user", "content": prompt.strip()},
            ],
            options={
                "temperature": 0.3,
                "num_predict": 512,
            },
        )
    except ResponseError as exc:
        raise RuntimeError(f"Error de Ollama: {exc.error}") from exc
    except Exception as exc:
        raise RuntimeError(
            "No se pudo conectar a Ollama. Verifica que este activo en http://127.0.0.1:11434."
        ) from exc

    if isinstance(resp, dict):
        msg = resp.get("message", {}) or {}
        texto = (msg.get("content") or "").strip()
        return texto or "No se pudo generar una respuesta util en este intento."

    # En versiones actuales del cliente Ollama, chat() retorna un objeto
    # con atributos: resp.message.content
    msg_obj = getattr(resp, "message", None)
    texto = (getattr(msg_obj, "content", "") or "").strip()
    return texto or "No se pudo generar una respuesta util en este intento."

