// src/lib/chatStore.ts
import { supabase } from "@/lib/supabase";

export async function getUserId() {
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error) throw error;
  return user?.id!;
}

export async function createConversation(userId: string, title = "Conversación") {
  const { data, error } = await supabase
    .from("conversations")
    .insert([{ user_id: userId, title }])
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

export async function listConversations() {
  const { data, error } = await supabase
    .from("conversations")
    .select("id, title, last_message, updated_at")
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return data;
}

export async function listMessages(conversationId: string) {
  const { data, error } = await supabase
    .from("messages")
    .select("id, role, content, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data;
}

export async function addMessage(conversationId: string, userId: string, role: "user" | "assistant", content: string) {
  const { error } = await supabase.from("messages").insert([{ conversation_id: conversationId, user_id: userId, role, content }]);
  if (error) throw error;
}
