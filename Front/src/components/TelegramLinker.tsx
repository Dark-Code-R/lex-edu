import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function TelegramLinker({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [status, setStatus] = useState("");

  async function linkTelegram() {
    if (!code.trim()) {
      setStatus("El código no puede estar vacío.");
      return;
    }

    try {
      const res = await fetch("http://127.0.0.1:5000/telegram/link-user", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId, code }),
      });

      const data = await res.json();

      if (data.status === "linked") {
        setStatus("Cuenta vinculada correctamente 🎉");
      } else {
        setStatus("Código inválido o expirado.");
      }
    } catch (err) {
      setStatus("Error conectando al servidor.");
    }
  }

  return (
    <>
      {/* Botón visible */}
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        Vincular Telegram
      </Button>

      {/* Modal */}
      {open && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
          <Card className="p-6 w-full max-w-md bg-background">
            <h2 className="text-xl font-semibold mb-4">Vincular Telegram</h2>

            <p className="text-sm text-muted-foreground mb-3">
              Escribe <b>/login</b> en tu bot de Telegram,
              copia el código y pégalo aquí.
            </p>

            <input
              className="w-full border rounded p-2 mb-3"
              placeholder="Código"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />

            {status && (
              <p className="text-primary text-sm mb-3">{status}</p>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                Cancelar
              </Button>

              <Button onClick={linkTelegram}>Vincular</Button>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
