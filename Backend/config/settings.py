from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

try:
    from supabase import create_client
except Exception:
    create_client = None

BASE_DIR = Path(__file__).resolve().parent.parent
ENV_PATH = BASE_DIR / '.env'
load_dotenv(ENV_PATH, override=True)

SUPABASE_URL = os.getenv('SUPABASE_URL')
SUPABASE_KEY = os.getenv('SUPABASE_SERVICE_ROLE_KEY')
sb = create_client(SUPABASE_URL, SUPABASE_KEY) if (create_client and SUPABASE_URL and SUPABASE_KEY) else None

PDFS_DIR = BASE_DIR / 'dataset' / 'pdf' / 'subidos'
LOCAL_EXTRACTED_TXT_DIR = BASE_DIR / 'dataset' / 'txt'

SUPABASE_LEGAL_BUCKET = os.getenv('SUPABASE_LEGAL_BUCKET', 'legal-documents')
SUPABASE_LEGAL_TABLE = os.getenv('SUPABASE_LEGAL_TABLE', 'legal_documents')
SUPABASE_LEGAL_TEXTS_TABLE = os.getenv('SUPABASE_LEGAL_TEXTS_TABLE', 'legal_document_texts')
SUPABASE_LEGAL_CHUNKS_TABLE = os.getenv('SUPABASE_LEGAL_CHUNKS_TABLE', 'legal_document_chunks')

LLM_PROVIDER = (os.getenv('LLM_PROVIDER') or 'openai').strip().lower()

DEFAULT_CORS_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5175']
ENV_CORS_ORIGINS = os.getenv('CORS_ORIGINS', '')
CORS_ORIGINS = [origin.strip() for origin in ENV_CORS_ORIGINS.split(',') if origin.strip()] or DEFAULT_CORS_ORIGINS
PORT = int(os.getenv('PORT', '5000'))
