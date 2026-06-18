import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { UserPlus } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { toastError, toastSuccess } from "@/lib/alerts";

export default function NewClient() {
  const navigate = useNavigate();

  const [fullName, setFullName] = useState("");
  const [ci, setCi] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const nameRegex = /^[A-Za-zÁÉÍÓÚáéíóúÑñÜü\s]+$/;

  function validate() {
    const next: Record<string, string> = {};
    const name = fullName.trim();
    const ciClean = ci.trim();
    const phoneClean = phone.trim().replace(/\s|-/g, "");
    const emailClean = email.trim();
    const addressClean = address.trim();

    if (!name) next.fullName = "El nombre es obligatorio.";
    else if (!nameRegex.test(name)) next.fullName = "Solo letras y espacios en el nombre.";

    if (!ciClean) next.ci = "El carnet es obligatorio.";
    else if (!/^\d+$/.test(ciClean)) next.ci = "Solo números en el carnet.";

    if (!phoneClean) next.phone = "El teléfono es obligatorio.";
    else if (!/^\+?\d{6,}$/.test(phoneClean)) next.phone = "Teléfono inválido (solo números, mínimo 6).";

    if (!emailClean) next.email = "El correo es obligatorio.";
    else if (!emailRegex.test(emailClean)) next.email = "Correo inválido.";

    if (!addressClean) next.address = "La dirección es obligatoria.";

    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function registerClient() {
    if (!validate()) return;
    setSaving(true);

    const { error } = await supabase.from("clients").insert({
      full_name: fullName.trim(),
      ci: ci.trim() || null,
      phone: phone.trim() || null,
      email: email.trim() || null,
      address: address.trim() || null,
      notes: notes.trim() || null,
    });

    setSaving(false);

    if (error) {
      toastError("No se pudo registrar el cliente.");
      return;
    }

    toastSuccess("Cliente registrado.");
    navigate("/clients");
  }

  function resetForm() {
    setFullName("");
    setCi("");
    setPhone("");
    setEmail("");
    setAddress("");
    setNotes("");
    setErrors({});
  }

  return (
    <div className="p-6 max-w-2xl mx-auto space-y-6">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold flex items-center gap-2">
          <UserPlus className="text-indigo-500" /> Registrar Cliente
        </h1>
        <p className="text-sm text-muted-foreground">
          Completa los datos clave del cliente. Los campos marcados con * son obligatorios.
        </p>
      </div>

      <Card className="p-6 space-y-5 border border-muted/60 shadow-sm">
        <div className="grid md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label>Nombre completo *</Label>
            <Input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ej: Ana María Pérez"
              className="bg-background/80"
            />
            {errors.fullName && <p className="text-xs text-red-500">{errors.fullName}</p>}
          </div>

          <div className="space-y-2">
            <Label>CI</Label>
            <Input
              value={ci}
              onChange={(e) => setCi(e.target.value)}
              placeholder="Documento de identidad"
              className="bg-background/80"
            />
            {errors.ci && <p className="text-xs text-red-500">{errors.ci}</p>}
          </div>

          <div className="space-y-2">
            <Label>Teléfono</Label>
            <Input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Ej: +51 999 999 999"
              className="bg-background/80"
            />
            {errors.phone && <p className="text-xs text-red-500">{errors.phone}</p>}
          </div>

          <div className="space-y-2">
            <Label>Correo electrónico</Label>
            <Input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="correo@ejemplo.com"
              className="bg-background/80"
            />
            {errors.email && <p className="text-xs text-red-500">{errors.email}</p>}
          </div>
        </div>

          <div className="space-y-2">
            <Label>Dirección</Label>
            <Input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Calle, número, ciudad"
              className="bg-background/80"
            />
            {errors.address && <p className="text-xs text-red-500">{errors.address}</p>}
          </div>

        <div className="space-y-2">
          <Label>Notas</Label>
          <textarea
            className="border rounded p-2 w-full bg-background h-24"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Observaciones, relación con el cliente, preferencias..."
          ></textarea>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={resetForm}>
            Limpiar
          </Button>
          <Button
            className="bg-indigo-600 hover:bg-indigo-700"
            onClick={registerClient}
            disabled={saving}
          >
            {saving ? "Guardando..." : "Guardar Cliente"}
          </Button>
        </div>
      </Card>
    </div>
  );
}
