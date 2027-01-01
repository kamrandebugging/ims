import { dayOf } from '@ims/contracts';
import type { Prisma } from '@ims/db';

/** What a receipt shows. Everything is read from the database, and amounts are in paisa. */
export interface Receipt {
  institute: string;
  branch: string;
  receiptNo: string;
  paidOn: string;
  method: 'cash' | 'online';
  /** Who took the cash. Null for an online payment. */
  receivedBy: string | null;
  /** The number of the payment at the gateway. Null for cash. */
  transactionId: string | null;
  amountPaisa: bigint;
  students: { name: string; studentNo: string }[];
  invoices: { invoiceNo: string; student: string; month: string; paidPaisa: bigint }[];
  advancePaisa: bigint;
}

/** Null when there is no such payment. */
export async function readReceipt(
  tx: Prisma.TransactionClient,
  tenantId: string,
  paymentId: string,
): Promise<Receipt | null> {
  const payment = await tx.payment.findFirst({
    where: { tenantId, id: paymentId },
    include: {
      tenant: true,
      branch: true,
      student: true,
      receiver: { select: { name: true } },
      advance: { where: { refundId: null } },
      // The receipt shows what was received, also after a refund.
      allocations: {
        where: { refundId: null },
        include: { invoice: { include: { enrollment: { include: { student: true } } } } },
        orderBy: { id: 'asc' },
      },
    },
  });
  if (!payment) return null;
  const parts = payment.allocations.map(({ invoice, amountPaisa }) => ({
    invoice,
    student: invoice.enrollment.student,
    amountPaisa,
  }));
  const students = new Map(
    [payment.student, ...parts.map(({ student }) => student)].map((one) => [one.id, one]),
  );
  return {
    institute: payment.tenant.name,
    branch: payment.branch.name,
    receiptNo: payment.receiptNo,
    paidOn: dayOf(payment.paidOn),
    method: payment.provider === 'cash' ? 'cash' : 'online',
    receivedBy: payment.receiver?.name ?? null,
    transactionId: payment.providerTxnId,
    amountPaisa: payment.amountPaisa,
    students: [...students.values()].map(({ name, studentNo }) => ({ name, studentNo })),
    invoices: parts.map(({ invoice, student, amountPaisa }) => ({
      invoiceNo: invoice.invoiceNo,
      student: student.name,
      month: dayOf(invoice.period).slice(0, 7),
      paidPaisa: amountPaisa,
    })),
    advancePaisa: payment.advance.reduce((sum, { amountPaisa }) => sum + amountPaisa, 0n),
  };
}

/** For example Rs 1,250.50. Never a calculation with decimals. */
export function rupees(paisa: bigint): string {
  const whole = (paisa / 100n).toString().replace(/\B(?=(\d{3})+$)/g, ',');
  return `Rs ${whole}.${(paisa % 100n).toString().padStart(2, '0')}`;
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
/** Names are typed by people, in English or Urdu. Each one keeps its own direction. */
const text = (value: string) => `<bdi>${value.replace(/[&<>"']/g, (one) => ESCAPES[one]!)}</bdi>`;

const METHODS = { cash: 'Cash', online: 'Online' };
const METHODS_URDU = { cash: 'نقد', online: 'آن لائن' };

const label = (english: string, urdu: string) =>
  `<span class="label">${english} <span lang="ur" dir="rtl">${urdu}</span></span>`;
const row = (name: string, value: string) => `<tr><th>${name}</th><td>${value}</td></tr>`;

/** One page in English and Urdu. It loads nothing: the logo is inside it. */
export function receiptHtml(
  receipt: Receipt,
  logo: { contentType: string; content: Buffer } | null,
): string {
  const image = logo
    ? `<img alt="" src="data:${logo.contentType};base64,${logo.content.toString('base64')}">`
    : '';
  const students = receipt.students
    .map(({ name, studentNo }) => `${text(name)} (${text(studentNo)})`)
    .join('<br>');
  const lines = receipt.invoices.map(
    (one) =>
      `<tr><td>${text(one.invoiceNo)}</td><td>${text(one.student)}</td><td>${one.month}</td>` +
      `<td class="amount">${rupees(one.paidPaisa)}</td></tr>`,
  );
  if (receipt.advancePaisa > 0n) {
    lines.push(
      `<tr><td colspan="3">${label('Advance for the next invoice', 'اگلے بل کے لیے پیشگی')}</td>` +
        `<td class="amount">${rupees(receipt.advancePaisa)}</td></tr>`,
    );
  }
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${receipt.receiptNo}</title><style>
body { font: 13px/2.2 'Noto Sans', 'Noto Nastaliq Urdu', 'Urdu Typesetting', sans-serif; color: #1a1a1a; }
header { display: flex; align-items: center; gap: 16px; border-bottom: 2px solid #1a1a1a; padding-bottom: 12px; }
header img { max-width: 72px; max-height: 72px; }
h1 { font-size: 20px; margin: 0; }
h2 { font-size: 16px; margin: 20px 0 8px; }
[lang=ur] { font-family: 'Noto Nastaliq Urdu', 'Urdu Typesetting', serif; line-height: 2.2; }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; font-weight: 600; }
th, td { padding: 4px 8px 4px 0; vertical-align: middle; }
.parts { margin-top: 16px; }
.parts th, .parts td { border-bottom: 1px solid #bbb; }
.amount { text-align: right; white-space: nowrap; }
.total td, .total th { border-bottom: 2px solid #1a1a1a; font-weight: 700; }
</style></head><body>
<header>${image}<div><h1>${text(receipt.institute)}</h1>${text(receipt.branch)}</div></header>
<h2>${label('Payment receipt', 'ادائیگی کی رسید')}</h2>
<table>
${row(label('Receipt number', 'رسید نمبر'), text(receipt.receiptNo))}
${row(label('Date', 'تاریخ'), receipt.paidOn)}
${row(label('Student', 'طالب علم'), students)}
${row(label('Method', 'ادائیگی کا طریقہ'), `${METHODS[receipt.method]} <span lang="ur" dir="rtl">${METHODS_URDU[receipt.method]}</span>`)}
${receipt.receivedBy === null ? '' : row(label('Received by', 'وصول کنندہ'), text(receipt.receivedBy))}${receipt.transactionId === null ? '' : row(label('Transaction number', 'ٹرانزیکشن نمبر'), text(receipt.transactionId))}
</table>
<table class="parts">
<tr><th>${label('Invoice', 'بل')}</th><th>${label('Student', 'طالب علم')}</th><th>${label('Month', 'مہینہ')}</th><th class="amount">${label('Paid', 'ادا شدہ')}</th></tr>
${lines.join('\n')}
<tr class="total"><th colspan="3">${label('Total', 'کل رقم')}</th><td class="amount">${rupees(receipt.amountPaisa)}</td></tr>
</table>
</body></html>`;
}
