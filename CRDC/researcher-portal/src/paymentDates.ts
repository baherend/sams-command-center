const cairoDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' })

/** Calendar date in Cairo (YYYY-MM-DD) for a moment in time. */
export function cairoToday(now: Date = new Date()): string {
  return cairoDate.format(now)
}

/**
 * Cairo calendar date (YYYY-MM-DD) on which the payment order was issued for the given items:
 * the earliest PAYMENT_ORDER event among them. Null when there is none.
 * A payment date earlier than this is rejected by the database.
 */
export function paymentOrderDate(
  history: { item_id: number | string; status_id: number; changed_at: string }[],
  paymentOrderStatusId: number | undefined,
  itemIds: (number | string)[],
): string | null {
  if (paymentOrderStatusId === undefined) return null
  const ids = new Set(itemIds.map(String))
  let earliest: number | null = null
  for (const row of history) {
    if (row.status_id !== paymentOrderStatusId || !ids.has(String(row.item_id))) continue
    const time = Date.parse(row.changed_at)
    if (Number.isNaN(time)) continue
    if (earliest === null || time < earliest) earliest = time
  }
  return earliest === null ? null : cairoToday(new Date(earliest))
}
