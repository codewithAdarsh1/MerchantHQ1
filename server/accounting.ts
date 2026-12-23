import type {
  AccountingSummary,
  ExpenseCategory,
  ExpenseRecord,
  OrderRecord,
} from "./types.ts";

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  "Inventory Restock",
  "Delivery & Logistics",
  "Marketing & Ads",
  "Packaging",
  "Rent & Utilities",
  "Other",
];

export function computeAccountingSummary(
  orders: OrderRecord[],
  expenses: ExpenseRecord[]
): AccountingSummary {
  const completedOrders = orders.filter(
    (o) => o.status.toLowerCase() === "completed"
  );
  const pendingOrders = orders.filter(
    (o) => {
      const s = o.status.toLowerCase();
      return s !== "completed" && s !== "cancelled";
    }
  );

  const gross_revenue_npr = completedOrders.reduce(
    (sum, o) => sum + (Number(o.amount) || 0),
    0
  );
  const pending_revenue_npr = pendingOrders.reduce(
    (sum, o) => sum + (Number(o.amount) || 0),
    0
  );
  const total_expenses_npr = expenses.reduce(
    (sum, e) => sum + (Number(e.amount) || 0),
    0
  );
  const net_profit_npr = gross_revenue_npr - total_expenses_npr;
  const profit_margin_pct =
    gross_revenue_npr > 0
      ? Math.round((net_profit_npr / gross_revenue_npr) * 100)
      : 0;

  // Nepal standard 13% VAT reference estimate extracted from gross settled revenue
  const estimated_vat_13_pct_npr = Math.round(
    gross_revenue_npr - gross_revenue_npr / 1.13
  );

  const byCat = new Map<ExpenseCategory, { total: number; count: number }>();
  for (const exp of expenses) {
    const existing = byCat.get(exp.category) || { total: 0, count: 0 };
    existing.total += Number(exp.amount) || 0;
    existing.count += 1;
    byCat.set(exp.category, existing);
  }

  const expense_breakdown = Array.from(byCat.entries())
    .map(([category, vals]) => ({
      category,
      total_npr: vals.total,
      count: vals.count,
      share_pct:
        total_expenses_npr > 0
          ? Math.round((vals.total / total_expenses_npr) * 100)
          : 0,
    }))
    .sort((a, b) => b.total_npr - a.total_npr);

  return {
    gross_revenue_npr,
    pending_revenue_npr,
    total_expenses_npr,
    net_profit_npr,
    profit_margin_pct,
    estimated_vat_13_pct_npr,
    settled_orders_count: completedOrders.length,
    expenses_count: expenses.length,
    expense_breakdown,
  };
}

function escapeCsvCell(value: string | number): string {
  const s = String(value ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function formatBookkeepingCsv(
  orders: OrderRecord[],
  expenses: ExpenseRecord[],
  summary: AccountingSummary,
  currency: string = "NPR"
): string {
  const code = (currency || "NPR").trim().toUpperCase() || "NPR";
  const lines: string[] = [];

  lines.push("MerchantHQ Built-in Bookkeeping & P&L Statement");
  lines.push(["Metric", `Amount (${code})`].map(escapeCsvCell).join(","));
  lines.push(
    ["Settled Gross Revenue", summary.gross_revenue_npr]
      .map(escapeCsvCell)
      .join(",")
  );
  lines.push(
    ["Pending Collection", summary.pending_revenue_npr]
      .map(escapeCsvCell)
      .join(",")
  );
  lines.push(
    ["Total Operating Expenses", summary.total_expenses_npr]
      .map(escapeCsvCell)
      .join(",")
  );
  lines.push(
    ["Net Profit", summary.net_profit_npr].map(escapeCsvCell).join(",")
  );
  lines.push(
    ["Profit Margin (%)", `${summary.profit_margin_pct}%`]
      .map(escapeCsvCell)
      .join(",")
  );
  lines.push(
    ["Estimated 13% VAT Portion", summary.estimated_vat_13_pct_npr]
      .map(escapeCsvCell)
      .join(",")
  );

  lines.push("");
  lines.push("Expenses Ledger");
  lines.push(
    ["Expense ID", "Date", "Category", "Description", "Method", `Amount (${code})`]
      .map(escapeCsvCell)
      .join(",")
  );
  for (const exp of expenses) {
    lines.push(
      [
        exp.id,
        exp.date.slice(0, 10),
        exp.category,
        exp.description,
        exp.method,
        exp.amount,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }

  lines.push("");
  lines.push("Customer Orders Ledger");
  lines.push(
    ["Order ID", "Date", "Customer", "Method", "Status", `Amount (${code})`]
      .map(escapeCsvCell)
      .join(",")
  );
  for (const order of orders) {
    lines.push(
      [
        order.id,
        order.date.slice(0, 10),
        order.customer,
        order.method,
        order.status,
        order.amount,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }

  return lines.join("\n");
}
