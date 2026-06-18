import { useEffect, useMemo, useRef, useState, FormEvent } from "react";
import { Send, Plus, MessageSquare, Trash2, Paperclip, FileText, X, PanelLeftClose, PanelLeftOpen, FolderPlus, Gavel, Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { askAssistant, buscarJurisprudenciaSimilar } from "@/lib/api";
import anime from "animejs";
import { AnimatePresence, motion } from "motion/react";
import gsap from "gsap";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import "@/styles/assistant.css";

type Msg = {
  id: string;
  role: "user" | "assistant";
  content: string;
  time: string;
  attachment?: ChatAttachment;
};

type ChatAttachment = {
  kind: "image" | "pdf" | "word" | "document";
  label: string;
  badge: string;
  name: string;
  previewUrl?: string;
};

type DBMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
};

type Conversation = { id: string; title: string; updated_at: string };

type SimilarResult = {
  filename: string;
  titulo?: string;
  tema_principal?: string;
  por_que_se_parece?: string;
  como_ayuda?: string;
  fragmento: string;
  score: number;
};

type SimilarSearchState = {
  conversationId: string | null;
  casoResumen: string;
  casoCompleto: string;
  resultados: SimilarResult[];
};

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";

// helpers
function hhmm(dateIso?: string) {
  const d = dateIso ? new Date(dateIso) : new Date();
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
function deriveTitle(text: string, max = 38) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max - 1) + "…" : clean || "Conversación";
}

function getPendingFileMeta(file: File | null) {
  if (!file) return null;

  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  const isImage = file.type.startsWith("image/");
  const isPdf = file.type === "application/pdf" || ext === "pdf";
  const isWord =
    file.type === "application/msword" ||
    file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    ext === "doc" ||
    ext === "docx";

  if (isImage) {
    return { kind: "image", label: "Imagen", badge: "IMG" } as const;
  }

  if (isPdf) {
    return { kind: "pdf", label: "Documento PDF", badge: "PDF" } as const;
  }

  if (isWord) {
    return { kind: "word", label: "Documento Word", badge: "DOC" } as const;
  }

  return { kind: "document", label: "Documento", badge: "FILE" } as const;
}

function createChatAttachment(file: File | null): ChatAttachment | undefined {
  if (!file) return undefined;
  const meta = getPendingFileMeta(file);
  if (!meta) return undefined;
  return {
    kind: meta.kind,
    label: meta.label,
    badge: meta.badge,
    name: file.name,
    previewUrl: meta.kind === "image" ? URL.createObjectURL(file) : undefined,
  };
}

function wantsToReopenSimilarResults(text: string) {
  const normalized = text.toLowerCase();
  return (
    normalized.includes("muestrame de nuevo") ||
    normalized.includes("muéstrame de nuevo") ||
    normalized.includes("muestrame otra vez") ||
    normalized.includes("muéstrame otra vez") ||
    normalized.includes("ver otra vez") ||
    normalized.includes("mostrar otra vez") ||
    normalized.includes("similares otra vez") ||
    normalized.includes("jurisprudencias similares")
  );
}

const sidebarVariants = {
  hidden: {
    x: -14,
    opacity: 0,
    scale: 0.995,
    filter: "blur(4px)",
  },
  visible: {
    x: 0,
    opacity: 1,
    scale: 1,
    filter: "blur(0px)",
  },
};

const sidebarInnerVariants = {
  hidden: { opacity: 0, y: 4 },
  visible: { opacity: 1, y: 0 },
};

const CASE_AREAS = [
  "General",
  "Familiar",
  "Penal",
  "Civil",
  "Laboral",
  "Constitucional",
  "Comercial",
  "Administrativo",
  "Tributario",
  "Agrario",
  "Ambiental",
] as const;

type CaseArea = (typeof CASE_AREAS)[number];

export default function Assistant() {
  const [userId, setUserId] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedConversation, setSelectedConversation] = useState<string | null>(null);

  const [messages, setMessages] = useState<Msg[]>([]);
  const [newMessage, setNewMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [booting, setBooting] = useState(true);

  // === layout ===
  const [showSidebar, setShowSidebar] = useState(true);
  const [sidebarInLayout, setSidebarInLayout] = useState(true);
  const [showPdfPanel, setShowPdfPanel] = useState(true);

  // === estados para PDF adjunto ===
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string>("");
  const [pendingCaseFile, setPendingCaseFile] = useState<File | null>(null);
  const [caseInputText, setCaseInputText] = useState("");
  const [caseSummary, setCaseSummary] = useState("");
  const [composerMode, setComposerMode] = useState<"compare" | "upload" | "study" | "expediente">("study");
  const [showComposerMenu, setShowComposerMenu] = useState(false);
  const [pdfResultados, setPdfResultados] = useState<SimilarResult[]>([]);
  const [lastSimilarSearch, setLastSimilarSearch] = useState<SimilarSearchState | null>(null);
  const [activeFilename, setActiveFilename] = useState<string | null>(null);
  const [typingMessageId, setTypingMessageId] = useState<string | null>(null);
  const [pendingCasePreviewUrl, setPendingCasePreviewUrl] = useState("");
  const [isCaseSummaryExpanded, setIsCaseSummaryExpanded] = useState(false);
  const [expedienteTitle, setExpedienteTitle] = useState("");
  const [expedienteArea, setExpedienteArea] = useState<CaseArea>("General");
  const [expedienteDescription, setExpedienteDescription] = useState("");
  const [expedienteNotes, setExpedienteNotes] = useState("");
  const [expedienteStatus, setExpedienteStatus] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [expedienteSaving, setExpedienteSaving] = useState(false);

  const listRef = useRef<HTMLDivElement>(null);
  const convListRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);

  // anti-duplicados y control de envío
  const seenIds = useRef<Set<string>>(new Set());
  const sendingRef = useRef(false);
  const pendingFileMeta = useMemo(() => getPendingFileMeta(pendingCaseFile), [pendingCaseFile]);
  const hasReusableSimilarResults = !!(
    lastSimilarSearch &&
    lastSimilarSearch.conversationId === selectedConversation &&
    (lastSimilarSearch.casoResumen || lastSimilarSearch.resultados.length)
  );

  function pushIfNew(m: {
    id: string;
    role: "user" | "assistant";
    content: string;
    created_at?: string;
  }) {
    if (seenIds.current.has(m.id)) return;
    seenIds.current.add(m.id);
    setMessages((prev) => [
      ...prev,
      { id: m.id, role: m.role, content: m.content, time: hhmm(m.created_at) },
    ]);
  }

  function logErr(tag: string, e: any) {
    console.error(`[${tag}]`, {
      message: e?.message,
      code: e?.code,
      details: e?.details,
      hint: e?.hint,
      full: e,
    });
  }

  function upsertMessage(id: string, content: string) {
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? { ...m, content } : m))
    );
  }

  async function animateAssistantReply(messageId: string, fullText: string) {
    if (typingTimerRef.current) {
      window.clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }

    setTypingMessageId(messageId);

    const text = fullText || "";
    if (!text) {
      upsertMessage(messageId, "");
      setTypingMessageId(null);
      return;
    }

    const chunkSize = text.length > 1600 ? 18 : text.length > 900 ? 12 : 8;
    const delay = text.length > 1600 ? 10 : 18;

    await new Promise<void>((resolve) => {
      let index = 0;

      const tick = () => {
        index = Math.min(index + chunkSize, text.length);
        upsertMessage(messageId, text.slice(0, index));

        if (index >= text.length) {
          typingTimerRef.current = null;
          setTypingMessageId(null);
          resolve();
          return;
        }

        typingTimerRef.current = window.setTimeout(tick, delay);
      };

      tick();
    });
  }

  // ===== INIT usuario =====
  useEffect(() => {
    (async () => {
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      if (error) console.error(error);
      setUserId(user?.id ?? null);
      const metaName =
        (user?.user_metadata as any)?.display_name ||
        (user?.user_metadata as any)?.full_name ||
        user?.email?.split("@")[0] ||
        "";

      if (user?.id) {
        const { data: prof } = await supabase
          .from("profiles")
          .select("display_name")
          .eq("id", user.id)
          .maybeSingle();

        setDisplayName(prof?.display_name?.trim() || metaName);
      } else {
        setDisplayName(metaName);
      }
      setBooting(false);
    })();
  }, []);

  // ===== cargar conversaciones =====
  useEffect(() => {
    if (!userId) return;
    fetchConversations();
  }, [userId]);

  useEffect(() => {
    if (!lastSimilarSearch) return;
    if (lastSimilarSearch.conversationId !== selectedConversation) {
      setShowPdfPanel(false);
    }
  }, [selectedConversation, lastSimilarSearch]);

  async function fetchConversations() {
    const { data, error } = await supabase
      .from("ai_conversations")
      .select("id, title, updated_at")
      .order("updated_at", { ascending: false });
    if (error) return logErr("fetchConversations", error);
    setConversations(data as Conversation[]);
    if (!selectedConversation && data?.length) setSelectedConversation(data[0].id);
  }

  // ===== animaciones =====
  useEffect(() => {
    listRef.current?.scrollTo({
      top: listRef.current.scrollHeight,
      behavior: "smooth",
    });
    if (!messages.length) return;
    const lastId = messages[messages.length - 1]?.id;
    const el = document.querySelector(`[data-msg-id="${lastId}"]`) as HTMLElement | null;
    if (!el) return;
    anime({
      targets: el,
      opacity: [0, 1],
      translateY: [10, 0],
      duration: 350,
      easing: "easeOutQuad",
    });
  }, [messages.length, loading]);

  useEffect(() => {
    if (!convListRef.current) return;
    const items = convListRef.current.querySelectorAll(".conv-item");
    anime({
      targets: items,
      opacity: [0, 1],
      translateY: [6, 0],
      delay: anime.stagger(40),
      duration: 280,
      easing: "easeOutQuad",
    });
  }, [conversations.length]);

  useEffect(() => {
    if (!loading) return;
    const anim = anime({
      targets: "#thinking-dots",
      opacity: [
        { value: 0.2, duration: 250 },
        { value: 1, duration: 250 },
      ],
      easing: "easeInOutSine",
      direction: "alternate",
      loop: true,
    });
    return () => anim.pause();
  }, [loading]);

  useEffect(() => {
    if (!shellRef.current) return;
    const tl = gsap.timeline({ repeat: -1, yoyo: true });
    tl.to(shellRef.current, {
      "--orb-x": "72%",
      "--orb-y": "18%",
      duration: 6,
      ease: "sine.inOut",
    });
    tl.to(shellRef.current, {
      "--orb-x": "58%",
      "--orb-y": "42%",
      duration: 6,
      ease: "sine.inOut",
    });
    return () => {
      tl.kill();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (typingTimerRef.current) {
        window.clearTimeout(typingTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!pendingCaseFile || !pendingCaseFile.type.startsWith("image/")) {
      setPendingCasePreviewUrl("");
      return;
    }

    const objectUrl = URL.createObjectURL(pendingCaseFile);
    setPendingCasePreviewUrl(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [pendingCaseFile]);

  const title = useMemo(() => {
    if (!selectedConversation) return "Conversación";
    return conversations.find((c) => c.id === selectedConversation)?.title || "Conversación";
  }, [selectedConversation, conversations]);

  // ===== mensajes + realtime =====
  useEffect(() => {
    if (!selectedConversation || !userId) {
      setMessages([]);
      seenIds.current = new Set();
      return;
    }
    loadMessages(selectedConversation);

    const channel = supabase
      .channel(`room_ai:${selectedConversation}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "ai_messages",
          filter: `conversation_id=eq.${selectedConversation}`,
        },
        (payload: any) => pushIfNew(payload.new as DBMessage)
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedConversation, userId]);

  async function loadMessages(conversationId: string) {
    const { data, error } = await supabase
      .from("ai_messages")
      .select("id, role, content, created_at")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true });
    if (error) return logErr("loadMessages", error);
    const list = (data as DBMessage[]).map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      time: hhmm(m.created_at),
    }));
    setMessages(list);
    seenIds.current = new Set((data as DBMessage[]).map((m) => m.id));
  }

  // ===== nueva conversación =====
  async function handleNewConversation() {
    if (!userId) return;
    const { data, error } = await supabase
      .from("ai_conversations")
      .insert([{ user_id: userId, title: "Nueva conversación" }])
      .select("id, title, updated_at")
      .single();
    if (error) return logErr("handleNewConversation", error);

    setConversations((prev) => [data as Conversation, ...prev]);
    setSelectedConversation(data!.id);
    setMessages([]);
    seenIds.current = new Set();
    setLastSimilarSearch(null);
    setPdfResultados([]);
    setShowPdfPanel(false);
    anime({
      targets: ".new-conv-btn",
      scale: [1, 1.06, 1],
      duration: 300,
      easing: "easeInOutQuad",
    });
  }

  // ===== borrar conversación (sin window.confirm) =====
  async function handleDeleteConversation(id: string) {
    try {
      await supabase.from("ai_messages").delete().eq("conversation_id", id).throwOnError();
      await supabase.from("ai_conversations").delete().eq("id", id).throwOnError();
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (selectedConversation === id) {
        setSelectedConversation(conversations.find((c) => c.id !== id)?.id ?? null);
        setMessages([]);
        seenIds.current = new Set();
        setLastSimilarSearch(null);
        setPdfResultados([]);
        setShowPdfPanel(false);
      }
    } catch (e) {
      logErr("handleDeleteConversation", e);
      alert("No se pudo eliminar. Revisa políticas RLS.");
    }
  }

  // ===== historial (memoria) =====
  function buildHistory() {
    return messages.slice(-20).map((m) => ({ role: m.role, content: m.content }));
  }

  function reopenSimilarResults() {
    if (!lastSimilarSearch || lastSimilarSearch.conversationId !== selectedConversation) return;
    setPdfResultados(lastSimilarSearch.resultados);
    setShowPdfPanel(true);
  }

  function clearSimilarComparison() {
    setLastSimilarSearch(null);
    setPdfResultados([]);
    setShowPdfPanel(false);
    setActiveFilename(null);
  }

  function handleSidebarToggle() {
    if (showSidebar) {
      setShowSidebar(false);
      return;
    }

    setSidebarInLayout(true);
    requestAnimationFrame(() => {
      setShowSidebar(true);
    });
  }

  // ===== enviar mensaje normal =====
  async function handleSend(e: FormEvent) {
    e.preventDefault();
    const isChatWithAttachment = composerMode !== "compare" && !!pendingCaseFile;
    const chatAttachment = isChatWithAttachment ? createChatAttachment(pendingCaseFile) : undefined;
    const content = newMessage.trim() || (isChatWithAttachment ? "Resume y explica el documento o captura adjunta." : "");
    if (!content || loading || !userId || sendingRef.current) return;

    if (wantsToReopenSimilarResults(content) && hasReusableSimilarResults) {
      setMessages((prev) => [
        ...prev,
        { id: crypto.randomUUID(), role: "user", content, time: hhmm() },
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: "VolvÃ­ a abrir el panel anterior de jurisprudencias similares.",
          time: hhmm(),
        },
      ]);
      setNewMessage("");
      reopenSimilarResults();
      return;
    }

    sendingRef.current = true;
    const wasEmpty = messages.length === 0;
    let convId = selectedConversation;

    try {
      if (composerMode === "study") {
        setShowPdfPanel(false);
      }

      if (!convId) {
        const { data } = await supabase
          .from("ai_conversations")
          .insert([{ user_id: userId, title: "Conversación" }])
          .select("id, title, updated_at")
          .single()
          .throwOnError();
        convId = data!.id;
        setConversations((prev) => [data as Conversation, ...prev]);
        setSelectedConversation(convId);
      }

      // UI optimista
      const tempId = crypto.randomUUID();
      setMessages((prev) => [...prev, { id: tempId, role: "user", content, time: hhmm(), attachment: chatAttachment }]);
      setNewMessage("");
      setLoading(true);

      // Insert real del usuario
      const { data: userRow } = await supabase
        .from("ai_messages")
        .insert([{ conversation_id: convId, role: "user", content }])
        .select("id, role, content, created_at")
        .single()
        .throwOnError();

      if (userRow) {
        seenIds.current.add(userRow.id);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempId
              ? {
                  id: userRow.id,
                  role: userRow.role,
                  content: userRow.content,
                  time: hhmm(userRow.created_at),
                }
              : m
          )
        );
      }

      // Renombrar conversación con el primer mensaje
      if (wasEmpty && convId) {
        const newTitle = deriveTitle(content);
        await supabase.from("ai_conversations").update({ title: newTitle }).eq("id", convId).throwOnError();
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, title: newTitle } : c))
        );
      }

      // Llamar backend con memoria
      const history = buildHistory();
      let questionForAssistant = content;

      if (isChatWithAttachment && pendingCaseFile) {
        const analysis = await buscarJurisprudenciaSimilar({
          file: pendingCaseFile,
          topK: 5,
        });
        const resumenAdjunto = (analysis.caso_resumen || "").trim();
        if (resumenAdjunto) {
          setCaseSummary(resumenAdjunto);
          questionForAssistant =
            `Contexto extraido del archivo adjunto:\n${resumenAdjunto}\n\nPregunta del usuario: ${content}`;
        }
      }

      const respuesta = await askAssistant({
        pregunta: questionForAssistant,
        history,
        filename: activeFilename,
        display_name: displayName,
      });

      const tempAssistantId = crypto.randomUUID();
      setMessages((prev) => [
        ...prev,
        { id: tempAssistantId, role: "assistant", content: "", time: hhmm() },
      ]);

      await animateAssistantReply(tempAssistantId, respuesta);

      const { data: botRow } = await supabase
        .from("ai_messages")
        .insert([{ conversation_id: convId, role: "assistant", content: respuesta }])
        .select("id, role, content, created_at")
        .single()
        .throwOnError();

      if (botRow) {
        seenIds.current.add(botRow.id);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempAssistantId
              ? {
                  id: botRow.id,
                  role: botRow.role,
                  content: botRow.content,
                  time: hhmm(botRow.created_at),
                  attachment: m.attachment,
                }
              : m
          )
        );
      }

      fetchConversations();
      if (isChatWithAttachment) {
        setPendingCaseFile(null);
        setShowPdfPanel(false);
        setPdfResultados([]);
      }
    } catch (err: any) {
      logErr("handleSend", err);
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: `Ocurrió un error: ${err?.message || "desconocido"}${err?.details ? ` · ${err.details}` : ""}`,
          time: hhmm(),
        },
      ]);
    } finally {
      setLoading(false);
      sendingRef.current = false;
    }
  }

  // ===== Adjuntar PDF (botón clip) =====
  function handleAttachClick() {
    setComposerMode("upload");
    setShowComposerMenu(false);
    fileInputRef.current?.click();
  }

  function setCaseFileFromInput(file: File | null) {
    if (!file) return;

    const isPdf = file.type === "application/pdf";
    const isImage = file.type.startsWith("image/");

    if (!isPdf && !isImage) {
      setPdfError("Solo se permiten archivos PDF o imagen.");
      setPendingCaseFile(null);
      return;
    }

    setPdfError("");
    setPendingCaseFile(file);
  }

  async function handleCaseFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] || null;
    if (!file) return;
    setCaseFileFromInput(file);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handleCasePaste(e: React.ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    const items = Array.from(e.clipboardData?.items || []);
    const imageItem = items.find((item) => item.type.startsWith("image/"));
    if (!imageItem) return;

    const blob = imageItem.getAsFile();
    if (!blob) return;

    e.preventDefault();
    const extension = blob.type.split("/")[1] || "png";
    const file = new File([blob], `captura-${Date.now()}.${extension}`, {
      type: blob.type,
    });
    setCaseFileFromInput(file);
  }

  function handleSelectComposerMode(mode: "compare" | "upload" | "study" | "expediente") {
    setComposerMode(mode);
    setShowComposerMenu(false);
    if (mode === "study") {
      setShowPdfPanel(false);
    }
  }

  function clearPendingCaseFile() {
    setPendingCaseFile(null);
    if (!caseInputText.trim()) {
      setComposerMode("study");
    }
  }

  function resetExpedienteForm() {
    setExpedienteTitle("");
    setExpedienteArea("General");
    setExpedienteDescription("");
    setExpedienteNotes("");
    setExpedienteStatus(null);
  }

  async function uploadCaseDocument(caseId: string, file: File) {
    const timestamp = Date.now();
    const fileExtension = file.name.split(".").pop() || "pdf";
    const uniqueFileName = `${timestamp}.${fileExtension}`;
    const filePath = `cases/${caseId}/${uniqueFileName}`;

    const { error: uploadError } = await supabase.storage.from("documents").upload(filePath, file);
    if (uploadError) throw uploadError;

    const { error: insertError } = await supabase.from("documents").insert({
      case_id: caseId,
      file_name: file.name,
      file_url: filePath,
    });
    if (insertError) throw insertError;
  }

  async function handleExpedienteSubmit() {
    const title = expedienteTitle.trim();
    const description = expedienteDescription.trim();

    if (!title) {
      setExpedienteStatus({ type: "error", message: "El título del expediente es obligatorio." });
      return;
    }

    if (!userId) {
      setExpedienteStatus({ type: "error", message: "Debes iniciar sesión para registrar expedientes." });
      return;
    }

    setExpedienteSaving(true);
    setExpedienteStatus(null);

    try {
      const code = `EXP-${Math.floor(Math.random() * 999)
        .toString()
        .padStart(3, "0")}`;

      const { data: createdCase, error: caseError } = await supabase
        .from("cases")
        .insert({
          code,
          title,
          description: description || null,
          area: expedienteArea,
          client_id: null,
          responsible_id: userId,
          status: "ABIERTO",
          honorarios: null,
          task_notes: expedienteNotes.trim() || null,
        })
        .select("id, code, title")
        .single();

      if (caseError || !createdCase) throw caseError || new Error("No se pudo crear el expediente.");

      if (pendingCaseFile) {
        const allowedTypes = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
        if (!allowedTypes.includes(pendingCaseFile.type)) {
          throw new Error("El archivo adjunto debe ser PDF, JPG, PNG o WEBP.");
        }
        await uploadCaseDocument(createdCase.id, pendingCaseFile);
      }

      setExpedienteStatus({
        type: "success",
        message: `Expediente ${createdCase.code} guardado en ${createdCase.title}.`,
      });
      resetExpedienteForm();
      clearPendingCaseFile();
      setComposerMode("study");
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo guardar el expediente.";
      setExpedienteStatus({ type: "error", message });
    } finally {
      setExpedienteSaving(false);
    }
  }

  // ===== Buscar jurisprudencia similar por texto, PDF o imagen =====
  async function handlePdfSearch(file?: File) {
    setPdfResultados([]);
    const targetFile = file || pendingCaseFile;
    const textoCaso = caseInputText.trim();
    if (!targetFile && !textoCaso) {
      setPdfError("Primero escribe el caso o adjunta un PDF o imagen.");
      return;
    }

    try {
      setPdfLoading(true);
      setPdfError("");

      const data = await buscarJurisprudenciaSimilar({
        file: targetFile,
        textoCaso,
        topK: 10,
      });
      const resumen: string = data.caso_resumen || "";
      const raw: SimilarResult[] = data.resultados || [];

      // quitar duplicados por filename y quedarnos con el score más alto
      const map = new Map<string, SimilarResult>();
      for (const r of raw) {
        const prev = map.get(r.filename);
        if (!prev || r.score > prev.score) {
          map.set(r.filename, r);
        }
      }
      const resultados = Array.from(map.values())
        .sort((a, b) => b.score - a.score)
        .slice(0, 5);

      const sourceLabel = targetFile
        ? targetFile.type === "application/pdf"
          ? `PDF cargado: ${targetFile.name}`
          : `Captura cargada: ${targetFile.name}`
        : `Caso escrito: ${textoCaso.slice(0, 120)}${textoCaso.length > 120 ? "..." : ""}`;

      setPdfResultados(resultados);
      setLastSimilarSearch({
        conversationId: selectedConversation,
        casoResumen: resumen,
        casoCompleto: resumen,
        resultados,
      });
      setShowPdfPanel(true);

      // Texto resumen para el chat (recortado)
      const resumenCorto = resumen.length > 900 ? resumen.slice(0, 900) + " […]" : resumen;

      const cuerpoResultados = resultados
        .map((r, idx) => {
          const frag = r.fragmento.length > 600 ? r.fragmento.slice(0, 600) + " […]" : r.fragmento;
          return `${idx + 1}. **${r.filename}** (score: ${r.score.toFixed(4)})\n${frag}`;
        })
        .join("\n\n");

      const fuenteLabel = targetFile
        ? targetFile.type === "application/pdf"
          ? "el PDF adjunto"
          : "la imagen adjunta"
        : "el texto del caso";

      let texto = `He analizado ${fuenteLabel}.\n\n`;

      if (resumenCorto) {
        texto += `Resumen del caso detectado:\n${resumenCorto}\n\n`;
      }

      if (!resultados.length) {
        texto += `No se encontraron jurisprudencias similares en la base de datos.`;
      } else {
        texto += `Jurisprudencias más similares (puedes abrirlas al lado derecho y trabajar con una):\n\n${cuerpoResultados}`;
      }

      const tempAssistantId = crypto.randomUUID();
      const assistantText = resumen
        ? resultados.length
          ? `Caso detectado:\n\n${resumen.length > 420 ? `${resumen.slice(0, 420).trim()}...` : resumen}\n\nLas jurisprudencias similares están en el panel derecho.`
          : `Caso detectado:\n\n${resumen.length > 420 ? `${resumen.slice(0, 420).trim()}...` : resumen}\n\nNo se encontraron jurisprudencias similares.`
        : resultados.length
          ? "Caso detectado. Las jurisprudencias similares están en el panel derecho."
          : "Caso detectado. No se encontraron jurisprudencias similares.";

      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "user",
          content: sourceLabel,
          time: hhmm(),
        },
        {
          id: tempAssistantId,
          role: "assistant",
          content: "",
          time: hhmm(),
        },
      ]);

      await animateAssistantReply(tempAssistantId, assistantText);

      setPendingCaseFile(null);
      setCaseInputText("");
      setComposerMode("study");
      setShowComposerMenu(false);
      setActiveFilename(null);
    } catch (err: any) {
      console.error(err);
      setPdfError(err.message || "Ocurrió un error al procesar el caso.");
    } finally {
      setPdfLoading(false);
    }
  }

  // ===== MODO ESTUDIO con una jurisprudencia =====
  function handleStudyWithCase(result: SimilarResult) {
    setActiveFilename(result.filename);
    const modo = `### Modo estudio: Caso cargado vs ${result.filename}

**¿Qué significa esto para tu caso?**
Puedo ayudarte a comparar los hechos, la parte resolutiva y el razonamiento de la sentencia **${result.filename}** con tu caso concreto.

Empieza con una pregunta, por ejemplo:
- ¿Qué argumentos puedo tomar de esta sentencia?
- ¿Cómo adapto este razonamiento a mi caso?
- ¿Qué normas cita el Tribunal en esta decisión?

Cuando estés listo, escribe tu pregunta abajo y trabajamos paso a paso.`;

    setMessages((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        role: "assistant",
        content: modo,
        time: hhmm(),
      },
    ]);
  }

  async function handleComposerSubmit(e: FormEvent) {
    e.preventDefault();

    if (composerMode === "compare") {
      await handlePdfSearch();
      return;
    }

    if (composerMode === "expediente") {
      await handleExpedienteSubmit();
      return;
    }

    await handleSend(e);
  }

  if (booting) {
    return (
      <div className="h-[calc(100vh-8rem)] flex items-center justify-center text-muted-foreground">
        Cargando…
      </div>
    );
  }

  return (
    <div
      ref={shellRef}
      className={`assistant-shell ${sidebarInLayout ? "" : "no-sidebar"} ${
        pdfResultados.length && showPdfPanel ? "has-pdf-panel" : ""
      }`}
    >
      <div className="assistant-aurora" aria-hidden="true" />
      {/* Sidebar de conversaciones */}
      <AnimatePresence initial={false} mode="wait" onExitComplete={() => setSidebarInLayout(false)}>
      {showSidebar && (
      <motion.aside
        className="sidebar"
        variants={sidebarVariants}
        initial="hidden"
        animate="visible"
        exit="hidden"
        transition={{ duration: 0.38, ease: [0.25, 0.1, 0.25, 1] }}
      >
        <motion.div
          className="sidebar-header"
          variants={sidebarInnerVariants}
          initial="hidden"
          animate="visible"
          exit="hidden"
          transition={{ delay: 0.05, duration: 0.24, ease: "easeOut" }}
        >
          <button className="new-conv-btn btn-primary" onClick={handleNewConversation}>
            <Plus className="icon" /> Nueva conversación
          </button>
        </motion.div>

        <motion.div
          ref={convListRef}
          className="sidebar-list"
          variants={sidebarInnerVariants}
          initial="hidden"
          animate="visible"
          exit="hidden"
          transition={{ delay: 0.08, duration: 0.26, ease: "easeOut" }}
        >
          {conversations.map((c) => (
            <div
              key={c.id}
              className={`conv-item row ${selectedConversation === c.id ? "row-active" : ""}`}
            >
              <button onClick={() => setSelectedConversation(c.id)} className="row-main" title="Abrir conversación">
                <div className="row-title">
                  <MessageSquare className="icon muted" />
                  <div className="row-text">
                    <h3 className="title">{c.title}</h3>
                    <p className="subtitle">Chat legal</p>
                    <p className="time">{hhmm(c.updated_at)}</p>
                  </div>
                </div>
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteConversation(c.id);
                }}
                className="row-action danger"
                title="Eliminar conversación"
              >
                <Trash2 className="icon" />
              </button>
            </div>
          ))}
          {!conversations.length && <div className="empty">No tienes conversaciones aún.</div>}
        </motion.div>
      </motion.aside>
      )}
      </AnimatePresence>

      {/* Chat principal */}
      <main className="chat">
        <header className="chat-header">
          <div className="chat-header-main">
            <div>
              <h2>Asistente Jurídico IA</h2>
              <p>
                Conversación sobre <span className="hl">{title}</span>
              </p>
            </div>
          </div>

          <div className="chat-header-actions">
            {hasReusableSimilarResults && (
              <>
                <motion.button
                  type="button"
                  className="comparison-action-btn"
                  onClick={reopenSimilarResults}
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.98 }}
                >
                  Ver similares otra vez
                </motion.button>
                <motion.button
                  type="button"
                  className="comparison-action-btn comparison-action-btn-danger"
                  onClick={clearSimilarComparison}
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.98 }}
                >
                  Limpiar comparación
                </motion.button>
              </>
            )}
            <motion.button
              type="button"
              className="sidebar-toggle-btn"
              onClick={handleSidebarToggle}
              whileHover={{ y: -1, scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              title={showSidebar ? "Ocultar chats" : "Mostrar chats"}
            >
              {showSidebar ? <PanelLeftClose className="icon" /> : <PanelLeftOpen className="icon" />}
              <span>{showSidebar ? "Chats" : "Abrir chats"}</span>
            </motion.button>
          </div>
        </header>

        <div ref={listRef} className="chat-stream">
          {messages.map((m) => (
            <div key={m.id} className={`line ${m.role === "user" ? "right" : "left"}`}>
              <div
                data-msg-id={m.id}
                className={`bubble ${m.role === "user" ? "bubble-user" : "bubble-assistant"} ${
                  typingMessageId === m.id ? "bubble-typing" : ""
                }`}
              >
                {m.role === "assistant" ? (
                  <div className="content ai-content">
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        h1: (props) => <h2 {...props} className="ai-heading ai-h1" />,
                        h2: (props) => <h3 {...props} className="ai-heading ai-h2" />,
                        h3: (props) => <h4 {...props} className="ai-heading ai-h3" />,
                        a: (props) => <a {...props} target="_blank" rel="noopener noreferrer" />,
                      }}
                    >
                      {m.content}
                    </ReactMarkdown>
                  </div>
                ) : (
                  <div className="content">
                    {m.attachment && (
                      <div className={`chat-attachment chat-attachment-${m.attachment.kind}`}>
                        {m.attachment.previewUrl ? (
                          <img src={m.attachment.previewUrl} alt={m.attachment.name} className="chat-attachment-preview" />
                        ) : (
                          <span className={`chat-file-icon chat-file-icon-${m.attachment.kind}`}>
                            {m.attachment.badge}
                          </span>
                        )}
                        <span className="chat-attachment-copy">
                          <span className="chat-attachment-name">{m.attachment.name}</span>
                          <span className="chat-attachment-kind">{m.attachment.label}</span>
                        </span>
                      </div>
                    )}
                    <div>{m.content}</div>
                  </div>
                )}

                <div className="stamp">{m.time}</div>
              </div>
            </div>
          ))}

          {loading && (
            <div className="thinking">
              El asistente está pensando…{" "}
              <span id="thinking-dots" className="dots">
                ···
              </span>
            </div>
          )}
        </div>

        {/* Panel lateral de resultados de PDF (derecha) */}
        {pdfResultados.length > 0 && showPdfPanel && (
          <motion.aside
            className="pdf-results-panel"
            initial={{ x: 20, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            transition={{ duration: 0.28, ease: "easeOut" }}
          >
            <div className="pdf-results-header">
              <h4>Jurisprudencias similares</h4>
              <button
                type="button"
                className="pdf-results-close"
                onClick={() => setShowPdfPanel(false)}
                title="Ocultar panel"
              >
                ×
              </button>
            </div>

            {false && caseSummary && (
              <div className="case-summary-card">
                <p className="case-summary-label">Caso detectado</p>
                <p className={`case-summary-text ${isCaseSummaryExpanded ? "expanded" : "collapsed"}`}>{caseSummary}</p>
                {caseSummary.length > 280 && (
                  <button
                    type="button"
                    className="case-summary-toggle"
                    onClick={() => setIsCaseSummaryExpanded((prev) => !prev)}
                  >
                    {isCaseSummaryExpanded ? "Ver menos" : "Ver más"}
                  </button>
                )}
              </div>
            )}

            <div className="pdf-results-body">
              {pdfResultados.map((r, idx) => (
                <div key={idx} className="pdf-result-card">
                  <div className="pdf-result-header">
                    <span className="pdf-result-index">{idx + 1}.</span>
                    <span className="pdf-result-file" title={r.titulo || r.filename}>
                      {r.titulo || r.filename}
                    </span>
                    <span className="pdf-result-score">{r.score.toFixed(4)}</span>
                  </div>
                  {r.tema_principal && (
                    <div className="pdf-result-explainer">
                      <span className="pdf-result-label">Tema principal</span>
                      <p className="pdf-result-explainer-text">{r.tema_principal}</p>
                    </div>
                  )}
                  {r.por_que_se_parece && (
                    <div className="pdf-result-explainer">
                      <span className="pdf-result-label">Por qué se parece</span>
                      <p className="pdf-result-explainer-text">{r.por_que_se_parece}</p>
                    </div>
                  )}
                  {r.como_ayuda && (
                    <div className="pdf-result-explainer">
                      <span className="pdf-result-label">Cómo ayuda</span>
                      <p className="pdf-result-explainer-text">{r.como_ayuda}</p>
                    </div>
                  )}
                  <details className="pdf-result-fragment-box">
                    <summary>Ver fragmento original</summary>
                  <p className="pdf-result-fragment">
                    {r.fragmento.length > 160 ? r.fragmento.slice(0, 160) + " […]" : r.fragmento}
                  </p>
                  </details>
                  <div className="pdf-result-actions">
                    <a
                      className="pdf-result-link"
                      href={`${API_URL}/pdf/${encodeURIComponent(r.filename)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Ver PDF
                    </a>
                    <button type="button" className="pdf-study-btn" onClick={() => handleStudyWithCase(r)}>
                      Trabajar con esta
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </motion.aside>
        )}

        <footer className="composer">
          <form onSubmit={handleComposerSubmit} className="composer-stack">
            <div className="composer-shell">
              <div className="composer-left">
                <button
                  type="button"
                  className="composer-plus-btn"
                  onClick={() => setShowComposerMenu((v) => !v)}
                  title="Opciones"
                >
                  <Plus className="icon" />
                </button>

                {showComposerMenu && (
                  <div className="composer-menu">
                    <button type="button" className="composer-menu-item" onClick={() => handleSelectComposerMode("compare")}>
                      <FileText className="icon" />
                      <span>Comparar caso</span>
                    </button>
                    <button
                      type="button"
                      className="composer-menu-item"
                      onClick={() => {
                        handleSelectComposerMode("upload");
                        fileInputRef.current?.click();
                      }}
                    >
                      <Paperclip className="icon" />
                      <span>Subir PDF o imagen</span>
                    </button>
                    <button type="button" className="composer-menu-item" onClick={() => handleSelectComposerMode("study")}>
                      <MessageSquare className="icon" />
                      <span>Modo estudio</span>
                    </button>
                    <button type="button" className="composer-menu-item" onClick={() => handleSelectComposerMode("expediente")}>
                      <Gavel className="icon" />
                      <span>Registrar expediente</span>
                    </button>
                  </div>
                )}

                {composerMode === "compare" && (
                  <span className="composer-chip">
                    <FileText className="icon" />
                    Comparar caso
                    <button type="button" className="composer-chip-close" onClick={() => handleSelectComposerMode("study")}>
                      <X className="icon" />
                    </button>
                  </span>
                )}

                {composerMode === "expediente" && (
                  <span className="composer-chip">
                    <FolderPlus className="icon" />
                    Registrar expediente
                    <button type="button" className="composer-chip-close" onClick={() => handleSelectComposerMode("study")}>
                      <X className="icon" />
                    </button>
                  </span>
                )}

                {pendingCaseFile && pendingFileMeta && (
                  <div className={`composer-attachment composer-attachment-${pendingFileMeta.kind}`} title={pendingCaseFile.name}>
                    {pendingCasePreviewUrl ? (
                      <img src={pendingCasePreviewUrl} alt={pendingCaseFile.name} className="composer-attachment-preview" />
                    ) : (
                      <span className={`composer-file-icon composer-file-icon-${pendingFileMeta.kind}`}>
                        {pendingFileMeta.badge}
                      </span>
                    )}
                    <span className="composer-attachment-copy">
                      <span className="composer-attachment-name">{pendingCaseFile.name}</span>
                      <span className="composer-attachment-kind">{pendingFileMeta.label}</span>
                    </span>
                    <button type="button" className="composer-chip-close" onClick={clearPendingCaseFile}>
                      <X className="icon" />
                    </button>
                  </div>
                )}
              </div>

              <input
                type="text"
                value={composerMode === "compare" ? caseInputText : newMessage}
                onChange={(e) =>
                  composerMode === "compare"
                    ? setCaseInputText(e.target.value)
                    : setNewMessage(e.target.value)
                }
                onPaste={handleCasePaste}
                placeholder={
                  composerMode === "compare"
                    ? "Describe los hechos del caso para buscar jurisprudencia similar..."
                    : composerMode === "upload"
                      ? "Adjunta un PDF o imagen y haz tu consulta..."
                      : composerMode === "expediente"
                        ? "Usa el formulario de expediente para registrar el caso..."
                      : "Pregunta sobre una sentencia o documento juridico..."
                }
                className="composer-input composer-input-main"
                disabled={composerMode === "expediente"}
              />

              <button
                type="submit"
                disabled={
                  loading ||
                  pdfLoading ||
                  composerMode === "expediente" ||
                  (composerMode === "compare"
                    ? !caseInputText.trim() && !pendingCaseFile
                    : !newMessage.trim() && !pendingCaseFile)
                }
                className="btn-primary send-btn"
                title={
                  composerMode === "compare"
                    ? "Buscar similares"
                    : composerMode === "expediente"
                      ? "Completa el expediente"
                      : "Enviar"
                }
              >
                <Send className="icon" />
              </button>
            </div>
          </form>

          {composerMode === "expediente" && (
            <div className="mt-3 rounded-[24px] border border-cyan-400/15 bg-slate-950/80 p-4 shadow-[0_20px_50px_rgba(0,0,0,0.28)]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="max-w-2xl">
                  <p className="text-xs font-semibold uppercase tracking-[0.22em] text-cyan-300">
                    Nuevo expediente
                  </p>
                  <h3 className="mt-1 text-lg font-semibold text-white">
                    Registrar caso por rama para comparación futura
                  </h3>
                  <p className="mt-1 text-sm text-slate-300">
                    Guarda el expediente con su rama, hechos, notas y un documento base para que luego pueda compararse con antecedentes del mismo tipo.
                  </p>
                </div>
                <button
                  type="button"
                  className="rounded-full border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-white/80 transition hover:bg-white/10"
                  onClick={() => handleSelectComposerMode("study")}
                >
                  Cerrar
                </button>
              </div>

              {expedienteStatus && (
                <div
                  className={`mt-4 rounded-2xl border px-4 py-3 text-sm ${
                    expedienteStatus.type === "success"
                      ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-100"
                      : "border-rose-400/20 bg-rose-400/10 text-rose-100"
                  }`}
                >
                  {expedienteStatus.message}
                </div>
              )}

              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <label className="grid gap-2">
                  <span className="text-sm font-medium text-slate-200">Título del expediente</span>
                  <input
                    type="text"
                    value={expedienteTitle}
                    onChange={(e) => setExpedienteTitle(e.target.value)}
                    placeholder="p.ej. Demanda de asistencia familiar"
                    className="rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-cyan-400/60"
                  />
                </label>

                <label className="grid gap-2">
                  <span className="text-sm font-medium text-slate-200">Rama</span>
                  <select
                    value={expedienteArea}
                    onChange={(e) => setExpedienteArea(e.target.value as CaseArea)}
                    className="rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-sm text-white outline-none focus:border-cyan-400/60"
                  >
                    {CASE_AREAS.map((area) => (
                      <option key={area} value={area}>
                        {area}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="grid gap-2 md:col-span-2">
                  <span className="text-sm font-medium text-slate-200">Hechos y contexto</span>
                  <textarea
                    value={expedienteDescription}
                    onChange={(e) => setExpedienteDescription(e.target.value)}
                    placeholder="Resume los hechos del caso, pretensión, partes y cualquier dato clave para la comparación."
                    className="min-h-28 rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-cyan-400/60"
                  />
                </label>

                <label className="grid gap-2 md:col-span-2">
                  <span className="text-sm font-medium text-slate-200">Notas internas</span>
                  <textarea
                    value={expedienteNotes}
                    onChange={(e) => setExpedienteNotes(e.target.value)}
                    placeholder="Observaciones, estrategia, riesgos o próximos pasos."
                    className="min-h-24 rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-cyan-400/60"
                  />
                </label>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-medium text-white transition hover:bg-white/10"
                  onClick={handleAttachClick}
                >
                  <Paperclip className="icon" />
                  Adjuntar PDF o imagen
                </button>

                <button
                  type="button"
                  className="inline-flex items-center gap-2 rounded-2xl bg-cyan-500 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={handleExpedienteSubmit}
                  disabled={expedienteSaving || !expedienteTitle.trim()}
                >
                  {expedienteSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderPlus className="h-4 w-4" />}
                  {expedienteSaving ? "Guardando expediente..." : "Guardar expediente"}
                </button>

                <button
                  type="button"
                  className="inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-transparent px-4 py-3 text-sm font-medium text-white/80 transition hover:bg-white/5"
                  onClick={() => {
                    resetExpedienteForm();
                    clearPendingCaseFile();
                  }}
                >
                  Limpiar
                </button>

                <span className="text-xs text-slate-400">
                  El documento base se guarda en <code>cases/</code> y queda asociado al expediente.
                </span>
              </div>
            </div>
          )}

          <div className="case-tools">
            <textarea
              value={caseInputText}
              onChange={(e) => setCaseInputText(e.target.value)}
              onPaste={handleCasePaste}
              placeholder="Pega o escribe el texto del caso para buscar jurisprudencia similar..."
              className="case-textarea"
              rows={3}
            />

            <div className="case-tools-actions">
              <button type="button" className="case-action-btn" onClick={handleAttachClick}>
                <Paperclip className="icon" />
                Adjuntar PDF o imagen
              </button>
              <button
                type="button"
                className="case-search-btn"
                onClick={() => handlePdfSearch()}
                disabled={pdfLoading}
              >
                {pdfLoading ? "Buscando..." : "Buscar similares"}
              </button>
            </div>

            {pendingCaseFile && (
              <div className="case-attachment-bar">
                <span className="case-attachment-name" title={pendingCaseFile.name}>
                  {pendingCaseFile.name}
                </span>
                <div className="case-attachment-actions">
                  <button
                    type="button"
                    className="pdf-bar-btn"
                    onClick={() => handlePdfSearch()}
                    disabled={pdfLoading}
                  >
                    {pdfLoading ? "Buscando..." : "Comparar caso"}
                  </button>
                  <button
                    type="button"
                    className="pdf-bar-close"
                    onClick={() => setPendingCaseFile(null)}
                    title="Quitar archivo"
                  >
                    Ã—
                  </button>
                </div>
              </div>
            )}
          </div>

          {pendingCaseFile && (
            <div className="pdf-bar">
              <span className="pdf-bar-name" title={pendingCaseFile.name}>
                {pendingCaseFile.name}
              </span>
              <button
                type="button"
                className="pdf-bar-btn"
                onClick={() => handlePdfSearch()}
                disabled={pdfLoading}
              >
                {pdfLoading ? "Comparando…" : "Comparar caso"}
              </button>
              <button type="button" className="pdf-bar-close" onClick={() => setPendingCaseFile(null)} title="Quitar archivo">
                ×
              </button>
            </div>
          )}

          <form onSubmit={handleSend} className="composer-form">
            <button
              type="button"
              className="attach-btn"
              onClick={handleAttachClick}
              title="Adjuntar caso en PDF"
            >
              <Paperclip className="icon" />
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,image/*"
              style={{ display: "none" }}
              onChange={handleCaseFileChange}
            />

            <input
              type="text"
              value={newMessage}
              onChange={(e) => setNewMessage(e.target.value)}
              placeholder="Escribe tu pregunta jurídica…"
              className="composer-input"
            />

            <button type="submit" disabled={!newMessage.trim() || loading} className="btn-primary send-btn" title="Enviar">
              <Send className="icon" />
            </button>
          </form>

          {pdfLoading && <p className="hint">Analizando PDF y buscando jurisprudencias similares…</p>}
          {pdfError && <p className="pdf-error-inline">{pdfError}</p>}

          <p className="hint">El asistente puede cometer errores. Verifica la información importante.</p>
        </footer>
      </main>
    </div>
  );
}
