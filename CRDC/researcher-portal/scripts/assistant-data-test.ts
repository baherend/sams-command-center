import assert from 'node:assert/strict'
import { databaseIntent, statusLabel } from '../src/assistantData.ts'

assert.equal(databaseIntent('إيه حالة طلب البحث بتاعي؟', 'researcher'), 'researcher_status')
assert.equal(databaseIntent('What is the status of my request?', 'researcher'), 'researcher_status')
assert.equal(databaseIntent('What is the status of my application?', 'researcher'), 'researcher_status')
assert.equal(databaseIntent('Show my assigned requests', 'staff'), 'staff_assigned')
assert.equal(databaseIntent('ما هي إجراءات النشر؟', 'researcher'), null)
assert.equal(databaseIntent('What is my request status?', 'staff'), null)
// General questions that only mention a status word stay with the procedural guide.
assert.equal(databaseIntent('ما حالة البحث العلمي في مصر؟', 'researcher'), null)
assert.equal(databaseIntent('How do I track a paper after submission?', 'researcher'), null)
assert.equal(statusLabel('MIXED', false), 'حالات متعددة')
assert.equal(statusLabel('IN_PROGRESS', true), 'In progress')

console.log('Murshid database intent tests passed.')
