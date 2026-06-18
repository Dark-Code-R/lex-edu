-- Jurix branch seed for first phase: Familiar + Constitucional
-- Safe to run multiple times.

insert into public.legal_categories (slug, name, description)
select v.slug, v.name, v.description
from (values
    ('familiar', 'Materia Familiar', 'Jurisprudencia y documentos de familia'),
    ('constitucional', 'Materia Constitucional', 'Jurisprudencia constitucional y control de derechos fundamentales')
) as v(slug, name, description)
where not exists (
    select 1
    from public.legal_categories c
    where lower(c.slug) = lower(v.slug)
);

update public.legal_documents
set materia = lower(trim(materia))
where materia is not null;

update public.legal_document_texts
set materia = lower(trim(materia))
where materia is not null;

update public.legal_document_chunks
set materia = lower(trim(materia))
where materia is not null;

insert into public.legal_document_categories (document_id, category_id)
select d.id, c.id
from public.legal_documents d
join public.legal_categories c
  on lower(c.slug) = lower(trim(d.materia))
where lower(trim(d.materia)) in ('familiar', 'constitucional')
  and not exists (
    select 1
    from public.legal_document_categories ldc
    where ldc.document_id = d.id
      and ldc.category_id = c.id
  );

create index if not exists idx_legal_documents_materia on public.legal_documents (materia);
create index if not exists idx_legal_document_texts_materia on public.legal_document_texts (materia);
create index if not exists idx_legal_document_chunks_materia on public.legal_document_chunks (materia);
create index if not exists idx_cases_area on public.cases (area);
