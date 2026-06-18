// src/hooks/useThreadPosts.ts
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

export type ForumPost = {
  id: string;
  thread_id: string;
  author_id: string | null;
  body: string;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
};

export type ReactionType = "like" | "helpful" | "insightful";

export function useThreadPosts(threadId: string) {
  const [posts, setPosts] = useState<ForumPost[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancel = false;
    (async () => {
      setLoading(true);
      const { data, error } = await supabase
        .from("forum_posts")
        .select("*")
        .eq("thread_id", threadId)
        .order("created_at", { ascending: true });
      if (!cancel) {
        if (!error && data) setPosts(data as ForumPost[]);
        setLoading(false);
      }
    })();

    const ch = supabase
      .channel(`rt-forum-posts-${threadId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "forum_posts", filter: `thread_id=eq.${threadId}` },
        (payload: any) => {
          setPosts((prev) => {
            const type = payload.eventType as "INSERT"|"UPDATE"|"DELETE";
            if (type === "INSERT") return [...prev, payload.new as ForumPost];
            if (type === "UPDATE") return prev.map(p => p.id === payload.new.id ? payload.new : p);
            if (type === "DELETE") return prev.filter(p => p.id !== payload.old.id);
            return prev;
          });
        }
      )
      .subscribe();

    return () => { cancel = true; supabase.removeChannel(ch); };
  }, [threadId]);

  async function addPost(body: string) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error("Debes iniciar sesión.");
    const { error } = await supabase.from("forum_posts").insert({
      thread_id: threadId,
      author_id: user.id,  
      body
    });
    if (error) throw error;
  }

  async function toggleReaction(postId: string, type: ReactionType = "like") {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error("Debes iniciar sesión.");

    // intenta insertar; si existe, elimina (por unique)
    const ins = await supabase.from("forum_reactions").insert({
      post_id: postId, user_id: user.id, type
    });
    if (!ins.error) return { added: true };

    const del = await supabase
      .from("forum_reactions")
      .delete()
      .match({ post_id: postId, user_id: user.id, type });
    if (del.error) throw del.error;
    return { added: false };
  }

  async function getReactionsCounts(postIds: string[]) {
    if (postIds.length === 0) return {};
    const { data, error } = await supabase
      .from("forum_reactions")
      .select("post_id, type")
      .in("post_id", postIds);
    if (error) return {};
    const counts: Record<string, Record<string, number>> = {};
    for (const r of data as any[]) {
      counts[r.post_id] ??= {};
      counts[r.post_id][r.type] = (counts[r.post_id][r.type] ?? 0) + 1;
    }
    return counts; 
  }

  return { posts, loading, addPost, toggleReaction, getReactionsCounts };
}
