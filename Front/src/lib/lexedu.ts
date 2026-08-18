// lib/lexedu.ts
import { supabase } from './supabase';

export type LegalDocument = {
  id: string;
  uploader_id: string | null;
  title: string;
  summary: string | null;
  year: number | null;
  type: 'Ley' | 'Código' | 'Sentencia' | 'Contrato' | 'Doctrina' | 'JURIX';
  tags: string[] | null;
  source: string | null;
  court_room: string | null;
  case_number: string | null;
  storage_path: string;
  file_size_bytes: number | null;
  created_at: string;
  updated_at: string;

  // ⬇️ añade campos opcionales que a veces llegan desde la BD o el storage
  original_filename?: string | null;
  filename?: string | null;
  name?: string | null;
};

// Helper para decidir el nombre de descarga de forma robusta
export function preferredDownloadName(doc: LegalDocument) {
  const fromPath = doc.storage_path.split('/').pop() ?? 'documento.pdf';
  let base =
    doc.original_filename ??
    doc.filename ??
    doc.name ??
    `${doc.title || 'documento'}.pdf`;

  // asegúrate que termine en .pdf
  if (!base.toLowerCase().endsWith('.pdf')) base = `${base}.pdf`;
  return base || fromPath;
}

const FAMILY_KEYWORDS = [
  'familia','familiar','divorcio','separación','separacion','tenencia','guarda','custodia',
  'régimen de visitas','visitas','alimentos','paternidad','maternidad','adopción','adopcion',
  'filiación','filiacion','matrimonio','unión libre','union libre','concubinato','violencia familiar'
];

export function guessCategorySlugFromText(text: string): 'familiar' | 'civil' {
  const lower = text.toLowerCase();
  return FAMILY_KEYWORDS.some(k => lower.includes(k)) ? 'familiar' : 'civil';
}

export async function fetchCategories() {
  const { data, error } = await supabase
    .from('legal_categories')
    .select('id, slug, name')
  .order('name', { ascending: true });
  if (error) throw error;
  return data;
}

export async function linkDocToCategory(documentId: string, categorySlug: string) {
  const { data: cat, error: catErr } = await supabase
    .from('legal_categories')
    .select('id, slug')
    .eq('slug', categorySlug)
    .maybeSingle();
  if (catErr) throw catErr;
  if (!cat) return;
  await supabase.from('legal_document_categories').upsert({
    document_id: documentId,
    category_id: cat.id,
  });
}

export async function searchDocuments(query: string, type: string, year: string) {
  let q = supabase.from('legal_documents').select('*').order('created_at', { ascending: false });
  if (query) q = q.or(`title.ilike.%${query}%,summary.ilike.%${query}%`);
  if (type && type !== 'Todos') q = q.eq('type', type);
  if (year && year !== 'Todos') q = q.eq('year', Number(year));
  const { data, error } = await q;
  if (error) throw error;
  return data as LegalDocument[];
}

export async function getSignedUrl(path: string) {
  const { data, error } = await supabase
    .storage.from('legal-pdfs')
    .createSignedUrl(path, 60 * 10);
  if (error) throw error;
  return data.signedUrl;
}

export async function deleteLegacyDocument(documentId: string, storagePath?: string | null) {
  if (storagePath) {
    const { error: storageError } = await supabase.storage.from('legal-pdfs').remove([storagePath]);
    if (storageError) throw storageError;
  }

  const { error: relationError } = await supabase
    .from('legal_document_categories')
    .delete()
    .eq('document_id', documentId);
  if (relationError) throw relationError;

  const { error } = await supabase.from('legal_documents').delete().eq('id', documentId);
  if (error) throw error;
}
