import type { MoneyDifference } from '@ims/contracts';
import { Prisma } from './generated/prisma/client.js';

type Transaction = Prisma.TransactionClient;

interface Found {
  branchId: string;
  /** total: a sum of the branch. Everything else is a difference. */
  kind: string;
  sourceId: string | null;
  label: string;
  expected: bigint;
  actual: bigint;
}

/**
 * One statement, so that a payment at the same moment is seen with all its parts or not at
 * all. Every sum comes from its own rows, and never from another sum.
 */
const findMoney = (tenantId: string) => Prisma.sql`
  WITH me AS (SELECT ${tenantId}::uuid AS tenant_id),
  refunded AS (
    SELECT r.payment_id, sum(r.amount_paisa) AS amount FROM refunds r, me
    WHERE r.tenant_id = me.tenant_id AND r.status = 'approved' GROUP BY r.payment_id
  ),
  allocated AS (
    SELECT a.payment_id, sum(a.amount_paisa) AS amount FROM payment_allocations a, me
    WHERE a.tenant_id = me.tenant_id GROUP BY a.payment_id
  ),
  kept AS (
    SELECT e.payment_id, sum(e.amount_paisa) AS amount FROM advance_entries e, me
    WHERE e.tenant_id = me.tenant_id AND e.payment_id IS NOT NULL GROUP BY e.payment_id
  ),
  -- What a refund took from a later invoice that had used the advance.
  given_back AS (
    SELECT r.payment_id, sum(e.amount_paisa) AS amount
    FROM me JOIN advance_entries e ON e.tenant_id = me.tenant_id
    JOIN refunds r ON r.tenant_id = e.tenant_id AND r.id = e.refund_id
    WHERE e.invoice_id IS NOT NULL GROUP BY r.payment_id
  ),
  entries AS (
    SELECT l.branch_id, a.code, l.debit_paisa - l.credit_paisa AS amount, l.invoice_id,
      coalesce(l.payment_id, r.payment_id) AS payment_id
    FROM me JOIN ledger_entries l ON l.tenant_id = me.tenant_id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    LEFT JOIN refunds r ON r.tenant_id = l.tenant_id AND r.id = l.refund_id
  ),
  booked AS (
    SELECT payment_id,
      coalesce(sum(amount) FILTER (WHERE code = 'cash'), 0) AS cash,
      -coalesce(sum(amount) FILTER (WHERE code = 'fees'), 0) AS fees,
      -coalesce(sum(amount) FILTER (WHERE code = 'advance'), 0) AS advance
    FROM entries WHERE payment_id IS NOT NULL GROUP BY payment_id
  ),
  paid AS (
    SELECT p.branch_id, p.id, p.receipt_no, p.amount_paisa,
      coalesce(r.amount, 0) AS refunded,
      coalesce(a.amount, 0) AS allocated, coalesce(k.amount, 0) AS kept,
      coalesce(g.amount, 0) AS given_back,
      coalesce(b.cash, 0) AS cash, coalesce(b.fees, 0) AS fees, coalesce(b.advance, 0) AS advance
    FROM me JOIN payments p ON p.tenant_id = me.tenant_id
    LEFT JOIN refunded r ON r.payment_id = p.id
    LEFT JOIN allocated a ON a.payment_id = p.id
    LEFT JOIN kept k ON k.payment_id = p.id
    LEFT JOIN given_back g ON g.payment_id = p.id
    LEFT JOIN booked b ON b.payment_id = p.id
  ),
  lines AS (
    SELECT i.invoice_id, sum(i.amount_paisa) AS amount FROM invoice_items i, me
    WHERE i.tenant_id = me.tenant_id GROUP BY i.invoice_id
  ),
  settled AS (
    SELECT s.invoice_id, sum(s.amount) AS amount FROM (
      SELECT a.invoice_id, a.amount_paisa AS amount FROM payment_allocations a, me
      WHERE a.tenant_id = me.tenant_id
      UNION ALL
      SELECT e.invoice_id, -e.amount_paisa FROM advance_entries e, me
      WHERE e.tenant_id = me.tenant_id AND e.invoice_id IS NOT NULL
    ) s GROUP BY s.invoice_id
  ),
  used AS (
    SELECT e.invoice_id, -sum(e.amount_paisa) AS amount FROM advance_entries e, me
    WHERE e.tenant_id = me.tenant_id AND e.invoice_id IS NOT NULL AND e.refund_id IS NULL
    GROUP BY e.invoice_id
  ),
  used_booked AS (
    SELECT invoice_id, sum(amount) AS amount FROM entries
    WHERE invoice_id IS NOT NULL AND code = 'advance' GROUP BY invoice_id
  ),
  bills AS (
    SELECT i.branch_id, i.id, i.invoice_no, i.status, coalesce(l.amount, 0) AS total,
      coalesce(s.amount, 0) AS settled, coalesce(u.amount, 0) AS used,
      coalesce(b.amount, 0) AS used_booked
    FROM me JOIN invoices i ON i.tenant_id = me.tenant_id
    LEFT JOIN lines l ON l.invoice_id = i.id
    LEFT JOIN settled s ON s.invoice_id = i.id
    LEFT JOIN used u ON u.invoice_id = i.id
    LEFT JOIN used_booked b ON b.invoice_id = i.id
    WHERE i.status <> 'cancelled'
  ),
  totals AS (
    SELECT b.id AS branch_id,
      (SELECT coalesce(sum(amount_paisa), 0) FROM paid WHERE branch_id = b.id) AS payments,
      (SELECT coalesce(sum(refunded), 0) FROM paid WHERE branch_id = b.id) AS refunds,
      (SELECT coalesce(sum(allocated), 0) FROM paid WHERE branch_id = b.id) AS allocated,
      (SELECT coalesce(sum(kept), 0) FROM paid WHERE branch_id = b.id) AS advance,
      (SELECT coalesce(sum(amount), 0) FROM entries WHERE branch_id = b.id AND code = 'cash') AS cash
    FROM me JOIN branches b ON b.tenant_id = me.tenant_id
  ),
  found AS (
    SELECT t.branch_id, 'total' AS kind, NULL::uuid AS source_id, v.label,
      v.amount AS expected, v.amount AS actual
    FROM totals t, LATERAL (VALUES ('payments', t.payments), ('refunds', t.refunds),
      ('allocated', t.allocated), ('advance', t.advance), ('ledger', t.cash)) v (label, amount)
    UNION ALL
    SELECT branch_id, 'payment_parts', id, receipt_no, amount_paisa - refunded, allocated + kept
    FROM paid WHERE amount_paisa - refunded <> allocated + kept OR allocated < 0 OR kept < 0
    UNION ALL
    SELECT branch_id, 'payment_ledger', id, receipt_no, amount_paisa - refunded, cash
    FROM paid WHERE cash <> amount_paisa - refunded
      OR fees <> allocated - given_back OR advance <> kept + given_back
    UNION ALL
    SELECT branch_id, 'invoice_balance', id, invoice_no, total, settled
    FROM bills WHERE settled > total OR settled < 0 OR (status = 'paid') <> (settled = total)
    UNION ALL
    SELECT branch_id, 'invoice_ledger', id, invoice_no, used, used_booked
    FROM bills WHERE used <> used_booked
    UNION ALL
    SELECT branch_id, 'branch_ledger', NULL, 'cash', payments - refunds, cash
    FROM totals WHERE cash <> payments - refunds
  )
  SELECT branch_id AS "branchId", kind, source_id AS "sourceId", label,
    expected::bigint AS expected, actual::bigint AS actual
  FROM found ORDER BY kind, source_id`;

/** More differences than this are not stored. The number of all of them is. */
const MOST = 100;

export interface MoneyCheckResult {
  branchId: string;
  differences: number;
}

/**
 * Compares the payments, their parts, the refunds and the ledger of every branch, over all
 * time, and stores the result once for a day. Null when the day has its result already.
 */
export async function checkMoney(
  tx: Transaction,
  tenantId: string,
  day: string,
): Promise<MoneyCheckResult[] | null> {
  const before = await tx.moneyCheck.findFirst({ where: { tenantId, day: new Date(day) } });
  if (before) return null;
  const found = await tx.$queryRaw<Found[]>(findMoney(tenantId));
  const branches = Map.groupBy(found, ({ branchId }) => branchId);
  const results = [...branches].map(([branchId, rows]) => {
    const total = (label: string) =>
      rows.find((row) => row.kind === 'total' && row.label === label)?.actual ?? 0n;
    const differences = rows
      .filter(({ kind }) => kind !== 'total')
      .map(({ kind, sourceId, label, expected, actual }): MoneyDifference => ({
        kind: kind as MoneyDifference['kind'],
        sourceId,
        label,
        expectedPaisa: Number(expected),
        actualPaisa: Number(actual),
      }));
    return {
      tenantId,
      branchId,
      day: new Date(day),
      paymentsPaisa: total('payments'),
      refundsPaisa: total('refunds'),
      allocatedPaisa: total('allocated'),
      advancePaisa: total('advance'),
      ledgerPaisa: total('ledger'),
      differenceCount: differences.length,
      differences: differences.slice(0, MOST),
    };
  });
  const { count } = await tx.moneyCheck.createMany({ data: results, skipDuplicates: true });
  // Another worker stored the day at the same moment.
  if (count === 0) return null;
  return results.map(({ branchId, differenceCount }) => ({
    branchId,
    differences: differenceCount,
  }));
}
