import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { Card } from "@/components/ui/card";
import { Card as AlertCard } from "@/components/ui/card";
import { confirmDestructive, toastError, toastSuccess } from "@/lib/alerts";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Trash, Eye, Download, ExternalLink, X, MessageSquare, Clock, AlertCircle } from "lucide-react";

interface CaseDocument {
  id: string;
  file_name: string;
  file_url: string;
  document_type: string;
}

interface CaseComment {
  id: string;
  content: string;
  created_at: string;
  user_id: string;
}

interface CaseReminder {
  id: string;
  title: string;
  description: string;
  reminder_date: string;
  reminder_type: string;
  priority: string;
  is_completed: boolean;
}

interface CaseData {
  id: string;
  title: string;
  code: string;
  area: string;
  status: string;
  description: string;
  created_at: string;
  honorarios?: number | null;
  clients: {
    id: string;
    full_name: string;
  } | null;
  documents: CaseDocument[];
}

export default function CaseDetail() {
  const { id } = useParams();
  const [caseData, setCaseData] = useState<CaseData | null>(null);
  const [loading, setLoading] = useState(true);
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [documentType, setDocumentType] = useState("Evidencia");
  const [previewDocument, setPreviewDocument] = useState<CaseDocument | null>(null);
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editData, setEditData] = useState<Partial<CaseData> | null>(null);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  
  // Estados para comentarios y recordatorios
  const [comments, setComments] = useState<CaseComment[]>([]);
  const [reminders, setReminders] = useState<CaseReminder[]>([]);
  const [newComment, setNewComment] = useState("");
  const [showReminderForm, setShowReminderForm] = useState(false);
  const [newReminder, setNewReminder] = useState({
    title: "",
    description: "",
    reminder_date: "",
    reminder_type: "general",
    priority: "normal"
  });
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    loadCase();
  }, [id]);

  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(null), 3800);
    return () => clearTimeout(timer);
  }, [feedback]);

  // Función auxiliar para extraer la ruta del objeto
  function getStoragePath(fileUrlOrPath: string): string {
    // Si es una ruta simple (cases/id/file.pdf), retornarla
    if (fileUrlOrPath.startsWith('cases/')) {
      return fileUrlOrPath;
    }
    
    // Si contiene "documents/cases/", extraer desde "cases/"
    const match = fileUrlOrPath.match(/documents\/(cases\/.+)/);
    if (match) {
      return match[1];
    }
    
    // Si contiene solo "cases/", extraer desde ahí
    const match2 = fileUrlOrPath.match(/(cases\/.+)/);
    if (match2) {
      return match2[1];
    }
    
    // Fallback
    return fileUrlOrPath;
  }

  // Cargar vista previa al abrir el modal
  useEffect(() => {
    let currentBlobUrl: string | null = null;
    let cancelled = false;

    async function loadPreview(fileUrlOrPath: string) {
      setPreviewLoading(true);
      setPreviewError(null);
      try {
        const storagePath = getStoragePath(fileUrlOrPath);
        
        // PRIORIDAD: Descargar y usar blob URL (Chrome no bloquea blob URLs)
        // Es más seguro y compatible que signed URLs
        const dl = await supabase.storage.from("documents").download(storagePath);

        if (dl.error) throw dl.error;

        const url = URL.createObjectURL(dl.data);
        currentBlobUrl = url;
        if (!cancelled) {
          setPreviewSrc(url);
        } else {
          URL.revokeObjectURL(url);
        }
        console.log("Preview loaded via blob URL");
      } catch (e: any) {
        console.error("Error de previsualización:", e);
        // FALLBACK: Intentar con signed URL
        try {
          const storagePath = getStoragePath(fileUrlOrPath);
          const { data, error } = await supabase.storage
            .from("documents")
            .createSignedUrl(storagePath, 60 * 60);

          if (error) throw error;
          if (!cancelled) setPreviewSrc(data.signedUrl);
        } catch (fallbackError: any) {
          console.error("Fallback error:", fallbackError);
          if (!cancelled) setPreviewError(fallbackError?.message || "No se pudo cargar la vista previa");
        }
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    }

    if (!previewDocument) {
      setPreviewSrc(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }

    loadPreview(previewDocument.file_url);

    return () => {
      cancelled = true;
      if (currentBlobUrl) URL.revokeObjectURL(currentBlobUrl);
    };
  }, [previewDocument]);

  // Cargar datos del caso
  async function loadCase() {
    if (!id) {
      setLoading(false);
      return;
    }

    setLoading(true);

    try {
      // Obtener usuario actual
      const { data: { user } } = await supabase.auth.getUser();
      setCurrentUser(user);

      const { data: caseData, error: caseError } = await supabase
        .from("cases")
        .select(`*, clients(id, full_name)`)
        .eq("id", id)
        .single();

      if (caseError) throw caseError;

      const { data: docs, error: docsError } = await supabase
        .from("documents")
        .select("*")
        .eq("case_id", id);

      if (docsError) throw docsError;

      if (docs && docs.length > 0) {
        for (const doc of docs) {
          if (doc.file_url && doc.file_url.includes('/public/')) {
              const newPath = getStoragePath(doc.file_url);
              if (newPath !== doc.file_url) {
              const { error: migrationError } = await supabase
                .from("documents")
                .update({ file_url: newPath })
                .eq("id", doc.id);
              if (migrationError) {
                console.error("Migration error:", migrationError);
              } else {
                doc.file_url = newPath;
              }
            }
          }
        }
      }

      // Cargar comentarios
      const { data: commentsData, error: commentsError } = await supabase
        .from("case_comments")
        .select("*")
        .eq("case_id", id)
        .order("created_at", { ascending: false });

      if (commentsError) console.error("Error loading comments:", commentsError);

      // Cargar recordatorios
      const { data: remindersData, error: remindersError } = await supabase
        .from("case_reminders")
        .select("*")
        .eq("case_id", id)
        .order("reminder_date", { ascending: true });

      if (remindersError) console.error("Error loading reminders:", remindersError);

      setCaseData({
        ...caseData,
        documents: docs || []
      });

      setComments(commentsData || []);
      setReminders(remindersData || []);
    } catch (error: any) {
      console.error("Error loading case:", error);
    } finally {
      setLoading(false);
    }
  }

  // Agregar comentario
  async function handleAddComment() {
    if (!newComment.trim() || !id || !currentUser) {
      setFeedback({ type: "error", message: "Por favor escribe un comentario." });
      return;
    }

    try {
      const { data, error } = await supabase
        .from("case_comments")
        .insert({
          case_id: id,
          user_id: currentUser.id,
          content: newComment
        })
        .select()
        .single();

      if (error) throw error;

      setComments([data, ...comments]);
      setNewComment("");
      setFeedback({ type: "success", message: "Comentario agregado." });
      toastSuccess("Comentario agregado.");
    } catch (error: any) {
      setFeedback({ type: "error", message: "Error al agregar comentario." });
      toastError("No se pudo agregar el comentario.");
    }
  }

  // Eliminar comentario
  async function handleDeleteComment(commentId: string) {
    const confirmed = await confirmDestructive({
      title: "¿Eliminar este comentario?",
      confirmButtonText: "Sí, eliminar",
    });
    if (!confirmed) return;

    try {
      const { error } = await supabase
        .from("case_comments")
        .delete()
        .eq("id", commentId);

      if (error) throw error;

      setComments(comments.filter(c => c.id !== commentId));
      setFeedback({ type: "success", message: "Comentario eliminado." });
      toastSuccess("Comentario eliminado.");
    } catch (error: any) {
      setFeedback({ type: "error", message: "Error al eliminar comentario." });
      toastError("No se pudo eliminar el comentario.");
    }
  }

  // Agregar recordatorio
  async function handleAddReminder() {
    if (!newReminder.title || !newReminder.reminder_date || !id || !currentUser) {
      setFeedback({ type: "error", message: "Completa todos los campos del recordatorio." });
      return;
    }

    try {
      // Convertir datetime-local a ISO string válido
      const reminderDateTime = new Date(newReminder.reminder_date);
      
      if (isNaN(reminderDateTime.getTime())) {
        setFeedback({ type: "error", message: "Selecciona una fecha y hora válida." });
        return;
      }

      const { data, error } = await supabase
        .from("case_reminders")
        .insert({
          case_id: id,
          user_id: currentUser.id,
          title: newReminder.title,
          description: newReminder.description,
          reminder_date: reminderDateTime.toISOString(),
          reminder_type: newReminder.reminder_type,
          priority: newReminder.priority,
          is_completed: false
        })
        .select()
        .single();

      if (error) throw error;

      setReminders([...reminders, data]);
      setNewReminder({
        title: "",
        description: "",
        reminder_date: "",
        reminder_type: "general",
        priority: "normal"
      });
      setShowReminderForm(false);
      setFeedback({ type: "success", message: "Recordatorio agregado." });
      toastSuccess("Recordatorio agregado.");
    } catch (error: any) {
      console.error("Error al agregar recordatorio:", error);
      setFeedback({ type: "error", message: "No se pudo agregar el recordatorio." });
      toastError("No se pudo agregar el recordatorio.");
    }
  }

  // Marcar recordatorio como completado
  async function handleCompleteReminder(reminderId: string) {
    try {
      const reminder = reminders.find(r => r.id === reminderId);
      const { error } = await supabase
        .from("case_reminders")
        .update({ is_completed: !reminder?.is_completed })
        .eq("id", reminderId);

      if (error) throw error;

      setReminders(reminders.map(r => 
        r.id === reminderId ? { ...r, is_completed: !r.is_completed } : r
      ));
    } catch (error: any) {
      setFeedback({ type: "error", message: "Error al actualizar recordatorio." });
    }
  }

  // Eliminar recordatorio
  async function handleDeleteReminder(reminderId: string) {
    const confirmed = await confirmDestructive({
      title: "¿Eliminar este recordatorio?",
      confirmButtonText: "Sí, eliminar",
    });
    if (!confirmed) return;

    try {
      const { error } = await supabase
        .from("case_reminders")
        .delete()
        .eq("id", reminderId);

      if (error) throw error;

      setReminders(reminders.filter(r => r.id !== reminderId));
      setFeedback({ type: "success", message: "Recordatorio eliminado." });
      toastSuccess("Recordatorio eliminado.");
    } catch (error: any) {
      setFeedback({ type: "error", message: "Error al eliminar recordatorio." });
      toastError("No se pudo eliminar el recordatorio.");
    }
  }

  // Subir un documento
  async function handleDocumentUpload() {
    if (!documentFile) {
      setFeedback({ type: "error", message: "Por favor, selecciona un archivo." });
      return;
    }

    if (!id) {
      setFeedback({ type: "error", message: "ID del caso no disponible." });
      return;
    }

    const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png'];
    if (!allowedTypes.includes(documentFile.type)) {
      setFeedback({ type: "error", message: "Tipo de archivo no permitido. Solo PDF, JPEG o PNG." });
      return;
    }

    const maxSize = 10 * 1024 * 1024;
    if (documentFile.size > maxSize) {
      setFeedback({ type: "error", message: "Archivo demasiado grande. Máximo 10MB." });
      return;
    }

    const timestamp = Date.now();
    const fileExtension = documentFile.name.split(".").pop();
    const uniqueFileName = `${timestamp}.${fileExtension}`;
    const filePath = `cases/${id}/${uniqueFileName}`;

    const { error } = await supabase.storage
      .from("documents")
      .upload(filePath, documentFile);

    if (error) {
      setFeedback({ type: "error", message: "Error al subir el documento." });
      return;
    }

    const { error: insertError } = await supabase.from("documents").insert({
      case_id: id,
      file_name: documentFile.name,
      file_url: filePath,
      document_type: documentType,
    });

    if (insertError) {
      setFeedback({ type: "error", message: "Error al guardar el documento." });
      return;
    }

    setFeedback({ type: "success", message: "Documento subido correctamente." });
    setDocumentFile(null);
    loadCase();
  }

  // Eliminar documento
  async function handleDocumentDelete(documentId: string, storageUrl: string) {
    const confirmed = await confirmDestructive({
      title: "¿Eliminar este documento?",
      confirmButtonText: "Sí, eliminar",
    });
    if (!confirmed) return;

    try {
      const storagePath = getStoragePath(storageUrl);

      const { error: storageError } = await supabase.storage
        .from("documents")
        .remove([storagePath]);

      if (storageError) throw storageError;

      const { error: deleteError } = await supabase
        .from("documents")
        .delete()
        .eq("id", documentId);

      if (deleteError) throw deleteError;

      setFeedback({ type: "success", message: "Documento eliminado." });
      toastSuccess("Documento eliminado.");
      loadCase();
    } catch (error: any) {
      setFeedback({ type: "error", message: "Error al eliminar el documento." });
      toastError("No se pudo eliminar el documento.");
    }
  }

  // Descargar documento
  async function handleDownloadDocument(fileUrlOrPath: string, filename: string) {
    try {
      const storagePath = getStoragePath(fileUrlOrPath);

      const { data, error } = await supabase.storage
        .from("documents")
        .createSignedUrl(storagePath, 60 * 60, { download: true });

      if (error) throw error;
      window.open(data.signedUrl, "_blank");
    } catch (error: any) {
      setFeedback({ type: "error", message: "Error al descargar el documento." });
    }
  }

  // Iniciar edición
  function startEdit() {
    setEditData(caseData);
    setIsEditing(true);
  }

  // Cancelar edición
  function cancelEdit() {
    setIsEditing(false);
    setEditData(null);
  }

  // Guardar cambios
  async function saveChanges() {
    if (!editData || !id) return;

    try {
      const { error } = await supabase
        .from("cases")
        .update({
          title: editData.title,
          description: editData.description,
          status: editData.status,
          area: editData.area,
          honorarios: editData.honorarios,
        })
        .eq("id", id);

      if (error) throw error;

      setCaseData((prev) => (prev ? { ...prev, ...editData } : prev));
      setIsEditing(false);
      setEditData(null);
      setFeedback({ type: "success", message: "Caso actualizado correctamente." });
      toastSuccess("Caso actualizado.");
    } catch (error: any) {
      setFeedback({ type: "error", message: "Error al actualizar el caso." });
      toastError("No se pudo actualizar el caso.");
    }
  }

  if (loading) return <div className="p-6">Cargando caso...</div>;
  if (!caseData) return <div className="p-6">Caso no encontrado.</div>;

  const displayData = isEditing && editData ? editData : caseData;

  return (
    <div className="p-6 space-y-6">
      <div className="flex justify-between items-center">
        <h1 className="text-3xl font-bold">{displayData.title}</h1>
        {!isEditing && (
          <Button onClick={startEdit} variant="outline">
            Editar caso
          </Button>
        )}
      </div>

      {feedback && (
        <AlertCard
          className={`p-4 border-l-4 ${
            feedback.type === "success"
              ? "border-green-500 bg-green-50 dark:bg-green-950/40"
              : "border-red-500 bg-red-50 dark:bg-red-950/40"
          }`}
        >
          <p
            className={`text-sm ${
              feedback.type === "success"
                ? "text-green-700 dark:text-green-300"
                : "text-red-700 dark:text-red-300"
            }`}
          >
            {feedback.message}
          </p>
        </AlertCard>
      )}

      <p className="text-gray-400">Código del caso: <b>{caseData.code}</b></p>

      <Card className="p-6 space-y-4">
        <div className="flex justify-between items-center">
          <h2 className="text-xl font-semibold">Información del caso</h2>
          {isEditing && (
            <div className="flex gap-2">
              <Button size="sm" onClick={saveChanges} className="bg-green-600 hover:bg-green-700">
                Guardar
              </Button>
              <Button size="sm" onClick={cancelEdit} variant="outline">
                Cancelar
              </Button>
            </div>
          )}
        </div>

        {!isEditing ? (
          <div className="space-y-2 text-sm">
            <p><b>Área:</b> {caseData.area}</p>
            <p><b>Estado:</b> <Badge>{caseData.status}</Badge></p>
            <p><b>Cliente:</b> {caseData.clients?.full_name || "Sin asignar"}</p>
            <p><b>Descripción:</b> {caseData.description || "—"}</p>
            <p><b>Monto de Honorarios:</b> {caseData.honorarios ? `$${caseData.honorarios.toLocaleString()}` : "—"}</p>

            <p><b>Fecha de creación:</b>  
              {new Date(caseData.created_at).toLocaleString()}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <Label>Título del caso</Label>
              <Input
                value={editData?.title || ""}
                onChange={(e) => setEditData({ ...editData!, title: e.target.value })}
                placeholder="Título del caso"
              />
            </div>

            <div>
              <Label>Área</Label>
              <Input
                value={editData?.area || ""}
                onChange={(e) => setEditData({ ...editData!, area: e.target.value })}
                placeholder="Ej: Derecho civil"
              />
            </div>

            <div>
              <Label>Estado</Label>
              <select
                className="w-full border rounded p-2 bg-background"
                value={editData?.status || ""}
                onChange={(e) => setEditData({ ...editData!, status: e.target.value })}
              >
                <option value="ACTIVO">Activo</option>
                <option value="PENDIENTE">Pendiente</option>
                <option value="ARCHIVADO">Archivado</option>
                <option value="CERRADO">Cerrado</option>
              </select>
            </div>

            <div>
              <Label>Descripción</Label>
              <textarea
                className="w-full border rounded p-2 bg-background"
                rows={3}
                value={editData?.description || ""}
                onChange={(e) => setEditData({ ...editData!, description: e.target.value })}
                placeholder="Descripción del caso"
              />
            </div>

            <div>
              <Label>Monto de Honorarios</Label>
              <Input
                type="number"
                value={editData?.honorarios || ""}
                onChange={(e) => setEditData({ ...editData!, honorarios: e.target.value ? parseInt(e.target.value) : null })}
                placeholder="Ej: 5000"
              />
            </div>
          </div>
        )}
      </Card>

      {/* Sección para subir documentos */}
      {caseData.status !== "CERRADO" && (
        <Card className="p-6 space-y-4">
          <h2 className="text-xl font-semibold">Subir documento</h2>

          <div className="space-y-2">
            <Label>Tipo de documento</Label>
            <select
              className="border rounded p-2 w-full"
              value={documentType}
              onChange={(e) => setDocumentType(e.target.value)}
            >
              <option value="Evidencia">Evidencia</option>
              <option value="Prueba">Prueba adicional</option>
              <option value="Acta de Cierre">Acta de cierre</option>
              <option value="JURIX">JURIX</option>
            </select>
          </div>

          <div className="space-y-2">
            <Label>Selecciona un archivo</Label>
            <Input
              type="file"
              onChange={(e) => e.target.files && setDocumentFile(e.target.files[0])}
            />
          </div>

          <Button className="mt-4" onClick={handleDocumentUpload}>
            Subir documento
          </Button>
        </Card>
      )}

      {/* Lista de documentos del caso */}
      <Card className="p-6 space-y-4">
        <h2 className="text-xl font-semibold">Documentos del caso</h2>

        <div className="space-y-4">
          {caseData.documents?.length === 0 ? (
            <p className="text-gray-400">No hay documentos disponibles.</p>
          ) : (
            caseData.documents.map((doc: CaseDocument) => (
              <div key={doc.id} className="flex justify-between items-center p-3 border rounded hover:bg-gray-50 dark:hover:bg-gray-800">
                <div className="flex-1">
                  <p className="font-medium text-sm">{doc.file_name}</p>
                  <p className="text-xs text-gray-500">{doc.document_type}</p>
                </div>
                <div className="flex gap-2">
                  {doc.file_name.endsWith(".pdf") && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setPreviewDocument(doc)}
                    >
                      <Eye className="h-4 w-4" /> Ver
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => handleDocumentDelete(doc.id, doc.file_url)}
                  >
                    <Trash className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </Card>

      {/* Sección de Recordatorios */}
      <Card className="p-6 space-y-4">
        <div className="flex justify-between items-center">
          <div className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-orange-500" />
            <h2 className="text-xl font-semibold">Recordatorios ({reminders.filter(r => !r.is_completed).length})</h2>
          </div>
          <Button size="sm" onClick={() => setShowReminderForm(!showReminderForm)} variant="outline">
            + Nuevo recordatorio
          </Button>
        </div>

        {showReminderForm && (
          <div className="p-4 border rounded-lg space-y-3 bg-blue-50 dark:bg-blue-950">
            <Input
              placeholder="Título del recordatorio"
              value={newReminder.title}
              onChange={(e) => setNewReminder({ ...newReminder, title: e.target.value })}
            />
            <textarea
              className="w-full border rounded p-2 bg-background"
              placeholder="Descripción (opcional)"
              rows={2}
              value={newReminder.description}
              onChange={(e) => setNewReminder({ ...newReminder, description: e.target.value })}
            />
            <div className="flex gap-2">
              <Input
                type="datetime-local"
                value={newReminder.reminder_date}
                onChange={(e) => setNewReminder({ ...newReminder, reminder_date: e.target.value })}
              />
              <select
                className="border rounded p-2 bg-background"
                value={newReminder.reminder_type}
                onChange={(e) => setNewReminder({ ...newReminder, reminder_type: e.target.value })}
              >
                <option value="general">General</option>
                <option value="hearing">Audiencia</option>
                <option value="deadline">Plazo</option>
                <option value="payment">Pago</option>
              </select>
              <select
                className="border rounded p-2 bg-background"
                value={newReminder.priority}
                onChange={(e) => setNewReminder({ ...newReminder, priority: e.target.value })}
              >
                <option value="low">Baja</option>
                <option value="normal">Normal</option>
                <option value="high">Alta</option>
                <option value="urgent">Urgente</option>
              </select>
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={handleAddReminder} className="bg-green-600 hover:bg-green-700">
                Guardar
              </Button>
              <Button size="sm" onClick={() => setShowReminderForm(false)} variant="outline">
                Cancelar
              </Button>
            </div>
          </div>
        )}

        <div className="space-y-2">
          {reminders.length === 0 ? (
            <p className="text-gray-400 text-sm">No hay recordatorios.</p>
          ) : (
            reminders.map((reminder) => (
              <div
                key={reminder.id}
                className={`p-3 border rounded flex justify-between items-start ${
                  reminder.is_completed ? "bg-gray-100 dark:bg-gray-800 opacity-60" : ""
                } ${reminder.priority === "urgent" ? "border-red-500" : reminder.priority === "high" ? "border-orange-500" : ""}`}
              >
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={reminder.is_completed}
                      onChange={() => handleCompleteReminder(reminder.id)}
                      className="cursor-pointer"
                    />
                    <p className={`font-medium text-sm ${reminder.is_completed ? "line-through" : ""}`}>
                      {reminder.title}
                    </p>
                    <Badge variant="outline" className="text-xs">
                      {reminder.reminder_type}
                    </Badge>
                    <Badge
                      variant="outline"
                      className={`text-xs ${
                        reminder.priority === "urgent"
                          ? "bg-red-100 text-red-800"
                          : reminder.priority === "high"
                          ? "bg-orange-100 text-orange-800"
                          : ""
                      }`}
                    >
                      {reminder.priority}
                    </Badge>
                  </div>
                  {reminder.description && (
                    <p className="text-xs text-gray-500 mt-1">{reminder.description}</p>
                  )}
                  <p className="text-xs text-gray-400 mt-1">
                    {new Date(reminder.reminder_date).toLocaleString()}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => handleDeleteReminder(reminder.id)}
                >
                  <Trash className="h-4 w-4" />
                </Button>
              </div>
            ))
          )}
        </div>
      </Card>

      {/* Sección de Comentarios */}
      <Card className="p-6 space-y-4">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-5 w-5 text-blue-500" />
          <h2 className="text-xl font-semibold">Comentarios ({comments.length})</h2>
        </div>

        <div className="flex gap-2">
          <Input
            placeholder="Escribe un comentario..."
            value={newComment}
            onChange={(e) => setNewComment(e.target.value)}
            onKeyPress={(e) => e.key === "Enter" && handleAddComment()}
          />
          <Button onClick={handleAddComment}>Comentar</Button>
        </div>

        <div className="space-y-3">
          {comments.length === 0 ? (
            <p className="text-gray-400 text-sm">No hay comentarios aún.</p>
          ) : (
            comments.map((comment) => (
              <div key={comment.id} className="p-3 border rounded bg-gray-50 dark:bg-gray-800">
                <div className="flex justify-between items-start">
                  <div className="flex-1">
                    <p className="text-sm">{comment.content}</p>
                    <p className="text-xs text-gray-400 mt-1">
                      {new Date(comment.created_at).toLocaleString()}
                    </p>
                  </div>
                  {currentUser?.id === comment.user_id && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleDeleteComment(comment.id)}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </Card>

      {/* Modal de vista previa PDF */}
      {previewDocument && previewDocument.file_name.endsWith(".pdf") && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <Card className={isMobile ? "w-full max-w-2xl" : "w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col"}>
            <div className="p-6 border-b flex justify-between items-center">
              <div>
                <h3 className="font-semibold text-lg">{previewDocument.file_name}</h3>
                <p className="text-sm text-muted-foreground mt-1">{previewDocument.document_type}</p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setPreviewDocument(null)}
              >
                <X className="h-5 w-5" />
              </Button>
            </div>

            {/* Contenido diferente para móvil vs desktop */}
            {isMobile ? (
              // MÓVIL: Solo botones
              <div className="p-6 space-y-4">
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                  <p className="text-sm text-blue-800">
                    ℹ️ La vista previa no está disponible en dispositivos móviles. Usa los botones de abajo para abrir en otra pestaña o descargar el documento.
                  </p>
                </div>
                <div className="flex gap-3 flex-col">
                  <Button
                    onClick={() => handleDownloadDocument(previewDocument.file_url, previewDocument.file_name)}
                    className="w-full"
                  >
                    <Download className="h-4 w-4 mr-2" />
                    Descargar PDF
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      const storagePath = getStoragePath(previewDocument.file_url);
                      supabase.storage
                        .from("documents")
                        .createSignedUrl(storagePath, 60 * 60)
                        .then(({ data }) => {
                          if (data?.signedUrl) window.open(data.signedUrl, '_blank');
                        });
                    }}
                    className="w-full"
                  >
                    <ExternalLink className="h-4 w-4 mr-2" />
                    Abrir en pestaña
                  </Button>
                </div>
              </div>
            ) : (
              // DESKTOP: Vista previa + botones
              <>
                <div className="flex-1 overflow-y-auto">
                  {previewLoading && (
                    <div className="p-6 text-sm text-muted-foreground">Cargando vista previa…</div>
                  )}
                  {!previewLoading && previewError && (
                    <div className="p-6 text-sm text-red-500">
                      No se pudo cargar la vista previa: {previewError}
                    </div>
                  )}
                  {!previewLoading && previewSrc && (
                    <iframe
                      src={previewSrc}
                      className="w-full h-[70vh]"
                      title="Vista previa del PDF"
                    />
                  )}
                </div>
                <div className="p-4 border-t flex gap-2">
                  {previewSrc && (
                    <Button variant="outline" onClick={() => window.open(previewSrc, '_blank')}>
                      <ExternalLink className="h-4 w-4 mr-2" />
                      Abrir en pestaña
                    </Button>
                  )}
                  <Button
                    onClick={() =>
                      handleDownloadDocument(previewDocument.file_url, previewDocument.file_name)
                    }
                  >
                    <Download className="h-4 w-4 mr-2" />
                    Descargar PDF
                  </Button>
                </div>
              </>
            )}
          </Card>
        </div>
      )}

    </div>
  );
}
