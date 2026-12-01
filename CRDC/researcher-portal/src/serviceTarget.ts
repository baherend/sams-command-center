// Service-time target from the center's procedural guide. The numbers are not kept here: they come
// from the database (private.service_target), returned with every per-item and summary result, so
// changing the target is a single edit there.
export type TargetLevel = 'ok' | 'warning' | 'overdue' | 'paused'

/** One open item's center time as returned by crdc.get_item_center_days. */
export type ItemTarget = { level: TargetLevel | null; days: number; targetDays: number; warningDays: number }

export function targetLabel(t: ItemTarget | undefined, en: boolean): string | null {
  if (!t) return null
  if (t.level === 'overdue') return en ? `Past the ${t.targetDays}-day target` : `تجاوز هدف ${t.targetDays} يومًا`
  if (t.level === 'warning') return en ? `Over ${t.warningDays} days` : `تجاوز ${t.warningDays} يومًا`
  if (t.level === 'paused') return en ? 'Waiting on the researcher' : 'بانتظار الباحث'
  return null
}

type Row = { item_id: number; is_open: boolean; center_days: number | string; target_level: string | null; target_days: number; warning_days: number }

export function toItemTargets(rows: Row[] | null | undefined): Map<number, ItemTarget> {
  return new Map((rows ?? []).filter((r) => r.is_open).map((r) => [r.item_id, {
    level: (r.target_level as TargetLevel | null) ?? null,
    days: Number(r.center_days),
    targetDays: Number(r.target_days),
    warningDays: Number(r.warning_days),
  }]))
}
