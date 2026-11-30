import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { databaseIntent, daysSince, statusLabel, waitingText } from '../src/assistantData.ts'

// Phrasings written by the team to reflect how researchers and staff ask; they are not collected
// from real users yet. Add real questions here as they arrive.
const RESEARCHER_STATUS = [
  'إيه حالة طلب البحث بتاعي؟',
  'حالة طلبي',
  'طلبي وصل لفين؟',
  'بحثي وصل لحد فين',
  'عايز أعرف طلبي فين',
  'ايه اخبار طلبي',
  'إيه أخبار رسالتي؟',
  'طلبي في أنهي مرحلة؟',
  'هو بحثي اتأخر ليه؟',
  'بحثي اتقبل ولا لسه؟',
  'رسالتي خلصت؟',
  'ما حالة طلبي؟',
  'أريد متابعة طلبي',
  'What is the status of my request?',
  'What is the status of my application?',
  'What is my request status?',
  'Where is my paper now?',
  'Has my paper been accepted?',
  'Any update on my thesis?',
]

const STAFF_QUEUE = [
  'Show my assigned requests',
  'إيه الشغل المسند ليا؟',
  'الطلبات اللي عندي',
  'طلباتي',
  'إيه اللي مستنيني؟',
  'عندي كام طلب؟',
  'إيه البنود اللي محتاجة تعيين؟',
  'What is waiting for me?',
  'Which items are unassigned?',
]

// Procedure questions that mention the asker's own work must stay with the guide.
const GUIDE = [
  'ما هي إجراءات النشر؟',
  'ما حالة البحث العلمي في مصر؟',
  'How do I track a paper after submission?',
  'إزاي أتابع طلبي؟',
  'أقدم بحثي فين؟',
  'أرفع رسالتي فين؟',
  'أنشر بحثي في أي مجلة؟',
  'لو بحثي اترفض أعمل إيه؟',
  'في حالة رفض بحثي هل أسترد الرسوم؟',
  'Where do I submit my paper?',
  'How do I pay for my request?',
  'كام رسوم نشر بحثي 30 صفحة؟',
]

for (const q of RESEARCHER_STATUS) assert.equal(databaseIntent(q, 'researcher'), 'researcher_status', q)
for (const q of STAFF_QUEUE) assert.equal(databaseIntent(q, 'staff'), 'staff_assigned', q)
for (const q of GUIDE) assert.equal(databaseIntent(q, 'researcher'), null, q)
// Each identity only gets its own kind of question.
assert.equal(databaseIntent('What is my request status?', 'staff'), null)
assert.equal(databaseIntent('Show my assigned requests', 'researcher'), null)

// Every question in the guide's measured eval sets stays with the guide.
for (const file of ['eval_set.json', 'holdout_set.json']) {
  const set = JSON.parse(readFileSync(new URL(`../../chatbot/eval/${file}`, import.meta.url), 'utf8'))
  const questions: string[] = [...set.retrieval.map((r: { q: string }) => r.q), ...set.refuse, ...set.calc.map((c: { q: string }) => c.q)]
  for (const q of questions) {
    assert.equal(databaseIntent(q, 'researcher'), null, `${file}: ${q}`)
    assert.equal(databaseIntent(q, 'staff'), null, `${file}: ${q}`)
  }
}

assert.equal(statusLabel('MIXED', false), 'حالات متعددة')
assert.equal(statusLabel('IN_PROGRESS', true), 'In progress')
assert.equal(statusLabel('SOMETHING_NEW', false), 'الحالة غير متاحة')

const now = new Date(2026, 10, 30, 0, 30)
assert.equal(daysSince(new Date(2026, 10, 29, 23, 50).toISOString(), now), 1)
assert.equal(daysSince(new Date(2026, 10, 30, 0, 10).toISOString(), now), 0)
assert.equal(waitingText(2, false), 'منذ يومين')
assert.equal(waitingText(12, false), 'منذ 12 يومًا')

console.log(`Murshid database intent tests passed (${RESEARCHER_STATUS.length + STAFF_QUEUE.length + GUIDE.length} phrasings + eval sets).`)
