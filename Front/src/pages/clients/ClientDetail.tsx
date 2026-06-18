import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Mail, Phone, MapPin, ClipboardList, ArrowLeft, UserRound, PlusCircle } from "lucide-react";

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

type ClientCase = {
  id: string;
  title: string;
  code: string;
  area: string | null;
  status: string;
  created_at?: string;
};

export default function ClientDetail() {
  const { id } = useParams();
  const [client, setClient] = useState<Client | null>(null);
  const [cases, setCases] = useState<ClientCase[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!id) return;
    (async () => {
      setLoading(true);
      const { data: clientData } = await supabase
        .from("clients")
        .select("*")
        .eq("id", id)
        .maybeSingle();

      const { data: casesData } = await supabase
        .from("cases")
        .select("id,title,code,area,status,created_at")
        .eq("client_id", id)
        .order("created_at", { ascending: false });

      setClient(clientData as Client | null);
      setCases((casesData || []) as ClientCase[]);
      setLoading(false);
    })();
  }, [id]);

  if (loading) return <div className="p-6 text-sm text-muted-foreground">Cargando cliente…</div>;
  if (!client) return <div className="p-6">Cliente no encontrado.</div>;

  const statusVariant = (status: string) => {
    if (status.toUpperCase().includes("CERR")) return "secondary";
    if (status.toUpperCase().includes("PRO")) return "default";
    return "outline";
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button asChild variant="ghost" size="sm">
            <Link to="/clients">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div>
            <h1 className="text-3xl font-bold flex items-center gap-2">
              <UserRound className="text-indigo-500" />
              {client.full_name}
            </h1>
            <p className="text-sm text-muted-foreground">
              Registrado: {client.created_at ? new Date(client.created_at).toLocaleDateString() : "—"}
            </p>
          </div>
        </div>
        <Button asChild>
          <Link to={`/cases/new?client=${client.id}`}>
            <PlusCircle className="mr-2 h-4 w-4" /> Crear caso
          </Link>
        </Button>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <Card className="p-5 space-y-3 border border-muted/60">
          <h2 className="text-lg font-semibold">Contacto</h2>
          <div className="space-y-2 text-sm text-muted-foreground">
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
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4" />
              <span>{client.address || "Sin dirección"}</span>
            </div>
          </div>
        </Card>

        <Card className="p-5 space-y-3 border border-muted/60">
          <h2 className="text-lg font-semibold">Notas</h2>
          <p className="text-sm text-muted-foreground whitespace-pre-line">
            {client.notes?.trim() ? client.notes : "Sin notas registradas."}
          </p>
        </Card>
      </div>

      <Card className="p-5 space-y-4 border border-muted/60">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">Casos asociados</h2>
            <p className="text-xs text-muted-foreground">
              Total: {cases.length}
            </p>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link to={`/cases/new?client=${client.id}`}>
              <PlusCircle className="mr-2 h-4 w-4" /> Nuevo caso
            </Link>
          </Button>
        </div>

        {cases.length === 0 ? (
          <p className="text-sm text-muted-foreground">Este cliente aún no tiene casos.</p>
        ) : (
          <div className="space-y-3">
            {cases.map((c) => (
              <Card
                key={c.id}
                className="p-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between border border-muted/50"
              >
                <div className="space-y-1">
                  <p className="font-semibold">{c.title}</p>
                  <p className="text-xs text-muted-foreground">
                    Código: <span className="font-semibold">{c.code}</span> · Área: {c.area || "Sin área"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Creado: {c.created_at ? new Date(c.created_at).toLocaleDateString() : "—"}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <Badge variant={statusVariant(c.status)}>{c.status}</Badge>
                  <Button size="sm" variant="outline" asChild>
                    <Link to={`/cases/${c.id}`}>Ver caso</Link>
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
