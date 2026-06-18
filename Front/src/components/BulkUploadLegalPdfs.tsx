'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { parseLegalFilename } from '@/lib/filenameParser';
import { guessCategorySlugFromText, linkDocToCategory } from '@/lib/lexedu';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Upload } from 'lucide-react';

export default function BulkUploadLegalPdfs({ onDone }: { onDone?: () => void }) {
  const [files, setFiles] = useState<FileList | null>(null);
  const [progress, setProgress] = useState(0);
  const [running, setRunning] = useState(false);

  async function handleRun() {
    if (!files || !files.length) return;
    setRunning(true);
    setProgress(0);

    const { data: auth } = await supabase.auth.getUser();
    const uid = auth?.user?.id || 'anon';

    let done = 0;
    for (const file of Array.from(files)) {
      try {
        const meta = parseLegalFilename(file.name);
        const y = meta.year || new Date().getFullYear();
        // Clasificador simple de rama usando filename (puedes mejorar con lectura de texto)
        const catSlug = guessCategorySlugFromText(file.name); // 'familiar' o 'civil'

        // Ruta: uid/año/categoría/filename (sin cambiar)
        const path = `${uid}/${y}/${catSlug}/${file.name}`;

        // Subir a Storage manteniendo el nombre original
        const { error: upErr } = await supabase
          .storage.from('legal-pdfs')
          .upload(path, file, { upsert: false, cacheControl: '3600' });
        if (upErr) throw upErr;

        // Insert metadatos
        const { data: inserted, error: insErr } = await supabase
          .from('legal_documents')
          .insert({
            uploader_id: auth?.user?.id ?? null,
            title: meta.title || file.name.replace(/\.pdf$/i, ''),
            summary: null,
            year: meta.year || null,
            type: meta.type || 'Sentencia',
            tags: null,
            source: meta.source || null,
            court_room: null,
            case_number: meta.case_number || null,
            storage_path: path,
            file_size_bytes: file.size,
            original_filename: file.name
          })
          .select('id')
          .single();

        if (insErr) throw insErr;

        // Vincular categoría inferida
        await linkDocToCategory(inserted.id, catSlug);

      } catch (e: any) {
        console.error('Fallo con', file.name, e.message);
        // continúa con el siguiente
      } finally {
        done += 1;
        setProgress(Math.round((done / files.length) * 100));
      }
    }

    setRunning(false);
    onDone?.();
  }

  return (
    <Card className="p-6 space-y-3">
      <div className="font-medium">Subida masiva de PDFs (conserva el nombre original)</div>
      <Input type="file" accept="application/pdf" multiple onChange={e => setFiles(e.target.files)} />
      <div className="flex items-center gap-3">
        <Button onClick={handleRun} disabled={running || !files?.length}>
          <Upload className="h-4 w-4 mr-2" /> Subir selección
        </Button>
        <div className="text-sm text-muted-foreground">{progress}%</div>
      </div>
      {running && <Progress value={progress} />}
    </Card>
  );
}
