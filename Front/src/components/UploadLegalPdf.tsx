'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { guessCategorySlugFromText, linkDocToCategory } from '@/lib/lexedu';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from '@/components/ui/select';
import { Progress } from '@/components/ui/progress';
import { Upload } from 'lucide-react';

const BUCKET = 'legal-pdfs';
const documentTypes = ['Ley','Código','Sentencia','Contrato','Doctrina','JURIX'] as const;

/* --------- Sanitizadores --------- */
function slugify(s: string) {
  return (s || 'general')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
function safeFilename(name: string) {
  const ext = name.toLowerCase().endsWith('.pdf') ? '.pdf' : '';
  const base = name.replace(/\.pdf$/i, '');
  const cleaned = base
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\/\\:*?"<>|#%\s]+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
  return (cleaned || 'documento') + ext;
}
/* --------------------------------- */

export default function UploadLegalPdf({ onUploaded }: { onUploaded?: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [year, setYear] = useState<number | undefined>();
  const [type, setType] = useState<(typeof documentTypes)[number]>('Sentencia');
  const [tags, setTags] = useState('');
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;

    setUploading(true);
    setProgress(5);

    // Usuario actual
    const { data: auth } = await supabase.auth.getUser();
    const uid = auth?.user?.id;
    if (!uid) {
      setUploading(false);
      return alert('Debes iniciar sesión para subir archivos.');
    }

    const y = year || new Date().getFullYear();
    const guessed = guessCategorySlugFromText(`${title} ${summary} ${file.name}`);
    const catSlug = slugify(guessed);
    const cleanedName = safeFilename(file.name);
    const proposedPath = `${uid}/${y}/${catSlug}/${Date.now()}_${cleanedName}`;

    // 1) Subir a Storage (guardamos SIEMPRE la ruta real devuelta por Supabase)
    const { data: up, error: upErr } = await supabase
      .storage
      .from(BUCKET)
      .upload(proposedPath, file, {
        upsert: false,
        cacheControl: '3600',
        contentType: 'application/pdf',
      });

    if (upErr) {
      setUploading(false);
      return alert('Error al subir archivo: ' + upErr.message);
    }
    const finalPath = up?.path ?? proposedPath; // ruta real
    setProgress(60);

    // 2) Insertar metadatos en BD
    const tagArray = tags.split(',').map(t => t.trim()).filter(Boolean);
    const { data: inserted, error: insErr } = await supabase
      .from('legal_documents')
      .insert({
        uploader_id: uid,
        title,
        summary,
        year: y,
        type,
        tags: tagArray.length ? tagArray : null,
        storage_path: finalPath,           // guarda solo el object path
        file_size_bytes: file.size,
        original_filename: file.name,      // nombre original
      })
      .select('*')
      .single();

    if (insErr) {
      setUploading(false);
      return alert('Error al guardar metadatos: ' + insErr.message);
    }
    setProgress(85);

    // 3) Vincular categoría inferida (no bloqueante)
    try {
      await linkDocToCategory(inserted.id, catSlug);
    } catch (e: any) {
      console.warn('No se pudo vincular categoría:', e?.message || e);
    }

    setProgress(100);

    // Reset + callback
    setFile(null);
    setTitle('');
    setSummary('');
    setYear(undefined);
    setType('Sentencia');
    setTags('');
    setUploading(false);
    onUploaded?.();
  }

  return (
    <Card className="p-6">
      <form onSubmit={handleUpload} className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <Label>Título</Label>
          <Input
            value={title}
            onChange={e => setTitle(e.target.value)}
            required
            placeholder="p.ej. Sentencia Constitucional 0061/2013"
          />
        </div>
        <div>
          <Label>Año</Label>
          <Input
            type="number"
            value={year ?? ''}
            onChange={e => setYear(e.target.value ? Number(e.target.value) : undefined)}
            placeholder="2025"
          />
        </div>
        <div>
          <Label>Tipo</Label>
          <Select value={type} onValueChange={v => setType(v as any)}>
            <SelectTrigger><SelectValue placeholder="Selecciona tipo" /></SelectTrigger>
            <SelectContent>
              {documentTypes.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>Tags (coma separadas)</Label>
          <Input
            value={tags}
            onChange={e => setTags(e.target.value)}
            placeholder="familia, alimentos, tenencia"
          />
        </div>
        <div className="md:col-span-2">
          <Label>Resumen</Label>
          <Input
            value={summary}
            onChange={e => setSummary(e.target.value)}
            placeholder="Breve descripción del caso"
          />
        </div>
        <div className="md:col-span-2">
          <Label>Archivo PDF</Label>
          <div className="flex items-center gap-3">
            <Input
              type="file"
              accept="application/pdf"
              onChange={e => setFile(e.target.files?.[0] || null)}
              required
            />
            <Button type="submit" disabled={uploading}>
              <Upload className="h-4 w-4 mr-2" /> Subir
            </Button>
          </div>
          {uploading && <Progress value={progress} className="mt-3" />}
        </div>
      </form>
    </Card>
  );
}
