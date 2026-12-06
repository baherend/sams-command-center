# CRDC — منصة مركز الاستشارات والبحوث والتطوير

أكاديمية السادات للعلوم الإدارية — Center for Research, Development & Consulting

> **هذا الملف هو المرجع الوحيد** لحالة المشروع وقواعده. أي معلومة عن المشروع (حالة، أمر، قاعدة، اسم بيئة) بتتكتب هنا بس. التفاصيل التقنية العميقة لمكوّنات بعينها في قسم «مراجع تقنية» آخر الملف.
>
> ⚠️ الريبو حاليًا **private**، وبرضو كل البيانات فيه وهمية (القاعدة سارية لو اتحوّل public في أي وقت). ممنوع ترفع بيانات باحثين حقيقية أو أسماء أو باسوردات أو مفاتيح أو `.env`.

## 1. نظرة عامة

**CRDC Platform** نموذج أولي تشغيلي (prototype) لمركز الاستشارات والبحوث والتطوير. بيجمع في تطبيق ويب واحد: تسجيل الباحثين، وتقديم طلبات الخدمات (رسالة علمية أو بحث للنشر)، ورفع إثبات الدفع، ومراجعة الكاشير للإيصالات، وإدارة الحالات من console واحد للموظفين، ولوحة مؤشرات.

- مبادرة تدريب وعرض **بدون ميزانية**: مفيش خدمات مدفوعة، ومفيش تعديل على موقع الأكاديمية الرسمي.
- **مش جاهز للإنتاج.**
- الريبو فيه مشروع تاني هو لوحة مكتب الرئيس (SAMS + Power BI)، وهو قسم 14.

## 2. الحالة الحالية

اللي اتبنى وبيتختبر في الـ CI:

- **قاعدة البيانات والأمان (`supabase/`):** schema اسمه `crdc`، وRLS على كل جداوله، وكل عمليات الكتابة المهمة عبر RPC (`SECURITY DEFINER`)، وحارس آخر أدمن، وسجل تدقيق (audit log) للإضافة فقط.
- **بوابة الباحثين:** تسجيل واستعادة كلمة المرور، والتحقق من الرقم القومي أو الجواز، وتعديل محدود للملف، وكتالوج الخدمات بحساب الرسوم (جنيه/دولار)، وطلب رسالة وطلب بحث منفصلين، ورفع ملف البحث ونسخه المعدّلة، ورفع إثبات الدفع.
- **كونسول الموظفين:** طابور طلبات بـ keyset pagination، وإسناد البنود مع فحص تضارب المصالح، وقرارات النشر، وطابور الكاشير لمراجعة الإيصالات، وطابور طلبات الاستشارات من الجهات، ولوحة مؤشرات (admin/viewer) ومؤشر زمن الخدمة.
- **المساعد مُرشِد:** بيشتغل داخل المتصفح (قسم 7).
- **CI/CD:** أربع workflows (قسم 11).
- **نموذج أولي غير منشور:** إيميلات تغيّر الحالة (`supabase/functions/send-status-emails`). محتاج موافقة المركز على عنوان المرسل والنص، وصاحب الحساب هو اللي يضبط مفتاح الإرسال.
- **المفتوح:** القرارات والافتراضات اللي مستنية تأكيد المركز في `CRDC/docs/database/decisions.md`.

## 3. التقنيات

| المكوّن | التقنية |
|---|---|
| الواجهة | React 19 + TypeScript + Vite (SPA، عربي RTL أولاً، AR/EN، وضع داكن). **من غير سيرفر مخصص** |
| الباك إند | Supabase فقط: PostgreSQL وAuth وRLS وRPC وStorage خاص |
| الاستضافة | Vercel (من `main`) + Supabase |
| الاختبارات | pgTAP (`supabase test db`) + Playwright E2E (مثبّت على `1.65.1`) |
| CI/CD | GitHub Actions |
| المساعد | مُرشِد: BM25 + e5 عبر `onnxruntime-web` داخل المتصفح |

**ممنوع:** ORM، سيرفر مخصص (Express/Node)، Docker للبوابة، أي خدمة مدفوعة (LLM APIs، vector DB مستضاف، monitoring مدفوع)، Stripe (الدفع بره المنصة: الباحث يدفع في القناة الرسمية ويرفع الإثبات)، ومكتبات جديدة من غير موافقة.

## 4. هيكل الريبو

```text
sams-command-center/
├── CRDC/
│   ├── researcher-portal/      # البوابة والكونسول (React + Vite + TypeScript)
│   │   ├── src/                # الكود كله في مستوى واحد، و murshid/ للمساعد
│   │   ├── public/murshid/     # index.json: فهرس المساعد
│   │   ├── e2e/                # اختبارات Playwright
│   │   ├── scripts/            # اختبارات المساعد
│   │   └── vercel.json         # CSP و security headers
│   ├── chatbot/                # Python: النسخة المرجعية لمُرشِد + المعرفة + التقييم
│   ├── RAG/                    # بيانات وفهرس خاصة بالمساعد (التفاصيل في chatbot/README.md)
│   └── docs/database/          # data-model و decisions و security-and-rls
├── supabase/
│   ├── migrations/             # ملفات SQL بتاريخ، ما بتتعدلش بعد التنفيذ
│   ├── tests/                  # اختبارات pgTAP
│   ├── scripts/seed_local.sh   # تحميل البيانات الوهمية (محلي بس، محمي)
│   ├── functions/              # send-status-emails (نموذج أولي)
│   ├── seed.sql                # مولّد البيانات الوهمية (محلي بس)
│   └── config.toml             # إعدادات الـ stack المحلي
├── database/  powerbi/  docs/  # لوحة مكتب الرئيس (قسم 14)
├── .github/workflows/          # الـ CI
└── README.md                   # المرجع الوحيد
```

## 5. الأدوار والأمان

| الدور | بيعمل إيه |
|---|---|
| **Researcher** | بيملك ملف واحد، يعدّل بيانات غير الهوية، يقدّم الطلبات، يرفع الملفات والإيصالات، ويتابع حالة بنوده. بيشوف بياناته فقط |
| **موظفين تشغيليين** (`reviewer`, `publication_reviewer`, `language_reviewer`, `statistician`, `digital_transformation_officer`, `plagiarism_officer`) | بيشوفوا البنود المسندة لهم فقط، ويغيّروا الحالات المسموحة بالـ RPC |
| **Cashier** | عمليات الدفع، وبيانات اتصال محدودة (الاسم والإيميل) من غير الرقم القومي أو الجواز |
| **Viewer** | مؤشرات مجمّعة فقط، من غير حالات فردية أو هويات |
| **Admin** | إشراف تشغيلي كامل، وإسناد البنود، وإدارة الأدوار (محمية بحارس آخر أدمن)، وقراءة `audit_log` |

القواعد:

- **RLS** مفعّل على كل جداول `crdc`. الصلاحية بتتحدد من مستخدم Auth المربوط بـ `researchers.auth_user_id` أو `staff_users.auth_user_id`. فحوصات الدور في الواجهة للعرض بس.
- الطلبات والحالات والدفع والنشر بتتكتب **عبر RPC فقط**، والـ RPC بيفحص الدور والملكية عند الدخول. كل دوال `SECURITY DEFINER` فيها `search_path` ثابت.
- **الوصول العام** (من غير تسجيل دخول) عبر schema `crdc_public` فقط، وفيه دالتين: `get_catalog()` و`submit_consultation_request(...)` (honeypot، وحد 3 طلبات لكل إيميل في 24 ساعة، و100 في الساعة إجمالاً). الدور `anon` **ماعندوش `USAGE` على `crdc` ولا `private`** ومينفعش يتمنحه. أي بيانات عامة جديدة تتضاف كحقول في الدالة، مش كصلاحيات جداول.
- **Exposed schemas** في Supabase: `crdc` و`crdc_public` (و`public`). schema `private` لازم **ما يتكشفش**.
- **Views آمنة:** `staff_dashboard_overview` و`viewer_dashboard_summary` (أرقام مجمّعة فقط)، و`cashier_request_contacts` (للكاشير والأدمن). كلها بتفلتر بالدور جوه الـ view.
- **Storage:** bucket `research-files` و`payment-receipts` خاصين، والمعاينة بروابط signed مؤقتة، ومفيش overwrite ولا delete.
- **Headers:** `CRDC/researcher-portal/vercel.json` فيه CSP وHSTS وغيرهم. أي remote origin جديد يتضاف هناك.
- **الأسرار:** كود المتصفح بيستخدم `VITE_SUPABASE_URL` و`VITE_SUPABASE_ANON_KEY` بس. مفتاح الـ service role عمره ما يتحط في كود الواجهة، وبيظهر بس في بيئات CI المحلية المؤقتة.

تفاصيل أكتر في `CRDC/docs/database/security-and-rls.md`.

## 6. قواعد العمل

- **المتقدم والعملة:** `egyptian` بالجنيه (`EGP`)، و`foreign` بالدولار (`USD`). أنواع العمل: `thesis` و`paper`. كل رسالة طلب مستقل، وكل بحث للنشر طلب مستقل. الطلب الواحد فيه بنود (items) كل واحد له رسم وحالة.
- **الرقم المرجعي:** الطلب بيتعمل بـ `crdc.create_service_request(...)` وبيرجّع `request_id`، وهو الرقم المرجعي اللي الباحث بياخده.
- **حالات البند:** `SUBMITTED` ثم `PAYMENT_ORDER` ثم `PAID` ثم `IN_PROGRESS` و`REVISIONS` ثم `COMPLETED` ثم `DELIVERED`. التغيير بـ `crdc.set_request_item_status(...)` فقط: بيمنع الـ viewer، ويتحقق من الانتقالات، ويقفل الصف، ويكتب `request_status_history`. **ممنوع** يستخدم لتحويل بند لـ `PAID`.
- **التحقق من البيانات:** الرقم القومي 14 رقم يبدأ بـ 2 أو 3 وبتاريخ ميلاد صحيح، والجواز بيتحول لحروف كبيرة، وعنوان العمل من 3 لـ 300 حرف، وعدد الصفحات `NULL` (لو الرسوم تسمح) أو من 1 لـ 2000، وملاحظة الحالة حتى 500 حرف.
- **ملف الباحث:** بيتعمل مرة واحدة مربوط بمستخدم Auth وإيميله. بيانات الهوية (الرقم القومي أو الجواز والجنسية) ما بتتعدلش من الباحث، والتصحيح من الأدمن. المسموح للباحث يعدّل الاسم والدرجة والتخصص فقط.
- **الدفع:** دفعة واحدة تغطي بند أو أكتر من **طلب واحد وعملة واحدة**، والبند ما يتقسمش على دفعات. الباحث يرفع الإيصال بـ `crdc.submit_payment_receipt(...)`، والكاشير أو الأدمن بس يوافق أو يرفض بـ `approve_payment_receipt` و`reject_payment_receipt`، والموافقة بتسجّل `PAID`. الإيصال PDF أو JPG أو PNG، حتى 5 MiB، و3 ملفات للدفعة. الدفعة بعد ما تتربط ببند بتتقفل. وتاريخ الدفع **ما يكونش في المستقبل ولا أقدم من تاريخ أمر الدفع**، والمقارنة بتاريخ القاهرة مش بتاريخ الـ UTC.
- **النشر:** سجل النشر بيتعمل بـ `crdc.create_publication_submission(...)` (أدمن أو مراجع مسند له بند النشر)، والقرارات `pending` و`revisions` و`accepted` و`rejected`، وبتتقبل في حالات `IN_PROGRESS` أو `REVISIONS` أو `COMPLETED`. تاريخ القبول بيتسجل من السيرفر أول مرة. قاعدة التحكيم قبل النشر: لو الطلب فيه تحكيم ونشر، بند النشر ما يتحركش لـ `IN_PROGRESS` أو ما بعدها إلا لما بند التحكيم يبقى `COMPLETED` أو `DELIVERED` (والاتنين يوصلوا `PAID` مع بعض)، والنشر اللي في طلب لوحده مستقل. بتتفرض بـ trigger `publish_requires_arbitration` في الـ migration `20261202090000_crdc_publish_requires_arbitration.sql`. حالة رفض التحكيم لسه مستنية قرار المركز (`CRDC/docs/database/decisions.md`).
- **الإسناد:** الإسناد على مستوى البند (`request_items.assigned_staff_id`)، من الأدمن فقط، لموظف نشط دوره مناسب للخدمة. وما حدش من الموظفين (حتى الأدمن) يتصرف في طلب ملفه الشخصي هو صاحبه.
- **مؤشر زمن الخدمة:** 30 يوم، وتحذير عند 20. بيتحسب بأيام المركز بعد خصم انتظار الباحث. الأرقام في `private.service_target()` فقط، وتتراجع بعد 3 شهور من التشغيل الفعلي.
- **طلبات الاستشارات:** بتتسجل من النموذج العام، وبيقراها الأدمن بس، وبتتعدل بـ `crdc.update_consultation_request(...)`.
- **لوحة المؤشرات:** `crdc.get_analytics_dashboard(p_days)` للأدمن والـ viewer، من غير بيانات شخصية، والإيراد منفصل بالجنيه والدولار.

الجداول وعلاقاتها في `CRDC/docs/database/data-model.md`.

## 7. المساعد مُرشِد

بيشتغل **داخل المتصفح** (`src/AssistantWidget.tsx` و`src/murshid/`)، من غير سيرفر ومن غير LLM:

- بيجاوب من **الدليل الإجرائي فقط** (استخراج نصوص مع بوابة رفض لو الدليل مفيهوش إجابة)، وبيحسب الرسوم من `crdc.fee_schedule`، وبيوجّه للمجلات من `journals.json`.
- الفهرس في `public/murshid/index.json` (بيتولّد بـ `CRDC/chatbot/scripts/export_web.py`)، ونموذج e5 بيتنزّل مرة من Hugging Face وبيتأكد من SHA-256. ممكن تستضيف الملفات بنفسك بـ `VITE_MURSHID_MODEL_BASE` (وتضيف الدومين في `connect-src` في `vercel.json`).
- `src/assistantData.ts` بيجاوب سؤالين من بيانات المستخدم نفسه (طلباتي الأخيرة، والبنود المسندة ليّا للموظف) بقراءات RLS عادية، من غير ما يبني SQL من نص المحادثة.
- الاختبارات: `npm run test:murshid` و`npm run test:assistant-data`. النسخة المرجعية Python وشرحها الكامل في `CRDC/chatbot/README.md`.

## 8. البيئات

| البيئة | الاستخدام | القواعد |
|---|---|---|
| **Local Supabase stack** (محتاج Docker) | التطوير واختبارات pgTAP وE2E، وهو اللي بيشتغل في الـ CI | `supabase start` ثم `supabase db reset` (بيطبّق migrations بس) ثم `bash supabase/scripts/seed_local.sh` |
| **`sams test`** (Supabase مستضاف، بالاسم ده في لوحة Supabase) | مشروع CRDC التجريبي، وبوابة Vercel شغالة عليه | عليه بيانات وهمية وحسابات اختبار الفريق. ممنوع بيانات حقيقية. إعادة تحميل الـ seed عليه قرار صاحب المشروع |
| **`sams-dev`** (Supabase مستضاف مشترك) | بيشتغل عليه أكتر من مشروع (منها لوحة الأكاديمية) | ممكن تتنشر عليه migrations الـ CRDC بعد موافقة صاحب المشروع، لكن **`seed.sql` ممنوع نهائياً** |

**الـ seed:** `supabase/seed.sql` للـ local فقط، وبيرفض يشتغل من غير `crdc.allow_seed=on`، وبيرفض لو فيه باحثين غير وهميين. بيولّد باحثين وهميين بإيميلات `@example.test`. السكريبت `seed_local.sh` بيتأكد إن قاعدة البيانات local على `127.0.0.1:54322` قبل ما يشغّله. ملف `config.toml` مقفّل عليه التحميل التلقائي.

## 9. التشغيل المحلي والاختبارات

```bash
npx supabase start
npx supabase db reset
bash supabase/scripts/seed_local.sh
npx supabase test db

cd CRDC/researcher-portal
npm ci
npm run dev
npm run test:e2e
```

- في PowerShell استخدم `;` بدل `&&`، وخلّي الملفات UTF-8 من غير BOM.
- لو جهازك من غير Docker، الاختبارات بتتشغل في الـ CI بدل الـ local.
- **متغيرات البيئة:** الواجهة بتقرأ `VITE_SUPABASE_URL` و`VITE_SUPABASE_ANON_KEY` من `CRDC/researcher-portal/.env.local` (النموذج في `.env.example`)، واختياري `VITE_MURSHID_MODEL_BASE`. اختبارات E2E بتقرأ `SUPABASE_URL` و`SUPABASE_ANON_KEY` و`SUPABASE_SERVICE_ROLE_KEY` ولازم تشاور على الـ local stack فقط، وعمرها ما تتحط في ملف بيتعمله commit.
- **إعداد Supabase للتطوير:** ضيف `crdc` و`crdc_public` في API ← Exposed schemas وسيب `private` مكشوفش. في إعدادات روابط Auth اسمح بـ `http://localhost:5173` كـ redirect/site URL أثناء التطوير. تأكيد الإيميل يفضل مفعّل (الـ stack المحلي مظبوط على كده).
- **أوامر الـ package:** `dev` و`build` (بيعمل type-check) و`preview` و`test` و`test:e2e` و`test:murshid` و`test:assistant-data`.

## 10. النشر وقاعدة البيانات

- **الواجهة:** Vercel بتنشر تلقائياً من `main`.
- **تغيير في قاعدة البيانات:**
  1. اكتب ملف **جديد** بتاريخ في `supabase/migrations/`. ما تعدّلش ملف اتنفذ.
  2. افتح PR واستنى الـ CI أخضر. `crdc-sql-tests` بيبني قاعدة نضيفة من الـ migrations ويشغّل pgTAP.
  3. بعد الدمج، **صاحب المشروع فقط** يطبّقه على المشروع المستضاف بالترتيب ده:
     ```powershell
     git checkout main; git pull origin main
     npx supabase db push --remote --dry-run
     npx supabase db push --remote
     ```
     اقرا سطر `Target:` في أول المخرجات، وتأكد إنه المشروع المقصود وإن الـ dry run عرض الـ migrations المتوقعة بس.
  4. **لو مفيش عندك Supabase CLI وDocker:** نفس الخطوة 3 من **SQL Editor** بالترتيب ده: (أ) فحص قراءة فقط إن الجداول والأعمدة اللي بتعتمد عليها الـ migration موجودة، وإن الدالة الحية مطابقة للريبو (بصمة `md5` بعد إزالة `chr(13)`)، (ب) تشغيل نص ملف الـ migration نفسه، (ج) استعلام تحقق، (د) تسجيل التطبيق في `docs/operations/migrations-applied.md`. الاستعلامات الجاهزة في الملف ده. لو النص طويل واللصق اتقطع، للتعديل الصغير على دالة موجودة استخدم كتلة `do` بتعدّل التعريف الحالي وترفض لو ما لقتش النص المطلوب.
- **عن الـ CLI:** الافتراضي في `db reset` و`test db` هو الـ local، و`--remote` هو اللي بيوجّه للمشروع المستضاف.
- **ممنوع:** `supabase db reset --linked` (أو `--remote`)، و`supabase db push --include-seed`، و`supabase test db --remote`، وتطبيق `seed.sql` على أي مشروع مستضاف.
- **ممنوع التعديل اليدوي** من الـ Dashboard (policy أو دالة أو trigger). أي تعديل يتحول لـ migration في نفس اليوم. ده حصل قبل كده واتصلح بـ `20261202100000` و`20261203090000`. **الاستثناء الوحيد:** تشغيل ملف migration موجود فعلًا في الريبو (بنصه نفسه) من SQL Editor، وبعدها تتسجّل في `docs/operations/migrations-applied.md`.
- المشروع المستضاف لازم يكشف `crdc` و`crdc_public` في Exposed schemas، ومن غير `private`.
- **قبل أي إطلاق فعلي:** اتأكد من إعدادات Supabase Auth (تأكيد الإيميل، وحدود المعدل والـ CAPTCHA، وروابط الـ Redirect)، وموافقة المركز على إيميلات الحالة قبل ما تتنشر الدالة.

<!-- email-limit-note -->
### إيميلات Supabase Auth (قبل الإطلاق الفعلي)

**الوضع الحالي (مرحلة الاختبار والعرض على المسؤولين):** المشروع المستضاف على الخطة المجانية، وإيميلات التأكيد واستعادة كلمة المرور بتتبعت من خدمة Supabase المدمجة. حد الإرسال فيها **إيميلين في الساعة للمشروع كله**، وده مقبول للتجربة بس مش للاستخدام الفعلي. حسابات الاختبار بتتعمل من Dashboard ← Authentication ← Users ← Add user.

**الإعدادات اللي اتراجعت:** تأكيد الإيميل (Confirm email) شغّال، والدخول المجهول مقفول، وSite URL هو دومين الموقع المنشور، ومفيش Redirect URLs إضافية، وحدود تسجيل الدخول والتسجيل على قيمها الافتراضية (30 طلب كل 5 دقايق للـ IP).

**بعد ما المسؤولين يعتمدوا المشروع:**

1. نطلب إيميل رسمي خاص بالأكاديمية للمشروع (عنوان مرسل مخصص).
2. نظبط **Custom SMTP** بالإيميل ده في Supabase (Authentication ← Emails ← SMTP Settings)، وبعدها نرفع حد الإرسال من Authentication ← Rate Limits.
3. نراجع قوالب الإيميل ونصوصها. ولو دومين الموقع اتغيّر، نحدّث Site URL و`connect-src` في `vercel.json`.
4. نفعّل CAPTCHA من Attack Protection لو ظهر spam على التسجيل. وخيار منع كلمات المرور المسرّبة متاح على خطة Pro فقط.
5. نفعّل إيميلات تغيّر الحالة (`send-status-emails`) بعد موافقة المركز على المرسل والنص.

## 11. CI/CD

Workflows في `.github/workflows/`:

- `crdc-sql-tests.yml`: بيشتغل على الـ PR وعلى `main`، بيبني قاعدة محلية ويشغّل pgTAP واختبار التزامن لآخر أدمن.
- `crdc-portal-build.yml`: بيثبّت الاعتماديات ويشغّل `npm run build`.
- `crdc-researcher-e2e.yml`: بيشغّل البوابة على Supabase محلي ببيانات وهمية (بتتحمل بـ `seed_local.sh` فقط) باختبارات Playwright.
- `crdc-murshid-eval.yml`: بيتأكد إن `fees.json` مطابق لـ `fee_schedule`، وإن `index.json` محدّث، وإن دقة المساعد على مجموعتي الأسئلة ما قلّتش عن المقياس.

حافظ على:

- مسارات الـ path filters تغطي البوابة والـ migrations والاختبارات والـ workflow نفسه.
- استخدم `npm ci` في الـ CI، وPlaywright مثبّت على `1.65.1`.
- إعداد الـ CLI بـ `supabase/setup-cli@v3` و`version: v2.stable`. ولو فشل `supabase start` بسبب تحميل الـ images، فرّق بين تقييد الـ registry وبين تعارض منافذ أو فشل migration قبل ما تعيد التشغيل.
- ما تستبدلش قيم الـ CI المحلية ببيانات اعتماد مستضافة.

## 12. الشغل الجماعي

**الفروع:** `main` هو النسخة المتراجَعة، و**محدش يرفع عليها مباشرة**. كل واحد في فرع: `feature/<اسمك>-<الموضوع>` أو `fix/<موضوع>` أو `docs/<موضوع>`.

**الدورة:**

```bash
git checkout main
git pull origin main
git checkout -b feature/<اسمك>-<الموضوع>
# ... اشتغل ...
git add <الملفات>
git commit -m "رسالة بتقول عملت إيه"
git push -u origin feature/<اسمك>-<الموضوع>
```

وبعدها افتح Pull Request، وحد تاني يراجعه ويدمجه.

**قواعد:**

1. ادمج بانتظام (PR كل يومين تلاتة). الدمج الكبير في الآخر هو اللي بيعمل التعارضات.
2. `git pull origin main` وانت في فرعك قبل ما تكمل.
3. **ممنوع ترفع:** داتا حقيقية، صور أوراق أو شاشات فيها أسماء، باسوردات، مفاتيح Supabase، `.env`، ملفات `.pbix`.
4. ما تعملش `git add .` من غير ما تراجع الملفات.
5. **حدّث هذا الملف في نفس الـ PR** لو غيّرت وظيفة أو جدول أو أمر أو اسم بيئة. (فيه خانة في قالب الـ PR.)

**Power BI:** احفظ بصيغة `.pbip` مش `.pbix` (ملفات نصية Git بيقارنها)، وما تعدّلش نفس التقرير مع حد في نفس الوقت.

## 13. قواعد المساعدين (AI agents)

الملف ده إلزامي لأي مساعد ذكاء اصطناعي بيعدّل في الريبو:

- **ما تطبقش `supabase/seed.sql` على أي مشروع مستضاف.** الـ seed بيتحمل على الـ local بـ `seed_local.sh` فقط.
- **ما تشغّلش** `db reset --linked/--remote` ولا `db push --include-seed` ولا `test db --remote`.
- **migrations على المشروع المستضاف:** صاحب المشروع فقط، بعد الدمج وخضرة الـ CI، بالترتيب في قسم 10.
- **ما تعدّلش migration اتنفذ.** ملف جديد بتاريخ دايماً.
- كود المتصفح بيستخدم `VITE_SUPABASE_URL` و`VITE_SUPABASE_ANON_KEY` بس، ومفتاح الـ service role ما يتحطش في الواجهة.
- Supabase هو الباك إند الوحيد: **من غير ORM ولا سيرفر مخصص ولا خدمات مدفوعة ولا مكتبات جديدة** من غير موافقة.
- قبل ما توسّع أي workflow، اقرا تعريفات الـ migrations وسياسات RLS الفعلية.
- في PowerShell استخدم `;` بدل `&&`، والملفات UTF-8 من غير BOM.
- حدّث هذا الملف في نفس الـ PR لو غيّرت سلوك أو أمر. ومتكتبش أرقام ثابتة (عدد الجداول أو الاختبارات) هنا، المكان الوحيد للجداول `data-model.md`.
- الريبو private حاليًا، لكن اتعامل معاه كأنه ممكن يبقى public: من غير بيانات حقيقية أو أسماء أشخاص أو مفاتيح.

## 14. لوحة مكتب الرئيس (SAMS)

المشروع التاني في الريبو: داشبورد تنفيذي لرئيس الأكاديمية (مكتب الرئيس + حالة الأكاديمية) على **PostgreSQL في Supabase `sams-dev`** والتقارير على **Power BI**. شرحه الكامل وترتيب تشغيل ملفات القاعدة في [`docs/sams-dashboard.md`](docs/sams-dashboard.md)، وتفاصيل الملفات في `database/README.md` و`powerbi/README.md` و`docs/president_office_data_dictionary.md`.

⚠️ ملف `database/academy_demo_data/05_reset_and_core_data.sql` بيعمل `TRUNCATE ... CASCADE` على كل جداول `public` وجداول `president_office` المربوطة بيها. اقرا `database/academy_demo_data/README.md` قبل أي تشغيل، وما تشغّلوش على قاعدة فيها داتا حقيقية.

## 15. مراجع تقنية

- `CRDC/docs/database/data-model.md`: الجداول وعلاقاتها (المكان الوحيد لقائمة الجداول).
- `CRDC/docs/database/decisions.md`: القرارات والافتراضات المنتظرة تأكيد المركز.
- `CRDC/docs/database/security-and-rls.md`: الحسابات والأدوار وسياسات الصفوف.
- `docs/operations/migrations-applied.md`: سجل تطبيق الـ migrations على المشروع المستضاف واستعلامات الفحص والتحقق.
- `CRDC/chatbot/README.md`: شرح مُرشِد الكامل (النسخة المرجعية Python، والتقييم، وتحديث المعرفة).
- `supabase/functions/send-status-emails/README.md`: إيميلات الحالة (نموذج أولي غير منشور).
