-- 1. تفعيل إضافة pg_trgm للبحث النصي السريع
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 2. عمل دالة ثابتة (Immutable) عشان نقدر نستخدمها في الـ Index
CREATE OR REPLACE FUNCTION crdc.immutable_normalize_arabic(p_text text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT crdc.normalize_arabic(p_text);
$$;

-- 3. إنشاء الـ GIN Index على عمود work_title
CREATE INDEX IF NOT EXISTS idx_service_requests_work_title_trgm
ON crdc.service_requests
USING gin (crdc.immutable_normalize_arabic(work_title) gin_trgm_ops);