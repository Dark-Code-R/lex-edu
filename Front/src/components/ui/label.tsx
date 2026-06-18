import * as React from "react";

type LabelProps = React.LabelHTMLAttributes<HTMLLabelElement> & {
  requiredMark?: boolean; // opcional: agrega un * si quieres
};

export const Label = React.forwardRef<HTMLLabelElement, LabelProps>(
  ({ className = "", children, requiredMark = false, ...props }, ref) => {
    return (
      <label
        ref={ref}
        className={
          // estilos tailwind básicos; ajusta a tu diseño
          "text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 " +
          className
        }
        {...props}
      >
        {children}
        {requiredMark && <span className="ml-0.5 text-red-600">*</span>}
      </label>
    );
  }
);
Label.displayName = "Label";

export default Label;
