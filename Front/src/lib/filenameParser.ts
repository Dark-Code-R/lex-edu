// lib/filenameParser.ts
export type ParsedName = {
  type?: 'Sentencia' | 'Ley' | 'Código' | 'Contrato' | 'Doctrina' | 'JURIX';
  source?: string;          // p.ej. 'TCP' (Tribunal Constitucional Plurinacional)
  case_number?: string;     // '0061/2013'
  year?: number;
  title?: string;           // para mostrar bonito
};

export function parseLegalFilename(name: string): ParsedName {
  const base = name.replace(/\.pdf$/i, '');
  // Ejemplos vistos: SCP_0061_2013-L, SCP_0714_2016_S1, SCP_0830_2022_S2, etc.
  // Heurística: SCP = Sentencia Constitucional Plurinacional (TCP)
  const m = base.match(/^SCP[_\- ]?(\d{3,4})[_\- ]?(\d{4})(?:[_\- ]?[A-Za-z0-9]+)?$/i);
  if (m) {
    const num = m[1];
    const year = Number(m[2]);
    const case_number = `${num}/${year}`;
    return {
      type: 'Sentencia',
      source: 'TCP',
      case_number,
      year,
      title: `SCP ${case_number} (TCP)`,
    };
  }

  // Otras reglas simples (amplía si tienes más formatos):
  if (/^CC|CODIGO|Código/i.test(base)) {
    return { type: 'Código', title: base };
  }
  if (/^LEY[_\- ]?\d+/i.test(base)) {
    const y = base.match(/(19|20)\d{2}/)?.[0];
    return { type: 'Ley', year: y ? Number(y) : undefined, title: base };
  }

  // Fallback
  return { type: 'Sentencia', title: base };
}
