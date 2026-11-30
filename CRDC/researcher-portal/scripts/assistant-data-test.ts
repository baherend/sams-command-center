import assert from 'node:assert/strict'
import { databaseIntent } from '../src/assistantData.ts'

assert.equal(databaseIntent('إيه حالة طلب البحث بتاعي؟', 'researcher'), 'researcher_status')
assert.equal(databaseIntent('What is the status of my request?', 'researcher'), 'researcher_status')\nassert.equal(databaseIntent('What is the status of my application?', 'researcher'), 'researcher_status')
assert.equal(databaseIntent('Show my assigned requests', 'staff'), 'staff_assigned')
assert.equal(databaseIntent('ما هي إجراءات النشر؟', 'researcher'), null)
assert.equal(databaseIntent('What is my request status?', 'staff'), null)

console.log('Murshid database intent tests passed.')
