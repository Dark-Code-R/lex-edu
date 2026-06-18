create table if not exists public.metricas_chat (
    id bigserial primary key,
    cantidad_documentos integer not null,
    tiempo_respuesta_segundos numeric(10,4) not null,
    tiempo_rag_segundos numeric(10,4),
    tiempo_llm_segundos numeric(10,4),
    endpoint text,
    modo text,
    fallback_usado boolean,
    longitud_historial integer,
    fecha_prueba timestamptz not null default now()
);

create index if not exists idx_metricas_chat_fecha_prueba
    on public.metricas_chat (fecha_prueba desc);

create index if not exists idx_metricas_chat_cantidad_documentos
    on public.metricas_chat (cantidad_documentos);
