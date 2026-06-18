import Swal, { SweetAlertIcon } from "sweetalert2";

export async function confirmDestructive({
  title,
  text,
  confirmButtonText = "Sí, continuar",
  cancelButtonText = "Cancelar",
}: {
  title: string;
  text?: string;
  confirmButtonText?: string;
  cancelButtonText?: string;
}): Promise<boolean> {
  const result = await Swal.fire({
    title,
    text,
    icon: "warning",
    showCancelButton: true,
    confirmButtonColor: "#d33",
    cancelButtonColor: "#6b7280",
    confirmButtonText,
    cancelButtonText,
    focusCancel: true,
  });
  return result.isConfirmed;
}

const Toast = Swal.mixin({
  toast: true,
  position: "top-end",
  showConfirmButton: false,
  timer: 2500,
  timerProgressBar: true,
});

export function toastMessage(type: SweetAlertIcon, title: string) {
  Toast.fire({ icon: type, title });
}

export const toastSuccess = (title: string) => toastMessage("success", title);
export const toastError = (title: string) => toastMessage("error", title);
