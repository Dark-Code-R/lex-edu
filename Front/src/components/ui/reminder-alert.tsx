import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { X, Bell, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import anime from "animejs";
import "@/styles/reminder-alert.css";

interface ReminderAlertProps {
  id: string;
  title: string;
  message: string;
  priority: "low" | "normal" | "high" | "urgent";
  onDismiss: (id: string) => void;
  autoClose?: boolean;
  autoCloseDuration?: number;
  sound?: boolean;
  caseLink?: string;
  reminderId?: string;
}

export default function ReminderAlert({
  id,
  title,
  message,
  priority,
  onDismiss,
  autoClose = false,
  autoCloseDuration = 8000,
  sound = true,
  caseLink,
  reminderId,
}: ReminderAlertProps) {
  const navigate = useNavigate();
  const alertRef = useRef<HTMLDivElement>(null);
  const bellIconRef = useRef<SVGSVGElement>(null);
  const [dismissed, setDismissed] = useState(false);
  const [marking, setMarking] = useState(false);

  // Reproducir sonido de alarma
  useEffect(() => {
    if (sound) {
      playAlarmSound();
    }
  }, [sound]);

  // Animar entrada
  useEffect(() => {
    if (alertRef.current && !dismissed) {
      anime({
        targets: alertRef.current,
        translateX: [400, 0],
        opacity: [0, 1],
        duration: 500,
        easing: "easeOutElastic(1, .6)",
      });

      // Animación de campanita continua
      if (bellIconRef.current) {
        anime({
          targets: bellIconRef.current,
          rotate: [0, 15, -15, 0],
          duration: 600,
          loop: true,
          easing: "easeInOutQuad",
        });
      }
    }
  }, [dismissed]);

  // Auto-cerrar si está habilitado
  useEffect(() => {
    if (autoClose && !dismissed) {
      const timer = setTimeout(() => {
        handleDismiss();
      }, autoCloseDuration);
      return () => clearTimeout(timer);
    }
  }, [autoClose, autoCloseDuration, dismissed]);

  function playAlarmSound() {
    // Crear un sonido de alerta con Web Audio API
    try {
      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
      const oscillator = audioContext.createOscillator();
      const gainNode = audioContext.createGain();

      oscillator.connect(gainNode);
      gainNode.connect(audioContext.destination);

      // Sonido agudo que sube de volumen
      oscillator.frequency.setValueAtTime(800, audioContext.currentTime);
      oscillator.frequency.exponentialRampToValueAtTime(1200, audioContext.currentTime + 0.1);

      gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(0, audioContext.currentTime + 0.2);

      oscillator.start(audioContext.currentTime);
      oscillator.stop(audioContext.currentTime + 0.2);
    } catch (error) {
      console.error("Error al reproducir sonido:", error);
    }
  }

  async function handleAccept() {
    setMarking(true);
    try {
      // Marcar como completado en Supabase si es un recordatorio
      if (reminderId) {
        const { error } = await supabase
          .from("case_reminders")
          .update({ is_completed: true })
          .eq("id", reminderId);

        if (error) throw error;
      }
    } catch (error) {
      console.error("Error al aceptar alerta:", error);
    } finally {
      handleDismiss();
    }
  }

  function handleDismiss() {
    setDismissed(true);
    if (alertRef.current) {
      anime({
        targets: alertRef.current,
        translateX: [0, 400],
        opacity: [1, 0],
        duration: 400,
        easing: "easeInQuad",
        complete: () => {
          onDismiss(id);
        },
      });
    } else {
      onDismiss(id);
    }
  }

  function handleGoToCase() {
    if (!caseLink) return;
    navigate(caseLink);
    handleDismiss();
  }

  const priorityColors = {
    low: "bg-blue-100 dark:bg-blue-900 border-blue-300 dark:border-blue-700",
    normal: "bg-gray-100 dark:bg-gray-800 border-gray-300 dark:border-gray-700",
    high: "bg-orange-100 dark:bg-orange-900 border-orange-300 dark:border-orange-700",
    urgent: "bg-red-100 dark:bg-red-900 border-red-300 dark:border-red-700",
  };

  const priorityBgGradient = {
    low: "from-blue-500 to-blue-600",
    normal: "from-gray-500 to-gray-600",
    high: "from-orange-500 to-orange-600",
    urgent: "from-red-500 to-red-600",
  };

  const iconColor = {
    low: "text-blue-600 dark:text-blue-400",
    normal: "text-gray-600 dark:text-gray-400",
    high: "text-orange-600 dark:text-orange-400",
    urgent: "text-red-600 dark:text-red-400",
  };

  return (
    <div
      ref={alertRef}
      className={`reminder-alert fixed bottom-6 right-6 w-96 max-w-[calc(100vw-24px)] border-l-4 rounded-lg shadow-2xl overflow-hidden ${priorityColors[priority]}`}
      style={{
        animation: priority === "urgent" ? "pulse-alert 0.6s infinite" : "none",
      }}
    >
      <div className={`bg-gradient-to-r ${priorityBgGradient[priority]} h-1`} />

      <div className="p-4 flex gap-3">
        <div className={`flex-shrink-0 mt-1 ${iconColor[priority]}`}>
          {priority === "urgent" ? (
            <AlertCircle ref={bellIconRef} className="h-6 w-6" />
          ) : (
            <Bell ref={bellIconRef} className="h-6 w-6" />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <h3 className="font-semibold text-sm">{title}</h3>
          <p className="text-xs text-gray-600 dark:text-gray-400 mt-1 line-clamp-2">
            {message}
          </p>
        </div>

        <Button
          variant="ghost"
          size="sm"
          onClick={handleDismiss}
          className="flex-shrink-0 h-6 w-6 p-0"
          disabled={marking}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="px-4 pb-3 flex gap-2">
        {caseLink && (
          <Button
            size="sm"
            variant="outline"
            className="text-xs h-7"
            onClick={handleGoToCase}
            disabled={marking}
          >
            Ver caso
          </Button>
        )}
        <Button
          size="sm"
          onClick={handleAccept}
          disabled={marking}
          className="text-xs h-7"
        >
          {marking ? "Procesando..." : "Aceptar"}
        </Button>
      </div>
    </div>
  );
}
