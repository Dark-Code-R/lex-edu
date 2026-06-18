import { useNavigate } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { supabase } from "@/lib/supabase"

export default function LogoutButton() {
  const navigate = useNavigate()

  const handleLogout = async () => {
    // cerrar sesión en Supabase
    await supabase.auth.signOut()
    // redirigir al login
    navigate("/login", { replace: true })
  }

  return (
    <Button variant="outline" size="sm" onClick={handleLogout}>
      Cerrar sesión
    </Button>
  )
}
