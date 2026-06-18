import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Gavel, PlusCircle, Eye, Trash2, Search, Sparkles } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { confirmDestructive, toastError, toastSuccess } from "@/lib/alerts";

type CaseStatus = "ABIERTO" | "EN_PROCESO" | "CERRADO";

function statusBadgeVariant(s: CaseStatus): "default" | "outline" | "secondary" {
  if (s === "EN_PROCESO") return "default";
  if (s === "CERRADO") return "secondary";
  return "outline";
}

export default function Cases() {
  const [filter, setFilter] = useState<"ALL" | CaseStatus>("ALL");
  const [searchTerm, setSearchTerm] = useState("");

  // Campos del formulario
  const [newCaseTitle, setNewCaseTitle] = useState("");
  const [newCaseArea, setNewCaseArea] = useState("General");
  const [newCaseDescription, setNewCaseDescription] = useState("");
  const [selectedClient, setSelectedClient] = useState("");
  const [newCaseStatus, setNewCaseStatus] = useState<CaseStatus>("ABIERTO");
  const [newCaseHonorarios, setNewCaseHonorarios] = useState<number | string>("");
  const [taskNotes, setTaskNotes] = useState<string>("");

  // Datos reales
  const [cases, setCases] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [responsibleId, setResponsibleId] = useState("");
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  useEffect(() => {
    loadClients();
    loadCases();
    loadUser();
  }, []);

  async function loadUser() {
    const { data } = await supabase.auth.getUser();
    if (data?.user) {
      setResponsibleId(data.user.id);
    }
  }

  async function loadCases() {
    const { data, error } = await supabase
      .from("cases")
      .select("*, clients(full_name)")
      .order("created_at", { ascending: false });

    if (!error) setCases(data || []);
  }

  async function loadClients() {
    const { data, error } = await supabase.from("clients").select("*");
    if (!error) setClients(data || []);
  }

  async function createCase() {
    if (!newCaseTitle || !selectedClient) {
      setFeedback({ type: "error", message: "El título y el cliente son obligatorios." });
      return;
    }

    const code = `CASO-${Math.floor(Math.random() * 999)
      .toString()
      .padStart(3, "0")}`;

    const { error } = await supabase.from("cases").insert({
      code,
      title: newCaseTitle,
      description: newCaseDescription,
      area: newCaseArea,
      client_id: selectedClient,
      responsible_id: responsibleId,
      status: newCaseStatus,
      honorarios: newCaseHonorarios,
      task_notes: taskNotes,
    });

    if (!error) {
      resetForm();
      loadCases();
      setFeedback({ type: "success", message: "Caso creado correctamente." });
      toastSuccess("Caso creado correctamente.");
      setTimeout(() => setFeedback(null), 4000);
    } else {
      setFeedback({ type: "error", message: "No se pudo crear el caso. Intenta nuevamente." });
      toastError("No se pudo crear el caso.");
    }
  }

  async function deleteCase(id: string, title: string) {
    const confirmDelete = await confirmDestructive({
      title: "¿Eliminar este caso?",
      text: `Caso: "${title}". Esta acción no se puede deshacer.`,
      confirmButtonText: "Sí, eliminar",
    });
    if (!confirmDelete) return;

    const { error } = await supabase.from("cases").delete().eq("id", id);
    if (error) {
      setFeedback({ type: "error", message: "No se pudo eliminar el caso." });
      toastError("No se pudo eliminar el caso.");
      return;
    }
    setCases((prev) => prev.filter((c) => c.id !== id));
    setFeedback({ type: "success", message: "Caso eliminado." });
    setTimeout(() => setFeedback(null), 3000);
    toastSuccess("Caso eliminado.");
  }

  function resetForm() {
    setNewCaseTitle("");
    setNewCaseArea("General");
    setNewCaseDescription("");
    setSelectedClient("");
    setNewCaseStatus("ABIERTO");
    setNewCaseHonorarios("");
    setTaskNotes("");
  }

  const visibleCases = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return cases
      .filter((c) => (filter === "ALL" ? true : c.status === filter))
      .filter((c) => {
        if (!term) return true;
        return (
          c.title?.toLowerCase().includes(term) ||
          c.code?.toLowerCase().includes(term) ||
          c.area?.toLowerCase().includes(term) ||
          c.clients?.full_name?.toLowerCase().includes(term)
        );
      });
  }, [cases, filter, searchTerm]);

  const stats = useMemo(() => {
    const total = cases.length;
    const abiertos = cases.filter((c) => c.status === "ABIERTO").length;
    const proceso = cases.filter((c) => c.status === "EN_PROCESO").length;
    const cerrados = cases.filter((c) => c.status === "CERRADO").length;
    return { total, abiertos, proceso, cerrados };
  }, [cases]);

  const filters: { label: string; value: "ALL" | CaseStatus }[] = [
    { label: "Todos", value: "ALL" },
    { label: "Abiertos", value: "ABIERTO" },
    { label: "En proceso", value: "EN_PROCESO" },
    { label: "Cerrados", value: "CERRADO" },
  ];

  return (
    <div className="p-6 space-y-6">
      {/* Encabezado */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold flex items-center gap-2">
            <Gavel className="text-indigo-500" /> Gestion de Casos
          </h1>
          <p className="text-sm text-muted-foreground">
            Crea, busca y administra los expedientes activos y cerrados.
          </p>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-muted-foreground">Total</p>
            <p className="text-xl font-semibold">{stats.total}</p>
          </div>
          <Sparkles className="h-5 w-5 text-indigo-500" />
        </Card>
        <Card className="p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-muted-foreground">Abiertos</p>
            <p className="text-xl font-semibold">{stats.abiertos}</p>
          </div>
          <Badge>ABIERTO</Badge>
        </Card>
        <Card className="p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-muted-foreground">En proceso</p>
            <p className="text-xl font-semibold">{stats.proceso}</p>
          </div>
          <Badge>EN PROCESO</Badge>
        </Card>
        <Card className="p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-muted-foreground">Cerrados</p>
            <p className="text-xl font-semibold">{stats.cerrados}</p>
          </div>
          <Badge variant="secondary">CERRADO</Badge>
        </Card>
      </div>

      {feedback && (
        <Card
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
        </Card>
      )}

      {/* Registrar nuevo caso */}
      <Card className="p-5 space-y-4 border-dashed">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <PlusCircle /> Registrar nuevo caso
        </h2>

        <div className="grid sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>Titulo del caso</Label>
            <Input
              placeholder="p.ej., Demanda de asistencia familiar"
              value={newCaseTitle}
              onChange={(e) => setNewCaseTitle(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label>Area</Label>
            <select
              className="border rounded p-2 w-full bg-background"
              value={newCaseArea}
              onChange={(e) => setNewCaseArea(e.target.value)}
            >
              <option value="General">General</option>
              <option value="Familiar">Familiar</option>
              <option value="Penal">Penal</option>
              <option value="Civil">Civil</option>
              <option value="Laboral">Laboral</option>
              <option value="Constitucional">Constitucional</option>
              <option value="Comercial">Comercial</option>
              <option value="Administrativo">Administrativo</option>
              <option value="Tributario">Tributario</option>
              <option value="Agrario">Agrario</option>
              <option value="Ambiental">Ambiental</option>
            </select>
          </div>

          <div className="sm:col-span-2 space-y-2">
            <Label>Descripcion del caso</Label>
            <textarea
              placeholder="Describe brevemente el caso"
              className="border rounded p-2 w-full bg-background h-24"
              value={newCaseDescription}
              onChange={(e) => setNewCaseDescription(e.target.value)}
            ></textarea>
          </div>

          <div className="space-y-2">
            <Label>Cliente</Label>
            <select
              className="border rounded p-2 w-full bg-background"
              value={selectedClient}
              onChange={(e) => setSelectedClient(e.target.value)}
            >
              <option value="">Seleccione un cliente</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <Label>Honorarios</Label>
            <Input
              type="number"
              placeholder="Monto de honorarios"
              value={newCaseHonorarios}
              onChange={(e) => setNewCaseHonorarios(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label>Estado</Label>
            <select
              className="border rounded p-2 w-full bg-background"
              value={newCaseStatus}
              onChange={(e) => setNewCaseStatus(e.target.value as CaseStatus)}
            >
              <option value="ABIERTO">Abierto</option>
              <option value="EN_PROCESO">En proceso</option>
              <option value="CERRADO">Cerrado</option>
            </select>
          </div>

          <div className="sm:col-span-2 space-y-2">
            <Label>Notas de tareas</Label>
            <textarea
              placeholder="Tareas pendientes o notas rapidas"
              className="border rounded p-2 w-full bg-background h-16"
              value={taskNotes}
              onChange={(e) => setTaskNotes(e.target.value)}
            ></textarea>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={resetForm}>
            Limpiar
          </Button>
          <Button size="sm" className="bg-indigo-600 hover:bg-indigo-700" onClick={createCase}>
            Registrar
          </Button>
        </div>
      </Card>

      {/* Filtros */}
      <div className="flex flex-wrap gap-2">
        {filters.map((f) => (
          <Button
            key={f.value}
            size="sm"
            variant={filter === f.value ? "default" : "outline"}
            onClick={() => setFilter(f.value)}
          >
            {f.label}
          </Button>
        ))}
      </div>

      {/* Buscador */}
      <div className="relative w-full max-w-xl">
        <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
        <Input
          placeholder="Buscar casos por titulo, cliente, codigo o area"
          className="pl-9"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
      </div>

      {/* Listado de casos */}
      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
        {visibleCases.map((caso) => (
          <Card key={caso.id} className="p-5 space-y-3 border border-muted/50 shadow-sm hover:shadow-md transition">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-base font-semibold">{caso.title}</h3>
                <p className="text-xs text-muted-foreground">
                  Codigo: <span className="font-semibold">{caso.code}</span>
                </p>
              </div>
              <Badge variant={statusBadgeVariant(caso.status)}>{caso.status}</Badge>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{caso.area}</Badge>
              <Badge variant="outline">Cliente: {caso.clients?.full_name || "Sin cliente"}</Badge>
            </div>

            <div className="flex justify-between items-center pt-2 gap-2">
              <div className="text-xs text-muted-foreground">
                Honorarios:{" "}
                <span className="font-semibold">
                  {caso.honorarios ? `$${Number(caso.honorarios).toLocaleString()}` : "No definido"}
                </span>
              </div>
              <div className="flex gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link to={`/cases/${caso.id}`}>
                    <Eye className="mr-1 h-4 w-4" /> Ver
                  </Link>
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => deleteCase(caso.id, caso.title)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {visibleCases.length === 0 && (
        <Card className="p-6 text-center text-sm text-muted-foreground">
          No hay casos que coincidan con la busqueda o el filtro seleccionado.
        </Card>
      )}
    </div>
  );
}
