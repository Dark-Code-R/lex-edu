// src/lib/api.ts
const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:5000";

type ChatInput =
  | string
  | {
      content?: string;
      history?: { role: "user" | "assistant" | "system"; content: string }[];
      conversation_id?: string;
      pregunta?: string;
      display_name?: string;
    };

type AskAssistantInput = {
  pregunta: string;
  history?: { role: "user" | "assistant" | "system"; content: string }[];
  filename?: string | null;
  display_name?: string;
};

type SimilarResult = {
  filename: string;
  fragmento: string;
  score: number;
};

type BuscarJurisprudenciaInput = {
  file?: File | null;
  textoCaso?: string;
  topK?: number;
};

async function readJsonOrText(res: Response) {
  const text = await res.text().catch(() => "");
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    // ignore parse errors
  }
  return { text, json };
}

async function postJson(path: string, body: unknown) {
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const { text, json } = await readJsonOrText(res);
  if (!res.ok) {
    throw new Error(json?.error || json?.message || text || `HTTP ${res.status}`);
  }
  return json;
}

export async function preguntar(pregunta: string) {
  const json = await postJson("/preguntar", { pregunta });
  if (typeof json?.respuesta !== "string") {
    throw new Error("Respuesta invalida de /preguntar: falta la clave 'respuesta'.");
  }
  return json.respuesta;
}

export async function preguntarDoc(pregunta: string, filename: string) {
  const json = await postJson("/preguntar-doc", { pregunta, filename });
  const text = json?.respuesta ?? json?.response;
  if (typeof text !== "string") {
    throw new Error("Respuesta invalida de /preguntar-doc: falta la clave 'respuesta'.");
  }
  return text;
}

export async function chat(input: ChatInput) {
  const body =
    typeof input === "string"
      ? { pregunta: input }
      : {
          pregunta: input.pregunta ?? input.content ?? "",
          history: input.history ?? [],
          display_name: input.display_name ?? "",
        };

  const json = await postJson("/chat", body);
  if (typeof json?.response !== "string") {
    throw new Error("Respuesta invalida de /chat: falta la clave 'response'.");
  }
  return json.response;
}

function hasSpecificSentenceReference(text: string) {
  // Ejemplos: SCP/0102/2012, SCP_0102_2012, SCP-0102-2012
  return /\bSCP[\/_\-\s]?\d{3,4}[\/_\-\s]?\d{4}\b/i.test(text);
}

export async function askAssistant(input: AskAssistantInput) {
  const pregunta = (input.pregunta || "").trim();
  if (!pregunta) throw new Error("La pregunta no puede estar vacia.");

  if (input.filename) {
    return preguntarDoc(pregunta, input.filename);
  }

  if (hasSpecificSentenceReference(pregunta)) {
    return preguntar(pregunta);
  }

  return chat({ content: pregunta, history: input.history ?? [], display_name: input.display_name ?? "" });
}

export async function buscarJurisprudenciaSimilar(input: BuscarJurisprudenciaInput): Promise<{
  top_k?: number;
  fuente?: string;
  caso_resumen?: string;
  resultados: SimilarResult[];
}> {
  const topK = input.topK ?? 10;
  const textoCaso = (input.textoCaso || "").trim();
  const file = input.file ?? null;

  let resp: Response;

  if (file) {
    const formData = new FormData();
    const fieldName = file.type === "application/pdf" ? "pdf" : "image";
    formData.append(fieldName, file);
    formData.append("top_k", String(topK));

    resp = await fetch(`${API_URL}/buscar-jurisprudencia-similar`, {
      method: "POST",
      body: formData,
    });
  } else if (textoCaso) {
    resp = await fetch(`${API_URL}/buscar-jurisprudencia-similar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        texto_caso: textoCaso,
        top_k: topK,
      }),
    });
  } else {
    throw new Error("Debes enviar texto, PDF o imagen.");
  }

  const { text, json } = await readJsonOrText(resp);
  if (!resp.ok) {
    throw new Error(json?.error || json?.message || text || "Error al buscar jurisprudencias similares.");
  }

  return {
    top_k: json?.top_k,
    fuente: json?.fuente,
    caso_resumen: json?.caso_resumen || "",
    resultados: (json?.resultados || []) as SimilarResult[],
  };
}
