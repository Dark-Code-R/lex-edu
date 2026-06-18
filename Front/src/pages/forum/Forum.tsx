import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import toast from "react-hot-toast";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/lib/supabase";
import {
  ArrowRight,
  Bell,
  CalendarClock,
  Filter,
  LayoutPanelTop,
  MessageSquareText,
  Plus,
  RefreshCw,
  Scale,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";
import "@/styles/forum.css";

type CaseRow = {
  id: string;
  title?: string | null;
  code?: string | null;
  status?: string | null;
  area?: string | null;
  responsible_id?: string | null;
};

type ProfileRow = {
  id: string;
  display_name?: string | null;
};

type CaseTaskRow = {
  id: string;
  case_id?: string | null;
  title?: string | null;
  name?: string | null;
  description?: string | null;
  details?: string | null;
  body?: string | null;
  status?: string | null;
  stage?: string | null;
  column?: string | null;
  board_column?: string | null;
  state?: string | null;
  priority?: string | null;
  due_date?: string | null;
  created_at?: string | null;
  user_id?: string | null;
  responsible_id?: string | null;
  assigned_to?: string | null;
  assignee_id?: string | null;
  [key: string]: unknown;
};

type CaseCommentRow = {
  id: string;
  case_id?: string | null;
  content?: string | null;
  body?: string | null;
  created_at?: string | null;
  user_id?: string | null;
};

type CaseEventRow = {
  id: string;
  case_id?: string | null;
  title?: string | null;
  description?: string | null;
  event_type?: string | null;
  created_at?: string | null;
};

type CaseReminderRow = {
  id: string;
  case_id?: string | null;
  title?: string | null;
  description?: string | null;
  reminder_date?: string | null;
  priority?: string | null;
  is_completed?: boolean | null;
};

type KanbanColumnId = "todo" | "review" | "in_progress" | "done";

type KanbanTask = {
  id: string;
  caseId: string | null;
  title: string;
  description: string;
  status: KanbanColumnId;
  priority: string;
  dueDate: string | null;
  createdAt: string | null;
  caseTitle: string;
  caseCode: string;
  caseArea: string;
  responsibleName: string;
  raw: CaseTaskRow;
};

const columns: Array<{ id: KanbanColumnId; label: string; description: string }> = [
  { id: "todo", label: "Pendiente", description: "Trabajo aún no iniciado" },
  { id: "review", label: "En revisión", description: "Validación interna del equipo" },
  { id: "in_progress", label: "En progreso", description: "Seguimiento activo del bufete" },
  { id: "done", label: "Completada", description: "Acción ya ejecutada" },
];

const statusDbValue: Record<KanbanColumnId, string> = {
  todo: "pendiente",
  review: "en_revision",
  in_progress: "en_progreso",
  done: "completada",
};

function normalizeStatus(raw: string | null | undefined): KanbanColumnId {
  const value = (raw || "").toLowerCase();
  if (value.includes("review") || value.includes("revision") || value.includes("revisión") || value.includes("valid")) return "review";
  if (value.includes("progress") || value.includes("curso") || value.includes("proceso") || value.includes("trabaj")) return "in_progress";
  if (value.includes("done") || value.includes("complete") || value.includes("cerrad") || value.includes("resuelt")) return "done";
  return "todo";
}

function formatPriority(raw: string | null | undefined) {
  const value = (raw || "normal").trim();
  if (!value) return "Normal";
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

function formatRelativeDate(value?: string | null) {
  if (!value) return "Sin fecha";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Sin fecha";
  const diffMs = date.getTime() - Date.now();
  const diffDays = Math.round(diffMs / 86400000);
  if (diffDays === 0) return "Hoy";
  if (diffDays === 1) return "Mañana";
  if (diffDays === -1) return "Ayer";
  if (diffDays > 1) return `En ${diffDays} días`;
  return `Hace ${Math.abs(diffDays)} días`;
}

function formatTimestamp(value?: string | null) {
  if (!value) return "Sin registro";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Sin registro";
  return date.toLocaleString("es-BO", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function getStatusField(task?: CaseTaskRow | null) {
  if (!task) return "status";
  if (Object.prototype.hasOwnProperty.call(task, "status")) return "status";
  if (Object.prototype.hasOwnProperty.call(task, "stage")) return "stage";
  if (Object.prototype.hasOwnProperty.call(task, "column")) return "column";
  if (Object.prototype.hasOwnProperty.call(task, "board_column")) return "board_column";
  if (Object.prototype.hasOwnProperty.call(task, "state")) return "state";
  return "status";
}

function getResponsibleLabel(task: CaseTaskRow, relatedCase: CaseRow | null, profiles: Record<string, ProfileRow>) {
  const directResponsible = task.responsible_id || task.assignee_id || task.assigned_to || relatedCase?.responsible_id || task.user_id || null;
  if (!directResponsible) return "Sin responsable";
  return profiles[directResponsible]?.display_name || "Responsable asignado";
}

function mapTask(task: CaseTaskRow, casesById: Record<string, CaseRow>, profilesById: Record<string, ProfileRow>): KanbanTask {
  const rawStatus = task.status?.toString() || task.stage?.toString() || task.column?.toString() || task.board_column?.toString() || task.state?.toString() || "pendiente";
  const status = normalizeStatus(rawStatus);
  const caseId = task.case_id || null;
  const relatedCase = caseId ? casesById[caseId] || null : null;

  return {
    id: task.id,
    caseId,
    title: task.title?.trim() || task.name?.trim() || "Tarea sin título",
    description: task.description?.trim() || task.details?.trim() || task.body?.trim() || "Sin descripción interna.",
    status,
    priority: formatPriority(task.priority),
    dueDate: task.due_date || null,
    createdAt: task.created_at || null,
    caseTitle: relatedCase?.title || "Caso sin título",
    caseCode: relatedCase?.code || "Sin código",
    caseArea: relatedCase?.area || "Sin área",
    responsibleName: getResponsibleLabel(task, relatedCase, profilesById),
    raw: task,
  };
}

export default function Forum() {
  const [tasks, setTasks] = useState<CaseTaskRow[]>([]);
  const [casesById, setCasesById] = useState<Record<string, CaseRow>>({});
  const [profilesById, setProfilesById] = useState<Record<string, ProfileRow>>({});
  const [comments, setComments] = useState<CaseCommentRow[]>([]);
  const [events, setEvents] = useState<CaseEventRow[]>([]);
  const [reminders, setReminders] = useState<CaseReminderRow[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [caseFilter, setCaseFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [movingTaskId, setMovingTaskId] = useState<string | null>(null);
  const [newTask, setNewTask] = useState({
    caseId: "",
    title: "",
    description: "",
    priority: "normal",
    status: "todo" as KanbanColumnId,
  });

  async function loadBoard() {
    try {
      setLoading(true);
      setError(null);
      const { data: tasksData, error: tasksError } = await supabase.from("case_tasks").select("*").order("created_at", { ascending: false });
      if (tasksError) throw tasksError;
      const taskRows = (tasksData || []) as CaseTaskRow[];
      setTasks(taskRows);
      const caseIds = Array.from(new Set(taskRows.map((task) => task.case_id).filter(Boolean))) as string[];
      const casesQuery = supabase.from("cases").select("id,title,code,status,area,responsible_id").order("created_at", { ascending: false });
      const { data: casesData, error: casesError } = caseIds.length > 0 ? await casesQuery.in("id", caseIds) : await casesQuery.limit(100);
      if (casesError) throw casesError;
      const nextCases: Record<string, CaseRow> = {};
      ((casesData || []) as CaseRow[]).forEach((item) => { nextCases[item.id] = item; });
      setCasesById(nextCases);

      const profileIds = Array.from(new Set([
        ...taskRows.map((task) => task.responsible_id || task.assignee_id || task.assigned_to || task.user_id),
        ...(casesData || []).map((item: any) => item.responsible_id),
      ].filter(Boolean))) as string[];

      if (profileIds.length > 0) {
        const { data: profilesData, error: profilesError } = await supabase.from("profiles").select("id,display_name").in("id", profileIds);
        if (profilesError) throw profilesError;
        const nextProfiles: Record<string, ProfileRow> = {};
        ((profilesData || []) as ProfileRow[]).forEach((profile) => { nextProfiles[profile.id] = profile; });
        setProfilesById(nextProfiles);
      } else {
        setProfilesById({});
      }

      if (caseIds.length > 0) {
        const [commentsRes, eventsRes, remindersRes] = await Promise.all([
          supabase.from("case_comments").select("*").in("case_id", caseIds).order("created_at", { ascending: false }),
          supabase.from("case_events").select("*").in("case_id", caseIds).order("created_at", { ascending: false }),
          supabase.from("case_reminders").select("*").in("case_id", caseIds).order("reminder_date", { ascending: true }),
        ]);
        if (commentsRes.error) throw commentsRes.error;
        if (eventsRes.error) throw eventsRes.error;
        if (remindersRes.error) throw remindersRes.error;
        setComments((commentsRes.data || []) as CaseCommentRow[]);
        setEvents((eventsRes.data || []) as CaseEventRow[]);
        setReminders((remindersRes.data || []) as CaseReminderRow[]);
      } else {
        setComments([]);
        setEvents([]);
        setReminders([]);
      }

      setSelectedTaskId((current) => current || taskRows[0]?.id || null);
    } catch (loadError: any) {
      setError(loadError?.message || "No se pudo cargar colaboración.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadBoard(); }, []);
  useEffect(() => {
    const channel = supabase
      .channel("collaboration-board")
      .on("postgres_changes", { event: "*", schema: "public", table: "case_tasks" }, loadBoard)
      .on("postgres_changes", { event: "*", schema: "public", table: "case_comments" }, loadBoard)
      .on("postgres_changes", { event: "*", schema: "public", table: "case_events" }, loadBoard)
      .on("postgres_changes", { event: "*", schema: "public", table: "case_reminders" }, loadBoard)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  const mappedTasks = useMemo(() => tasks.map((task) => mapTask(task, casesById, profilesById)), [tasks, casesById, profilesById]);
  const filteredTasks = useMemo(() => {
    const query = search.trim().toLowerCase();
    return mappedTasks.filter((task) => {
      const matchesCase = caseFilter === "all" || task.caseId === caseFilter;
      const matchesQuery = !query || task.title.toLowerCase().includes(query) || task.description.toLowerCase().includes(query) || task.caseTitle.toLowerCase().includes(query) || task.caseCode.toLowerCase().includes(query) || task.responsibleName.toLowerCase().includes(query);
      return matchesCase && matchesQuery;
    });
  }, [mappedTasks, search, caseFilter]);
  const tasksByColumn = useMemo(() => columns.reduce<Record<KanbanColumnId, KanbanTask[]>>((acc, column) => {
    acc[column.id] = filteredTasks.filter((task) => task.status === column.id);
    return acc;
  }, { todo: [], review: [], in_progress: [], done: [] }), [filteredTasks]);

  const selectedTask = mappedTasks.find((task) => task.id === selectedTaskId) || filteredTasks[0] || null;
  const selectedCaseComments = comments.filter((comment) => comment.case_id && comment.case_id === selectedTask?.caseId);
  const selectedCaseEvents = events.filter((event) => event.case_id && event.case_id === selectedTask?.caseId);
  const selectedCaseReminders = reminders.filter((reminder) => reminder.case_id && reminder.case_id === selectedTask?.caseId && !reminder.is_completed);
  const caseOptions = Object.values(casesById).sort((a, b) => (a.title || "").localeCompare(b.title || "", "es"));

  const openCreateTask = () => {
    setIsCreating(true);
    setNewTask({ caseId: caseOptions[0]?.id || "", title: "", description: "", priority: "normal", status: "todo" });
  };

  async function createTask() {
    if (!newTask.caseId || !newTask.title.trim()) {
      toast.error("Selecciona un caso y escribe un título.");
      return;
    }
    try {
      setCreatingTask(true);
      const { data: authData } = await supabase.auth.getUser();
      const userId = authData.user?.id || null;
      const payload: Record<string, unknown> = {
        case_id: newTask.caseId,
        title: newTask.title.trim(),
        description: newTask.description.trim() || null,
        priority: newTask.priority,
        status: statusDbValue[newTask.status],
      };
      if (userId) payload.user_id = userId;
      const { error: insertError } = await supabase.from("case_tasks").insert([payload]);
      if (insertError) throw insertError;
      setIsCreating(false);
      toast.success("Tarea creada.");
      await loadBoard();
    } catch (createError: any) {
      toast.error(createError?.message || "No se pudo crear la tarea.");
    } finally {
      setCreatingTask(false);
    }
  }

  async function moveTask(task: KanbanTask, nextStatus: KanbanColumnId) {
    const field = getStatusField(task.raw);
    try {
      setMovingTaskId(task.id);
      const { error: updateError } = await supabase.from("case_tasks").update({ [field]: statusDbValue[nextStatus] }).eq("id", task.id);
      if (updateError) throw updateError;
      toast.success("Estado actualizado.");
      await loadBoard();
      setSelectedTaskId(task.id);
    } catch (moveError: any) {
      toast.error(moveError?.message || "No se pudo mover la tarea.");
    } finally {
      setMovingTaskId(null);
    }
  }

  return (
    <div className="collab-shell">
      <section className="collab-hero">
        <div className="collab-hero-copy">
          <span className="collab-eyebrow">JURIX · Colaboración interna</span>
          <h1 className="collab-title">Tablero de seguimiento del bufete</h1>
          <p className="collab-subtitle">Kanban simple para tareas por caso con detalle interno, comentarios y actividad del equipo.</p>
        </div>
        <div className="collab-kpis">
          <Card className="collab-kpi-card"><LayoutPanelTop className="h-5 w-5" /><strong>{mappedTasks.length}</strong><span>Tareas del tablero</span></Card>
          <Card className="collab-kpi-card"><Bell className="h-5 w-5" /><strong>{reminders.filter((item) => !item.is_completed).length}</strong><span>Recordatorios activos</span></Card>
          <Card className="collab-kpi-card"><MessageSquareText className="h-5 w-5" /><strong>{comments.length}</strong><span>Comentarios internos</span></Card>
        </div>
      </section>

      <Card className="collab-toolbar">
        <div className="collab-toolbar-group">
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por tarea, caso o responsable..." className="collab-search" />
          <div className="collab-select-wrap">
            <Filter className="h-4 w-4" />
            <select value={caseFilter} onChange={(event) => setCaseFilter(event.target.value)} className="collab-select">
              <option value="all">Todos los casos</option>
              {caseOptions.map((item) => <option key={item.id} value={item.id}>{item.title || item.code || item.id}</option>)}
            </select>
          </div>
        </div>
        <div className="collab-toolbar-actions">
          <Button variant="outline" onClick={loadBoard} className="collab-refresh"><RefreshCw className="mr-2 h-4 w-4" />Actualizar</Button>
          <Button onClick={openCreateTask} className="collab-create"><Plus className="mr-2 h-4 w-4" />Nueva tarea</Button>
        </div>
      </Card>

      {error && <Card className="collab-empty"><p>{error}</p></Card>}

      {loading ? (
        <Card className="collab-empty"><p>Cargando colaboración...</p></Card>
      ) : (
        <div className="collab-layout">
          <div className="collab-board-grid">
            {columns.map((column, index) => (
              <motion.section key={column.id} className="collab-column" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.26, delay: index * 0.05, ease: "easeOut" }}>
                <div className="collab-column-head">
                  <div><h2>{column.label}</h2><p>{column.description}</p></div>
                  <span className="collab-column-count">{tasksByColumn[column.id].length}</span>
                </div>
                <div className="collab-column-body">
                  {tasksByColumn[column.id].length === 0 ? (
                    <div className="collab-column-empty">{mappedTasks.length === 0 ? "Todavía no hay tareas. Crea la primera para empezar el tablero." : "No hay tareas en esta columna."}</div>
                  ) : (
                    tasksByColumn[column.id].map((task) => (
                      <motion.button key={task.id} type="button" className={`collab-task-card ${selectedTask?.id === task.id ? "is-active" : ""}`} onClick={() => setSelectedTaskId(task.id)} whileHover={{ y: -2 }} whileTap={{ scale: 0.995 }}>
                        <div className="collab-task-top">
                          <span className="collab-task-case">{task.caseCode}</span>
                          <span className="collab-task-priority">{task.priority}</span>
                        </div>
                        <h3>{task.title}</h3>
                        <p>{task.description}</p>
                        <div className="collab-task-meta">
                          <span><Scale className="h-4 w-4" />{task.caseTitle}</span>
                          <span><UserRound className="h-4 w-4" />{task.responsibleName}</span>
                        </div>
                        <div className="collab-task-stats">
                          <span><CalendarClock className="h-4 w-4" />{formatRelativeDate(task.dueDate || task.createdAt)}</span>
                          <span><MessageSquareText className="h-4 w-4" />{comments.filter((comment) => comment.case_id === task.caseId).length}</span>
                          <span><Sparkles className="h-4 w-4" />{events.filter((event) => event.case_id === task.caseId).length}</span>
                        </div>
                        <div className="collab-task-actions">
                          {columns.filter((item) => item.id !== task.status).slice(0, 2).map((item) => (
                            <button key={item.id} type="button" className="collab-mini-action" onClick={(event) => { event.stopPropagation(); moveTask(task, item.id); }} disabled={movingTaskId === task.id}>
                              Mover a {item.label}
                            </button>
                          ))}
                        </div>
                      </motion.button>
                    ))
                  )}
                </div>
              </motion.section>
            ))}
          </div>

          <AnimatePresence mode="wait">
            {selectedTask && (
              <motion.aside key={selectedTask.id} className="collab-detail-panel" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 12 }} transition={{ duration: 0.24, ease: "easeOut" }}>
                <div className="collab-detail-head">
                  <div>
                    <span className="collab-detail-pill">{columns.find((column) => column.id === selectedTask.status)?.label}</span>
                    <h2>{selectedTask.title}</h2>
                    <p>{selectedTask.caseTitle}</p>
                  </div>
                  {selectedTask.caseId && <Link to={`/cases/${selectedTask.caseId}`}><Button size="sm" variant="outline">Abrir caso<ArrowRight className="ml-2 h-4 w-4" /></Button></Link>}
                </div>

                <Card className="collab-detail-card">
                  <div className="collab-detail-grid">
                    <div><span className="collab-detail-label">Caso</span><strong>{selectedTask.caseCode}</strong></div>
                    <div><span className="collab-detail-label">Área</span><strong>{selectedTask.caseArea}</strong></div>
                    <div><span className="collab-detail-label">Prioridad</span><strong>{selectedTask.priority}</strong></div>
                    <div><span className="collab-detail-label">Responsable</span><strong>{selectedTask.responsibleName}</strong></div>
                  </div>
                  <p className="collab-detail-description">{selectedTask.description}</p>
                  <div className="collab-status-row">
                    {columns.map((column) => (
                      <button key={column.id} type="button" className={`collab-status-chip ${selectedTask.status === column.id ? "is-active" : ""}`} onClick={() => moveTask(selectedTask, column.id)} disabled={selectedTask.status === column.id || movingTaskId === selectedTask.id}>
                        {column.label}
                      </button>
                    ))}
                  </div>
                </Card>

                <Card className="collab-detail-card">
                  <div className="collab-section-head"><h3>Comentarios</h3><span>{selectedCaseComments.length}</span></div>
                  <div className="collab-detail-list">
                    {selectedCaseComments.length ? selectedCaseComments.slice(0, 8).map((comment) => <article key={comment.id} className="collab-feed-item"><p>{comment.content || comment.body || "Comentario interno."}</p><span>{formatTimestamp(comment.created_at)}</span></article>) : <p className="collab-detail-empty">No hay comentarios internos para esta tarjeta.</p>}
                  </div>
                </Card>

                <Card className="collab-detail-card">
                  <div className="collab-section-head"><h3>Actividad</h3><span>{selectedCaseEvents.length}</span></div>
                  <div className="collab-detail-list">
                    {selectedCaseEvents.length ? selectedCaseEvents.slice(0, 6).map((event) => <article key={event.id} className="collab-feed-item"><p>{event.title || event.description || event.event_type || "Actividad registrada."}</p><span>{formatTimestamp(event.created_at)}</span></article>) : <p className="collab-detail-empty">Todavía no hay actividad registrada.</p>}
                  </div>
                </Card>

                <Card className="collab-detail-card">
                  <div className="collab-section-head"><h3>Recordatorios</h3><span>{selectedCaseReminders.length}</span></div>
                  <div className="collab-detail-list">
                    {selectedCaseReminders.length ? selectedCaseReminders.slice(0, 6).map((reminder) => <article key={reminder.id} className="collab-feed-item"><p>{reminder.title || reminder.description || "Recordatorio interno."}</p><span>{formatTimestamp(reminder.reminder_date)} · {formatPriority(reminder.priority)}</span></article>) : <p className="collab-detail-empty">No hay recordatorios activos para este caso.</p>}
                  </div>
                </Card>
              </motion.aside>
            )}
          </AnimatePresence>
        </div>
      )}

      <AnimatePresence>
        {isCreating && <>
          <motion.div className="collab-modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setIsCreating(false)} />
          <motion.div className="collab-modal" initial={{ opacity: 0, y: 18, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16, scale: 0.98 }} transition={{ duration: 0.22, ease: "easeOut" }}>
            <div className="collab-modal-head">
              <div><h3>Nueva tarea</h3><p>Asóciala a un caso y colócala en una columna del tablero.</p></div>
              <button type="button" className="collab-icon-button" onClick={() => setIsCreating(false)} aria-label="Cerrar modal"><X className="h-4 w-4" /></button>
            </div>
            <div className="collab-form-grid">
              <label className="collab-field">
                <span>Caso</span>
                <select value={newTask.caseId} onChange={(event) => setNewTask((current) => ({ ...current, caseId: event.target.value }))} className="collab-select">
                  <option value="">Selecciona un caso</option>
                  {caseOptions.map((item) => <option key={item.id} value={item.id}>{item.title || item.code || item.id}</option>)}
                </select>
              </label>
              <label className="collab-field">
                <span>Estado inicial</span>
                <select value={newTask.status} onChange={(event) => setNewTask((current) => ({ ...current, status: event.target.value as KanbanColumnId }))} className="collab-select">
                  {columns.map((column) => <option key={column.id} value={column.id}>{column.label}</option>)}
                </select>
              </label>
              <label className="collab-field collab-field-wide">
                <span>Título</span>
                <Input value={newTask.title} onChange={(event) => setNewTask((current) => ({ ...current, title: event.target.value }))} placeholder="Ej: Revisar memorial y preparar respuesta" />
              </label>
              <label className="collab-field">
                <span>Prioridad</span>
                <select value={newTask.priority} onChange={(event) => setNewTask((current) => ({ ...current, priority: event.target.value }))} className="collab-select">
                  <option value="low">Baja</option><option value="normal">Normal</option><option value="high">Alta</option><option value="urgent">Urgente</option>
                </select>
              </label>
              <label className="collab-field collab-field-wide">
                <span>Descripción</span>
                <Textarea value={newTask.description} onChange={(event) => setNewTask((current) => ({ ...current, description: event.target.value }))} rows={5} placeholder="Describe la acción interna, alcance y próximos pasos." />
              </label>
            </div>
            <div className="collab-modal-actions">
              <Button variant="outline" onClick={() => setIsCreating(false)}>Cancelar</Button>
              <Button onClick={createTask} disabled={creatingTask}>{creatingTask ? "Creando..." : "Crear tarea"}</Button>
            </div>
          </motion.div>
        </>}
      </AnimatePresence>
    </div>
  );
}
