# سجل تطبيق الـ migrations على المشروع المستضاف

الـ migrations بتتطبق يدويًا بعد الدمج (القسم 10 في [`README.md`](../../README.md))، فبيتسجّل هنا كل تطبيق علشان الريبو والمشروع ما يختلفوش.
المشروع: **`sams test`** (مشروع CRDC المستضاف). لا يُطبَّق `seed.sql` عليه أبدًا.

| الملف | تاريخ التطبيق | الطريقة | التحقق |
|---|---|---|---|
| `20261202090000_crdc_publish_requires_arbitration.sql` | 2026-12-02 | SQL Editor | وجود الـ trigger والدالة (1 و1) + تجربة فعلية على طلب #641 |
| `20261202110000_crdc_payment_date_not_before_order.sql` | 2026-12-02 | SQL Editor | وجود الـ trigger والدالة (1 و1) + تجربة تاريخ سداد قديم (رُفض) وتاريخ النهارده (قُبل) |
| `20261203103000_crdc_payment_date_cairo_today.sql` | 2026-12-03 | SQL Editor (تعديل الدالة الحية بنفس التغيير؛ لصق الدالة كاملة فشل لأن النص اتقطع) | بصمة الدالة قبل التطبيق مطابقة للريبو بعد إزالة `chr(13)`، وبعده `uses_cairo_date = true` |

الـ migrations الأقدم من كده: **غير مسجّلة هنا**. قبل ما تعتمد على سجل كامل، قارن الريبو بالمشروع (راجع `supabase/migrations/20261202100000_crdc_reconcile_db_drift.sql` كمثال على فروق اتسجّلت).

## فحص قبل التطبيق (قراءة فقط)

```sql
select
  (select count(*) from information_schema.columns where table_schema='crdc' and table_name='fee_schedule' and column_name='option_code') as option_code_col,
  (select count(*) from information_schema.columns where table_schema='crdc' and table_name='request_status_history' and column_name in ('item_id','status_id','changed_at')) as history_cols,
  (select count(*) from information_schema.columns where table_schema='crdc' and table_name='payments' and column_name in ('payment_id','paid_at')) as payment_cols,
  (select count(*) from information_schema.schemata where schema_name='private') as private_schema;
```

## مقارنة دالة حية بدالة الريبو

```sql
select md5(replace(p.prosrc, chr(13), '')) as body_fingerprint
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'crdc' and p.proname = '<function_name>';
```

بصمة الريبو بتتجاب من قاعدة محلية متبنية من الـ migrations بنفس الاستعلام. لو الفرق نهايات أسطر بس (`CR+LF` من اللصق)، البصمة بعد `replace` بتتطابق.

## ملاحظة عن الـ SQL Editor

لصق نص طويل جدًا (دالة كاملة) ممكن يتقطع. للتعديلات الصغيرة على دالة موجودة، استخدم كتلة `do` بتقرأ التعريف الحالي (`pg_get_functiondef`) وتستبدل النص المطلوب وترفض لو ما لقتهوش.
