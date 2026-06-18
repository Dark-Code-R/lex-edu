import * as React from "react";
import { cn } from "@/lib/utils";

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Solo vertical, none o both (por defecto). */
  resize?: "y" | "none" | "both";
  /** Marca error para estilos y a11y. */
  error?: boolean;
  /** Ajusta la altura automáticamente al contenido. */
  autoGrow?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, resize = "y", error = false, autoGrow = false, onInput, ...props }, ref) => {
    const innerRef = React.useRef<HTMLTextAreaElement | null>(null);

    // Permite usar ref externo + interno
    React.useImperativeHandle(ref, () => innerRef.current as HTMLTextAreaElement);

    const handleAutoGrow = (el: HTMLTextAreaElement) => {
      if (!autoGrow || !el) return;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };

    const handleInput: React.FormEventHandler<HTMLTextAreaElement> = (e) => {
      if (autoGrow) handleAutoGrow(e.currentTarget);
      onInput?.(e);
    };

    React.useEffect(() => {
      if (autoGrow && innerRef.current) handleAutoGrow(innerRef.current);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [autoGrow, props.value]);

    return (
      <textarea
        ref={(node) => {
          innerRef.current = node;
          if (typeof ref === "function") ref(node);
        }}
        data-invalid={error ? "true" : "false"}
        aria-invalid={error || undefined}
        className={cn(
          "flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2",
          "text-sm ring-offset-background placeholder:text-muted-foreground",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
          "disabled:cursor-not-allowed disabled:opacity-50",
          resize === "y" && "resize-y",
          resize === "none" && "resize-none",
          className
        )}
        onInput={handleInput}
        {...props}
      />
    );
  }
);
Textarea.displayName = "Textarea";
