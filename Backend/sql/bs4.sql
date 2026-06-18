[
  {
    "table_name": "ai_messages",
    "column_name": "conversation_id",
    "foreign_table_name": "ai_conversations",
    "foreign_column_name": "id",
    "constraint_name": "ai_messages_conversation_id_fkey"
  },
  {
    "table_name": "case_comments",
    "column_name": "author_id",
    "foreign_table_name": "profiles",
    "foreign_column_name": "id",
    "constraint_name": "case_comments_author_id_fkey"
  },
  {
    "table_name": "case_comments",
    "column_name": "case_id",
    "foreign_table_name": "cases",
    "foreign_column_name": "id",
    "constraint_name": "case_comments_case_id_fkey"
  },
  {
    "table_name": "case_documents",
    "column_name": "case_id",
    "foreign_table_name": "cases",
    "foreign_column_name": "id",
    "constraint_name": "case_documents_case_id_fkey"
  },
  {
    "table_name": "case_documents",
    "column_name": "document_id",
    "foreign_table_name": "legal_documents",
    "foreign_column_name": "id",
    "constraint_name": "case_documents_document_id_fkey"
  },
  {
    "table_name": "case_events",
    "column_name": "case_id",
    "foreign_table_name": "cases",
    "foreign_column_name": "id",
    "constraint_name": "case_events_case_id_fkey"
  },
  {
    "table_name": "case_reminders",
    "column_name": "case_id",
    "foreign_table_name": "cases",
    "foreign_column_name": "id",
    "constraint_name": "case_reminders_case_id_fkey"
  },
  {
    "table_name": "case_tasks",
    "column_name": "assigned_to",
    "foreign_table_name": "profiles",
    "foreign_column_name": "id",
    "constraint_name": "case_tasks_assigned_to_fkey"
  },
  {
    "table_name": "case_tasks",
    "column_name": "case_id",
    "foreign_table_name": "cases",
    "foreign_column_name": "id",
    "constraint_name": "case_tasks_case_id_fkey"
  },
  {
    "table_name": "cases",
    "column_name": "client_id",
    "foreign_table_name": "clients",
    "foreign_column_name": "id",
    "constraint_name": "cases_client_id_fkey"
  },
  {
    "table_name": "documents",
    "column_name": "case_id",
    "foreign_table_name": "cases",
    "foreign_column_name": "id",
    "constraint_name": "documents_case_id_fkey"
  },
  {
    "table_name": "legal_document_categories",
    "column_name": "category_id",
    "foreign_table_name": "legal_categories",
    "foreign_column_name": "id",
    "constraint_name": "legal_document_categories_category_id_fkey"
  },
  {
    "table_name": "legal_document_categories",
    "column_name": "document_id",
    "foreign_table_name": "legal_documents",
    "foreign_column_name": "id",
    "constraint_name": "legal_document_categories_document_id_fkey"
  },
  {
    "table_name": "legal_document_chunks",
    "column_name": "document_id",
    "foreign_table_name": "legal_documents",
    "foreign_column_name": "id",
    "constraint_name": "legal_document_chunks_document_id_fkey"
  },
  {
    "table_name": "legal_document_texts",
    "column_name": "document_id",
    "foreign_table_name": "legal_documents",
    "foreign_column_name": "id",
    "constraint_name": "legal_document_texts_document_id_fkey"
  }
]