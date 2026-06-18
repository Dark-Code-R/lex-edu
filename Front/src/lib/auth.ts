import { supabase } from "./supabase";

/** Sesión actual (o null) */
export async function getSession() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session ?? null;
}

/** Login con Google (redirige) */
export async function signInWithGoogle() {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      // A dónde volver tras el login; debe estar permitido en Supabase
      redirectTo: window.location.origin,
      queryParams: { prompt: "consent" }, // opcional, fuerza selector de cuenta
    },
  });
  if (error) throw error;
}

/** Login con email + password */
export async function signInWithEmailPassword(email: string, password: string) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.user;
}

/** (Opcional) Magic link en vez de password */
// export async function signInWithMagicLink(email: string) {
//   const { data, error } = await supabase.auth.signInWithOtp({ email });
//   if (error) throw error;
//   return data;
// }

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}
