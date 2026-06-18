create table if not exists public.metricas_rendimiento (
    id bigserial primary key,
    cantidad_documentos integer not null,
    tiempo_respuesta_segundos numeric(10,4) not null,
    tiempo_rag_segundos numeric(10,4),
    endpoint text,
    modo text,
    fecha_prueba timestamptz not null default now()
);

create index if not exists idx_metricas_rendimiento_fecha_prueba
    on public.metricas_rendimiento (fecha_prueba desc);

create index if not exists idx_metricas_rendimiento_cantidad_documentos
    on public.metricas_rendimiento (cantidad_documentos);
