import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Users,
  UserPlus,
  Mail,
  Phone,
  MapPin,
  ClipboardList,
  Trash2,
  Search,
} from "lucide-react";
import { confirmDestructive, toastError, toastSuccess } from "@/lib/alerts";

type Client = {
  id: string;
  full_name: string;
  ci?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
  created_at?: string;
};

export default function Clients() {
  const [clients, setClients] = useState<Client[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadClients();
  }, []);

  async function loadClients() {
    setLoading(true);
    const { data, error } = await supabase
      .from("clients")
      .select("*")
      .order("created_at", { ascending: false });
    if (!error) setClients((data || []) as Client[]);
    setLoading(false);
  }

  const visibleClients = useMemo(() => {
    const term = search.trim().toLowerCase();
    return clients.filter((c) => {
      if (!term) return true;
      return (
        c.full_name?.toLowerCase().includes(term) ||
        c.email?.toLowerCase().includes(term) ||
        c.ci?.toLowerCase().includes(term) ||
        c.phone?.toLowerCase().includes(term)
      );
    });
  }, [clients, search]);

  async function deleteClient(id: string, name: string) {
    const confirmed = await confirmDestructive({
      title: "¿Eliminar cliente?",
      text: `Cliente: ${name}. Esta acción no se puede deshacer.`,
      confirmButtonText: "Sí, eliminar",
    });
    if (!confirmed) return;

    const { error } = await supabase.from("clients").delete().eq("id", id);
    if (error) {
      toastError("No se pudo eliminar el cliente.");
      return;
    }
    setClients((prev) => prev.filter((c) => c.id !== id));
    toastSuccess("Cliente eliminado.");
  }

  const total = clients.length;

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold flex items-center gap-2">
            <Users className="text-indigo-500" /> Gestión de Clientes
          </h1>
          <p className="text-sm text-muted-foreground">
            Busca, crea y administra la información de tus clientes.
          </p>
        </div>
        <Button asChild className="bg-indigo-600 hover:bg-indigo-700">
          <Link to="/clients/new">
            <UserPlus className="mr-2 h-4 w-4" /> Registrar Cliente
          </Link>
        </Button>
      </div>

      <Card className="p-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-3">
          <ClipboardList className="h-5 w-5 text-indigo-500" />
          <div>
            <p className="text-xs text-muted-foreground">Total clientes</p>
            <p className="text-lg font-semibold">{total}</p>
          </div>
        </div>
        <div className="relative w-full max-w-md">
          <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Buscar por nombre, email, CI o teléfono"
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </Card>

      {/* Lista de clientes */}
      {loading ? (
        <Card className="p-6 text-sm text-muted-foreground">Cargando clientes…</Card>
      ) : visibleClients.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted-foreground">
          No hay clientes que coincidan con la búsqueda.
        </Card>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
          {visibleClients.map((client) => (
            <Card
              key={client.id}
              className="p-5 space-y-3 border border-muted/60 shadow-sm hover:shadow-md transition"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-lg">{client.full_name}</h3>
                  <p className="text-xs text-muted-foreground">
                    Registrado: {client.created_at ? new Date(client.created_at).toLocaleDateString() : "—"}
                  </p>
                </div>
                <Button
                  variant="destructive"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => deleteClient(client.id, client.full_name)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>

              <div className="space-y-1 text-sm text-muted-foreground">
                <div className="flex items-center gap-2">
                  <ClipboardList className="h-4 w-4" />
                  <span>CI: {client.ci || "Sin dato"}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Mail className="h-4 w-4" />
                  <span>{client.email || "Sin correo"}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Phone className="h-4 w-4" />
                  <span>{client.phone || "Sin teléfono"}</span>
                </div>
                {client.address && (
                  <div className="flex items-center gap-2">
                    <MapPin className="h-4 w-4" />
                    <span>{client.address}</span>
                  </div>
                )}
              </div>

              <div className="flex gap-2">
                <Button variant="outline" size="sm" asChild>
                  <Link to={`/clients/${client.id}`}>Ver detalle</Link>
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
