// Preview-only backend used by the single-file HTML preview. It is NOT part of the shipped app:
// it is imported only when the build sets VITE_DEMO=1. All figures below are made-up sample data.
import perms from "./perms.json";
import { Banknote } from "lucide-react";
import { NAV } from "../shell/nav";

const D = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};
const TS = (n: number, h = 10) => `${D(n)}T${String(h).padStart(2, "0")}:15:00.000Z`;
const ALL = (perms as { key: string }[]).map((p) => p.key);
const owner = {
  user_id: "u1",
  username: "owner",
  full_name: "Shop Owner",
  must_change_password: false,
  roles: ["Owner"],
  permissions: ALL,
};

type V = {
  id: string;
  sku: string;
  colour: string;
  capacity: string;
  cost: number;
  retail: number;
  wholesale: number;
  inst?: number;
  avail: number;
  value?: number;
};
const P = [
  {
    id: "p1",
    brand: "Singer",
    cat: "Refrigerators",
    name: "Frost-Free Fridge",
    model: "SR-250",
    serial: true,
    wm: 12,
    min: 3,
    v: [
      {
        id: "v1",
        sku: "FRG-250-SIL",
        colour: "Silver",
        capacity: "250L",
        cost: 4000000,
        retail: 5200000,
        wholesale: 4800000,
        inst: 5500000,
        avail: 7,
      },
      {
        id: "v2",
        sku: "FRG-250-BLK",
        colour: "Black",
        capacity: "250L",
        cost: 4100000,
        retail: 5350000,
        wholesale: 4900000,
        inst: 5650000,
        avail: 2,
      },
    ],
  },
  {
    id: "p2",
    brand: "Singer",
    cat: "Televisions",
    name: "Smart LED TV",
    model: "SL-43",
    serial: true,
    wm: 24,
    min: 3,
    v: [
      {
        id: "v3",
        sku: "TV-43",
        colour: "Black",
        capacity: "43in",
        cost: 3000000,
        retail: 4200000,
        wholesale: 3900000,
        inst: 4500000,
        avail: 9,
      },
    ],
  },
  {
    id: "p3",
    brand: "Singer",
    cat: "Fans",
    name: "Table Fan 16in",
    model: "TF-16",
    serial: false,
    wm: 6,
    min: 10,
    v: [
      {
        id: "v4",
        sku: "FAN-16",
        colour: "White",
        capacity: "",
        cost: 90000,
        retail: 150000,
        wholesale: 130000,
        avail: 48,
      },
    ],
  },
  {
    id: "p4",
    brand: "Walton",
    cat: "Air Conditioners",
    name: "Split AC 1.5 Ton",
    model: "WSI-18",
    serial: true,
    wm: 12,
    min: 2,
    v: [
      {
        id: "v5",
        sku: "AC-18",
        colour: "White",
        capacity: "1.5T",
        cost: 5200000,
        retail: 6800000,
        wholesale: 6300000,
        inst: 7200000,
        avail: 4,
      },
    ],
  },
  {
    id: "p5",
    brand: "Singer",
    cat: "Kitchen",
    name: "Rice Cooker 1.8L",
    model: "RC-18",
    serial: false,
    wm: 6,
    min: 5,
    v: [
      {
        id: "v6",
        sku: "RC-18",
        colour: "White",
        capacity: "1.8L",
        cost: 180000,
        retail: 290000,
        wholesale: 250000,
        avail: 3,
      },
    ],
  },
];
const productRows = P.map((p) => ({
  id: p.id,
  brand_id: "b-" + p.brand,
  brand: p.brand,
  category_id: "c-" + p.cat,
  category: p.cat,
  name: p.name,
  model: p.model,
  description: "",
  warranty_months: p.wm,
  warranty_terms: p.wm ? "Parts and labour" : "",
  min_stock: p.min,
  is_serialized: p.serial,
  is_active: true,
  available_total: p.v.reduce((s, v) => s + v.avail, 0),
  low_stock: p.v.reduce((s, v) => s + v.avail, 0) <= p.min,
  variants: p.v.map((v: V) => ({
    id: v.id,
    sku: v.sku,
    barcode: null,
    colour: v.colour,
    capacity: v.capacity,
    size: "",
    purchase_cost: v.cost,
    retail_price: v.retail,
    wholesale_price: v.wholesale,
    installment_price: v.inst ?? null,
    is_active: true,
    available: v.avail,
    on_hand_total: v.avail,
    stock_value: v.avail * v.cost,
  })),
}));
const stockRows = P.flatMap((p) =>
  p.v.map((v: V) => ({
    variant_id: v.id,
    product_id: p.id,
    label: `${p.name} ${p.model} · ${v.colour}`.trim(),
    brand: p.brand,
    category: p.cat,
    sku: v.sku,
    barcode: null,
    is_serialized: p.serial,
    min_stock: p.min,
    available: v.avail,
    reserved: 0,
    damaged: v.id === "v3" ? 1 : 0,
    warranty: 0,
    pending_inspection: v.id === "v1" ? 1 : 0,
    value: v.avail * v.cost,
    avg_cost: v.cost,
    low_stock: v.avail <= p.min,
  })),
);
const customers = [
  {
    id: "c1",
    code: "CUS-000001",
    name: "Karim Uddin",
    phone: "01711000001",
    alt_phone: "",
    address: "Zindabazar, Sylhet",
    customer_type: "retail",
    credit_limit: 0,
    nid: "",
    notes: "",
    is_active: true,
    price_tier_id: null,
    registered_on: D(-120),
    balance: 0,
  },
  {
    id: "c2",
    code: "CUS-000002",
    name: "Rahima Electronics",
    phone: "01822000002",
    alt_phone: "",
    address: "Amberkhana, Sylhet",
    customer_type: "wholesale",
    credit_limit: 50000000,
    nid: "",
    notes: "Dealer",
    is_active: true,
    price_tier_id: "t1",
    registered_on: D(-200),
    balance: 18500000,
  },
  {
    id: "c3",
    code: "CUS-000003",
    name: "Nasrin Akter",
    phone: "01933000003",
    alt_phone: "",
    address: "Ambarkhana",
    customer_type: "retail",
    credit_limit: 0,
    nid: "",
    notes: "",
    is_active: true,
    price_tier_id: null,
    registered_on: D(-60),
    balance: 2250000,
  },
];
const sale = (
  i: number,
  no: string,
  mode: string,
  cid: string | null,
  cust: string | null,
  total: number,
  paid: number,
  d: number,
) => ({
  id: "s" + i,
  number: no,
  mode,
  sale_date: D(d),
  customer_id: cid,
  customer: cust,
  grand_total: total,
  paid,
  due: total - paid,
});
const sales = [
  sale(1, "INV-000014", "retail", null, null, 5200000, 5200000, 0),
  sale(2, "INV-000013", "installment", "c3", "Nasrin Akter", 5500000, 1000000, -1),
  sale(3, "INV-000012", "wholesale", "c2", "Rahima Electronics", 9600000, 6000000, -2),
  sale(4, "INV-000011", "retail", "c1", "Karim Uddin", 450000, 450000, -3),
  sale(5, "INV-000010", "retail", null, null, 4200000, 4200000, -5),
];
const agrRow = (
  id: string,
  n: string,
  cid: string,
  cust: string,
  over: number,
  days: number,
  out: number,
) => ({
  id,
  number: n,
  sale_id: "s2",
  sale_number: "INV-000013",
  customer_id: cid,
  customer: cust,
  customer_phone: "01933000003",
  status: "active",
  down_payment: 1000000,
  total_payable: 4500000,
  collected: 4500000 - out,
  outstanding: out,
  next_due_date: D(over ? -days : 12),
  next_due_amount: 1125000,
  overdue_amount: over,
  max_days_overdue: days,
  installment_count: 4,
  created_on: D(-45),
});
const agreements = [
  agrRow("a1", "INS-000001", "c3", "Nasrin Akter", 1125000, 14, 3375000),
  agrRow("a2", "INS-000002", "c1", "Karim Uddin", 0, 0, 2250000),
];
const sched = (st: [string, number, string][]) =>
  st.map(([due, paid, status], i) => ({
    id: "i" + i,
    seq: i + 1,
    due_date: due,
    amount: 1125000,
    late_fee: 0,
    paid,
    superseded: false,
    effective: 1125000,
    remaining: 1125000 - paid,
    status,
    days_overdue: status === "overdue" ? 14 : 0,
  }));
const retRow = {
  id: "r1",
  number: "RET-000001",
  sale_id: "s5",
  sale_number: "INV-000010",
  customer: null,
  status: "requested",
  return_date: D(0),
  reason: "Not cooling",
  value: 4200000,
};
const accounts = [
  ["1000", "Cash in Hand", "asset", "debit", 8420000, 0],
  ["1010", "Bank Accounts", "asset", "debit", 21500000, 0],
  ["1100", "Accounts Receivable - Customers", "asset", "debit", 20750000, 0],
  ["1110", "Installment Receivable", "asset", "debit", 5625000, 0],
  ["1200", "Inventory", "asset", "debit", 98540000, 0],
  ["2000", "Accounts Payable - Suppliers", "liability", "credit", 0, 31200000],
  ["2100", "Unearned Installment Markup", "liability", "credit", 0, 0],
  ["3000", "Opening Balance Equity", "equity", "credit", 0, 120000000],
  ["4000", "Sales", "income", "credit", 0, 19400000],
  ["4010", "Sales Returns", "income", "debit", 0, 0],
  ["5000", "Cost of Goods Sold", "expense", "debit", 14900000, 0],
  ["6000", "Rent", "expense", "debit", 2500000, 0],
].map(([code, name, type, side, d, c]) => ({
  id: String(code),
  code,
  name,
  account_type: type,
  normal_side: side,
  is_system: true,
  is_active: true,
  debit: d,
  credit: c,
  balance: side === "debit" ? (d as number) - (c as number) : (c as number) - (d as number),
}));
const SETTINGS: Record<string, string> = {
  "shop.name": "Singer Pro Showroom",
  "shop.address": "Zindabazar, Sylhet",
  "shop.phone": "01700000000",
  "shop.email": "shop@example.com",
  "shop.invoice_footer": "Thank you for shopping with us.",
  "invoice.prefix": "INV-",
  "currency.code": "BDT",
  "currency.symbol": "৳",
  timezone: "Asia/Dhaka",
  "tax.enabled": "false",
  "tax.label": "VAT",
  "tax.default_rate_bp": "0",
  "tax.prices_include_tax": "false",
  "installment.default_markup_bp": "0",
  "installment.rounding_remainder": "last_installment",
  "installment.markup_recognition": "proportional_to_collections",
  "installment.min_down_payment_bp": "0",
  "installment.grace_days": "0",
  "installment.late_fee_enabled": "false",
  "installment.late_fee_bp": "0",
  "cash.require_session": "false",
  "customers.collect_nid": "false",
  "sales.credit_limit_enforced": "true",
  "stock.allow_negative": "false",
  "returns.require_inspection": "true",
  "backup.reminder_days": "7",
  "ui.language": "en",
};
const REPORTS = [
  ["sales_by_day", "Sales by day", "Sales", "range"],
  ["sales_by_product", "Sales by product", "Sales", "range"],
  ["sales_by_mode", "Sales by mode", "Sales", "range"],
  ["stock_valuation", "Stock valuation", "Inventory", "none"],
  ["customer_dues", "Customer dues", "Receivables and payables", "none"],
  ["installments_due", "Installments due or overdue", "Installments", "range"],
  ["profit_loss", "Profit and loss", "Financial", "range"],
  ["balance_sheet", "Balance sheet", "Financial", "as_of"],
].map(([id, title, group, period]) => ({ id, title, group, period }));
const cols = (a: [string, string, string][]) =>
  a.map(([key, label, kind]) => ({ key, label, kind }));

const H: Record<string, (a: Record<string, unknown>) => unknown> = {
  app_info: () => ({
    product: "Singer Pro",
    developer: "PETRA Software Solutions",
    version: "0.1.0 (preview)",
    data_dir: "C:\\Users\\Shop\\AppData\\Roaming\\SingerPro",
  }),
  setup_status: () => ({ needs_setup: false, startup_notice: null }),
  session: () => owner,
  login: () => owner,
  logout: () => null,
  branding: () => ({
    shop_name: SETTINGS["shop.name"],
    shop_address: SETTINGS["shop.address"],
    shop_phone: SETTINGS["shop.phone"],
    shop_email: SETTINGS["shop.email"],
    invoice_footer: SETTINGS["shop.invoice_footer"],
    currency_symbol: "৳",
    language: "en",
  }),
  logo_get: () => null,
  settings_get: () => SETTINGS,
  settings_update: () => [],
  db_status: () => ({
    schema_version: 6,
    journal_mode: "wal",
    foreign_keys: true,
    integrity_ok: true,
    integrity_detail: [],
  }),
  backup_status: () => ({ last_backup_at: TS(-2), reminder_days: 7, overdue: false }),
  backup_history: () => [
    {
      id: "bk1",
      at: TS(-2),
      kind: "backup",
      path: "D:\\Backups\\singerpro-2026.spbak",
      size_bytes: 2490368,
      status: "verified",
      note: null,
    },
  ],
  backup_default_dir: () => "C:\\Users\\Shop\\Documents\\SingerPro Backups",
  restore_pending: () => null,
  audit_list: () => ({
    total: 4,
    rows: [
      {
        id: "x1",
        at: TS(0, 9),
        actor_id: "u1",
        action: "sale.created",
        entity_type: "sale",
        entity_id: "s1",
        reason: null,
      },
      {
        id: "x2",
        at: TS(0, 8),
        actor_id: "u1",
        action: "cash.session_opened",
        entity_type: "cash_session",
        entity_id: "cs1",
        reason: null,
      },
      {
        id: "x3",
        at: TS(-1, 17),
        actor_id: "u1",
        action: "return.requested",
        entity_type: "return",
        entity_id: "r1",
        reason: null,
      },
      {
        id: "x4",
        at: TS(-2, 18),
        actor_id: "u1",
        action: "backup.created",
        entity_type: "backup",
        entity_id: "bk1",
        reason: null,
      },
    ],
  }),
  dashboard_get: () => ({
    today: D(0),
    sales: { today_net: 5650000, today_invoices: 2, month_net: 48200000, month_invoices: 31 },
    money: {
      cash_and_bank: 29920000,
      receivables: 26375000,
      payables: 31200000,
      month_profit: 6850000,
    },
    stock: { value: 98540000, low_items: 2 },
    installments: { overdue_count: 1, overdue_amount: 1125000, due_this_week: 2250000 },
    pending: {
      returns_awaiting_inspection: 1,
      expenses_awaiting_approval: 2,
      open_warranty_cases: 1,
    },
    last_days: [
      4200000, 8800000, 0, 13100000, 9500000, 17600000, 6400000, 0, 11800000, 20500000, 7300000,
      14200000, 9900000, 5650000,
    ].map((v, i) => [D(i - 13), v]),
  }),
  users_list: () => [
    {
      id: "u1",
      username: "owner",
      full_name: "Shop Owner",
      is_active: true,
      must_change_password: false,
      roles: ["Owner"],
      last_login_at: TS(0, 8),
      created_at: TS(-200),
    },
    {
      id: "u2",
      username: "cashier1",
      full_name: "Rubel Hossain",
      is_active: true,
      must_change_password: false,
      roles: ["Cashier"],
      last_login_at: TS(-1),
      created_at: TS(-90),
    },
    {
      id: "u3",
      username: "accounts",
      full_name: "Mitu Das",
      is_active: true,
      must_change_password: false,
      roles: ["Accountant"],
      last_login_at: TS(-3),
      created_at: TS(-90),
    },
  ],
  roles_list: () =>
    [
      "Owner",
      "Manager",
      "Accountant",
      "Cashier",
      "Sales Executive",
      "Inventory Officer",
      "Technician",
    ].map((n, i) => ({
      id: "r" + i,
      name: n,
      description: "",
      is_system: true,
      permissions: n === "Owner" ? ALL : ALL.slice(0, 10 + i * 3),
    })),
  permissions_list: () => perms,
  brands_list: () => [
    { id: "b-Singer", name: "Singer", is_active: true },
    { id: "b-Walton", name: "Walton", is_active: true },
  ],
  categories_list: () =>
    [...new Set(P.map((p) => p.cat))].map((c) => ({
      id: "c-" + c,
      name: c,
      parent_id: null,
      is_active: true,
    })),
  products_list: () => ({ total: productRows.length, rows: productRows }),
  product_get: (a) => productRows.find((p) => p.id === a.productId) ?? productRows[0],
  product_image_get: () => null,
  variants_search: () =>
    P.flatMap((p) =>
      p.v.map((v: V) => ({
        variant_id: v.id,
        product_id: p.id,
        label: `${p.brand} ${p.name} ${p.model} · ${v.colour}`,
        sku: v.sku,
        barcode: null,
        is_serialized: p.serial,
        purchase_cost: v.cost,
        retail_price: v.retail,
        wholesale_price: v.wholesale,
        installment_price: v.inst ?? null,
        available: v.avail,
      })),
    ),
  stock_levels: () => ({
    total: stockRows.length,
    total_value: stockRows.reduce((s, r) => s + r.value, 0),
    rows: stockRows,
  }),
  stock_movements: () => [],
  serials_list: () => [],
  stock_reconcile: () => [],
  suppliers_list: () => [
    {
      id: "sp1",
      name: "Singer Bangladesh Ltd",
      contact_person: "Mr. Habib",
      phone: "01800000011",
      alt_phone: "",
      email: "",
      address: "Dhaka",
      notes: "",
      is_active: true,
      balance: 24500000,
    },
    {
      id: "sp2",
      name: "Walton Hi-Tech",
      contact_person: "Ms. Salma",
      phone: "01800000022",
      alt_phone: "",
      email: "",
      address: "Gazipur",
      notes: "",
      is_active: true,
      balance: 6700000,
    },
  ],
  purchases_list: () => ({
    total: 2,
    rows: [
      {
        id: "pu1",
        number: "PO-000007",
        supplier_id: "sp1",
        supplier: "Singer Bangladesh Ltd",
        supplier_invoice_no: "SB-2291",
        order_date: D(-6),
        status: "confirmed",
        grand_total: 40000000,
        landed_total: 150000,
        paid: 15500000,
        credits: 0,
        due: 24500000,
        ordered_qty: 10,
        received_qty: 10,
      },
      {
        id: "pu2",
        number: "PO-000008",
        supplier_id: "sp2",
        supplier: "Walton Hi-Tech",
        supplier_invoice_no: null,
        order_date: D(-1),
        status: "draft",
        grand_total: 6700000,
        landed_total: 0,
        paid: 0,
        credits: 0,
        due: 6700000,
        ordered_qty: 2,
        received_qty: 0,
      },
    ],
  }),
  customers_list: () => customers,
  customer_get: (a) => customers.find((c) => c.id === a.customerId) ?? customers[0],
  tiers_list: () => [
    { id: "t1", name: "Gold dealer", adjust_bp: -300, is_active: true, customers: 1 },
  ],
  sales_list: () => ({ total: sales.length, rows: sales }),
  sale_get: (a) => {
    const s = sales.find((x) => x.id === a.saleId) ?? sales[0]!;
    return {
      sale: s,
      subtotal: s.grand_total,
      discount_total: 0,
      tax_total: 0,
      financing_charges: 0,
      returned_total: 0,
      notes: "",
      cashier: "Rubel Hossain",
      customer_phone: "01711000001",
      customer_address: "Sylhet",
      items: [
        {
          label: "Singer Frost-Free Fridge SR-250 · Silver",
          sku: "FRG-250-SIL",
          serial_no: "SN-88231",
          qty: 1,
          unit_price: s.grand_total,
          discount: 0,
          tax: 0,
          line_total: s.grand_total,
        },
      ],
      payments: [
        {
          id: "py1",
          receipt_no: "RCT-000031",
          method: "cash",
          amount: s.paid,
          paid_on: s.sale_date,
          reference: "",
          note: "",
          reverses_id: null,
        },
      ],
    };
  },
  agreements_list: () => ({
    total: 2,
    overdue_total: 1125000,
    outstanding_total: 5625000,
    rows: agreements,
  }),
  installments_overdue: () => [agreements[0]],
  agreement_get: (a) => ({
    agreement: agreements.find((x) => x.id === a.agreementId) ?? agreements[0],
    cash_price: 5200000,
    price_total: 5500000,
    principal: 4500000,
    markup_bp: 0,
    markup: 0,
    fees: [],
    late_fees_total: 0,
    rebates: 0,
    frequency: "monthly",
    first_due_date: D(-30),
    recognition_policy: "proportional_to_collections",
    earned_markup: 0,
    unearned_markup: 0,
    notes: "",
    grace_days: 0,
    items: sched([
      [D(-30), 1125000, "paid"],
      [D(-14), 0, "overdue"],
      [D(16), 0, "pending"],
      [D(46), 0, "pending"],
    ]),
    collections: [
      {
        id: "col1",
        receipt_no: "RCT-000028",
        kind: "payment",
        amount: 1125000,
        method: "cash",
        paid_on: D(-29),
        reference: "",
        note: "",
        reverses_id: null,
      },
    ],
    reschedules: [],
    followups: [
      { at: TS(-3), note: "Promised to pay on Friday", promise_date: D(2), actor: "Rubel Hossain" },
    ],
  }),
  returns_list: () => [
    retRow,
    {
      ...retRow,
      id: "r0",
      number: "RET-000000",
      status: "completed",
      reason: "Wrong colour",
      value: 5350000,
      sale_number: "INV-000009",
      customer: "Karim Uddin",
    },
  ],
  return_get: () => ({
    row: retRow,
    decision_note: null,
    refunds: [],
    items: [
      {
        id: "ri1",
        label: "Singer Smart LED TV SL-43",
        sku: "TV-43",
        serial_no: "SN-77410",
        qty: 1,
        value: 4200000,
        outcome: null,
        note: null,
      },
    ],
  }),
  warranty_list: () => [
    {
      id: "w1",
      number: "WTY-000001",
      serial_no: "SN-88231",
      label: "Frost-Free Fridge SR-250",
      customer: "Karim Uddin",
      status: "in_service",
      in_warranty: true,
      issue: "Not cooling",
      opened_on: D(-4),
      closed_on: null,
      resolution: null,
      warranty_expires_on: D(300),
    },
  ],
  warranty_get: () => ({
    case: {
      id: "w1",
      number: "WTY-000001",
      serial_no: "SN-88231",
      label: "Frost-Free Fridge SR-250",
      customer: "Karim Uddin",
      status: "in_service",
      in_warranty: true,
      issue: "Not cooling",
      opened_on: D(-4),
      closed_on: null,
      resolution: null,
      warranty_expires_on: D(300),
    },
    events: [
      { at: TS(-4), status: "open", note: "Not cooling", actor: "owner" },
      { at: TS(-3), status: "in_service", note: "Sent to service centre", actor: "owner" },
    ],
  }),
  expense_categories: () =>
    ["Rent", "Utilities", "Salaries", "Transport", "Marketing", "Repairs", "Miscellaneous"].map(
      (n, i) => ({ id: "ec" + i, name: n, account_code: "6000", is_active: true }),
    ),
  expenses_list: () => ({
    approved_total: 3120000,
    pending_count: 2,
    rows: [
      {
        id: "e1",
        number: "EXP-000012",
        expense_date: D(-1),
        category: "Rent",
        amount: 2500000,
        method: "bank",
        payee: "Landlord",
        description: "Shop rent",
        status: "pending",
        created_by: "accounts",
        decided_by: null,
        decision_note: null,
      },
      {
        id: "e2",
        number: "EXP-000011",
        expense_date: D(-1),
        category: "Transport",
        amount: 85000,
        method: "cash",
        payee: "Pickup",
        description: "Delivery charge",
        status: "pending",
        created_by: "cashier1",
        decided_by: null,
        decision_note: null,
      },
      {
        id: "e3",
        number: "EXP-000010",
        expense_date: D(-3),
        category: "Utilities",
        amount: 620000,
        method: "cash",
        payee: "Power board",
        description: "Electricity",
        status: "approved",
        created_by: "accounts",
        decided_by: "owner",
        decision_note: null,
      },
    ],
  }),
  cash_current: () => ({
    id: "cs1",
    number: "CSH-000009",
    status: "open",
    business_date: D(0),
    opening_cash: 2000000,
    opening_note: "",
    opened_by: "owner",
    opened_at: TS(0, 3),
    closed_by: null,
    closed_at: null,
    expected_cash: null,
    counted_cash: null,
    variance: null,
    close_note: null,
  }),
  cash_sessions: () => [],
  cash_summary: () => ({
    session: H.cash_current!({}),
    sales_by_mode: [["retail", 2, 5650000]],
    cash_sale_receipts: 5650000,
    cash_installment_receipts: 1125000,
    cash_refunds: 0,
    cash_expenses: 85000,
    cash_supplier_payments: 0,
    expected_cash: 8690000,
    receipts_by_method: [["cash", 6775000]],
    refunds_total: 0,
    expenses_total: 85000,
  }),
  accounts_list: () => accounts,
  trial_balance: () => ({
    as_of: null,
    rows: accounts,
    total_debit: 171335000,
    total_credit: 170600000,
    balanced: true,
  }),
  journal_list: () => ({ total: 0, rows: [] }),
  accounting_reconcile: () => [],
  reports_catalogue: () => REPORTS,
  report_run: (a) => {
    const id = a.reportId as string;
    if (id === "sales_by_product")
      return {
        id,
        title: "Sales by product",
        period: `${D(-30)} to ${D(0)}`,
        columns: cols([
          ["name", "Product", "text"],
          ["qty", "Net qty", "int"],
          ["revenue", "Net revenue (excl. tax)", "money"],
          ["cost", "Cost of goods", "money"],
          ["margin", "Gross margin", "money"],
        ]),
        rows: [
          ["Singer Frost-Free Fridge [FRG-250-SIL]", 8, 41600000, 32000000, 9600000],
          ["Singer Smart LED TV [TV-43]", 6, 25200000, 18000000, 7200000],
          ["Walton Split AC [AC-18]", 3, 20400000, 15600000, 4800000],
          ["Singer Table Fan [FAN-16]", 40, 6000000, 3600000, 2400000],
        ],
        totals: ["Total", 57, 93200000, 69200000, 24000000],
      };
    if (id === "profit_loss" || id === "balance_sheet")
      return {
        id,
        title: id === "profit_loss" ? "Profit and loss" : "Balance sheet",
        period: `${D(-30)} to ${D(0)}`,
        columns: cols([
          ["code", "Account", "text"],
          ["name", "Description", "text"],
          ["amount", "Amount", "money"],
        ]),
        rows:
          id === "profit_loss"
            ? [
                ["", "INCOME", null],
                ["4000", "Sales", 19400000],
                ["", "Total income", 19400000],
                ["", "COST OF GOODS", null],
                ["5000", "Cost of Goods Sold", 14900000],
                ["", "GROSS PROFIT", 4500000],
                ["6000", "Rent", 2500000],
                ["", "NET PROFIT", 2000000],
              ]
            : [
                ["", "ASSETS", null],
                ["1000", "Cash in Hand", 8420000],
                ["1200", "Inventory", 98540000],
                ["", "Total assets", 106960000],
                ["", "Balanced", 0],
              ],
        totals: null,
      };
    return {
      id,
      title: String((REPORTS.find((r) => r.id === id) ?? REPORTS[0]!).title),
      period: `${D(-30)} to ${D(0)}`,
      columns: cols([
        ["date", "Date", "date"],
        ["invoices", "Invoices", "int"],
        ["sales", "Sales (incl. tax)", "money"],
      ]),
      rows: [
        [D(-2), 5, 9600000],
        [D(-1), 7, 14200000],
        [D(0), 2, 5650000],
      ],
      totals: ["Total", 14, 29450000],
    };
  },
};


// ---- interactive sample flows (in memory only) ----
type SaleInLike = {
  mode: string; customer_id: string | null; items: { variant_id: string; qty: number; discount: number; serial_ids: string[] }[];
  payments: { amount: number }[];
  installment?: { markup_bp: number | null; count: number; frequency: string; first_due_date: string; fees: { label: string; amount: number }[] } | null;
};
const variantBy = (id: string) => {
  for (const p of P) for (const v of p.v) if (v.id === id) return { p, v: v as V };
  throw { code: "not_found", message: "variant" };
};
const unit = (mode: string, v: V) => (mode === "wholesale" ? v.wholesale : mode === "installment" ? (v.inst ?? v.retail) : v.retail);
function priceSale(si: SaleInLike) {
  const lines = si.items.map((i) => {
    const { v } = variantBy(i.variant_id);
    const u = unit(si.mode, v);
    return { variant_id: i.variant_id, unit_price: u, discount: i.discount, tax: 0, line_total: u * i.qty - i.discount, gross: u * i.qty, cash: v.retail * i.qty - i.discount };
  });
  const subtotal = lines.reduce((s, l) => s + l.gross, 0);
  const discount_total = lines.reduce((s, l) => s + l.discount, 0);
  return { subtotal, discount_total, tax_total: 0, grand_total: subtotal - discount_total, lines, cash: lines.reduce((s, l) => s + l.cash, 0) };
}
function plan(si: SaleInLike) {
  const pr = priceSale(si), t = si.installment!;
  const down = si.payments.reduce((s, p) => s + p.amount, 0);
  const principal = pr.grand_total - down;
  const markup = Math.round((principal * (t.markup_bp ?? 0)) / 10000);
  const fees = t.fees.reduce((s, f) => s + f.amount, 0);
  const total = principal + markup + fees;
  const base = Math.floor(total / t.count);
  const schedule: [string, number][] = Array.from({ length: t.count }, (_, i) => {
    const d = new Date(t.first_due_date);
    d.setMonth(d.getMonth() + (t.frequency === "monthly" ? i : 0));
    if (t.frequency === "weekly") d.setTime(new Date(t.first_due_date).getTime() + i * 7 * 86400000);
    return [d.toISOString().slice(0, 10), i === t.count - 1 ? total - base * (t.count - 1) : base];
  });
  return { cash_price: pr.cash, price_total: pr.grand_total, down_payment: down, principal, markup_bp: t.markup_bp ?? 0, markup, fees_total: fees, total_payable: total, schedule };
}
const schedules = new Map<string, { id: string; seq: number; due_date: string; amount: number; paid: number }[]>();
const seed = (id: string, due: number[], paidN: number) =>
  schedules.set(id, due.map((d, i) => ({ id: `${id}i${i}`, seq: i + 1, due_date: D(d), amount: 1125000, paid: i < paidN ? 1125000 : 0 })));
seed("a1", [-30, -14, 16, 46], 1);
seed("a2", [-60, -30, 0, 30], 2);
let nextSale = 15, nextAgr = 3, nextRct = 40;
H.sale_preview = (a) => {
  const r = priceSale(a.sale as SaleInLike);
  return { subtotal: r.subtotal, discount_total: r.discount_total, tax_total: 0, grand_total: r.grand_total, lines: r.lines.map((l) => ({ variant_id: l.variant_id, unit_price: l.unit_price, discount: l.discount, tax: 0, line_total: l.line_total })) };
};
H.installment_preview = (a) => plan(a.sale as SaleInLike);
H.sale_serials = (a) => Array.from({ length: 3 }, (_, i) => ({ id: `${a.variantId}-sn${i}`, serial_no: `SN-${String(a.variantId).toUpperCase()}-${100 + i}` }));
H.sale_create = (a) => {
  const si = a.sale as SaleInLike, pr = priceSale(si), paid = si.payments.reduce((s, p) => s + p.amount, 0);
  const cust = customers.find((c) => c.id === si.customer_id);
  const row = sale(nextSale, "INV-" + String(nextSale++ + 0).padStart(6, "0"), si.mode, cust?.id ?? null, cust?.name ?? null, pr.grand_total, paid, 0);
  sales.unshift(row);
  si.items.forEach((i) => { variantBy(i.variant_id).v.avail -= i.qty; });
  if (si.mode === "installment" && si.installment && cust) {
    const pl = plan(si), id = "a" + nextAgr, n = "INS-" + String(nextAgr++).padStart(6, "0");
    schedules.set(id, pl.schedule.map(([d, amt], i) => ({ id: id + "i" + i, seq: i + 1, due_date: d, amount: amt, paid: 0 })));
    agreements.unshift({ ...agrRow(id, n, cust.id, cust.name, 0, 0, pl.total_payable), sale_number: row.number, down_payment: pl.down_payment, total_payable: pl.total_payable, collected: 0, next_due_date: pl.schedule[0]![0], next_due_amount: pl.schedule[0]![1], installment_count: si.installment.count });
  }
  return { id: row.id, number: row.number, grand_total: row.grand_total, paid, due: row.due, receipts: ["RCT-" + String(nextRct++).padStart(6, "0")] };
};
const baseAgreementGet = H.agreement_get!;
H.agreement_get = (a) => {
  const sc = schedules.get(String(a.agreementId));
  if (!sc) return baseAgreementGet(a);
  const ag = agreements.find((x) => x.id === a.agreementId)!;
  const items = sc.map((x) => ({ ...x, late_fee: 0, superseded: false, effective: x.amount, remaining: x.amount - x.paid, status: x.paid >= x.amount ? "paid" : x.due_date < D(0) ? "overdue" : x.paid > 0 ? "partial" : "pending", days_overdue: x.paid < x.amount && x.due_date < D(0) ? Math.round((Date.parse(D(0)) - Date.parse(x.due_date)) / 86400000) : 0 }));
  const total = sc.reduce((s, x) => s + x.amount, 0);
  return { ...(baseAgreementGet(a) as object), agreement: ag, items, principal: total, first_due_date: sc[0]!.due_date, price_total: total + ag.down_payment, cash_price: total + ag.down_payment, collections: [], followups: [] };
};
H.installment_collect = (a) => {
  const c = a.collect as { agreement_id: string; amount: number };
  const sc = schedules.get(c.agreement_id), ag = agreements.find((x) => x.id === c.agreement_id);
  if (!sc || !ag) throw { code: "demo", message: "Collect on the agreement you just created, or create a new installment sale in POS." };
  let left = c.amount;
  for (const x of sc) { const take = Math.min(left, x.amount - x.paid); x.paid += take; left -= take; }
  ag.collected += c.amount - left; ag.outstanding -= c.amount - left;
  return { receipt: "RCT-" + String(nextRct++).padStart(6, "0"), allocations: [], outstanding: ag.outstanding };
};

export function installDemoBackend() {
  NAV.push({ id: "loans", label: "Loans", icon: Banknote, group: "Finance", phase: "P6", summary: "Bank and personal loans taken by the shop (preview).", anyOf: [] });
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
    invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
      if (cmd.startsWith("plugin:")) return null;
      const h = H[cmd];
      if (h) return h(args);
      if (
        /^(sale|customer|journal|supplier|purchase|stock|installment|expense|return|warranty|cash|brand|category|product|variant|user|role|tier|serial|account|import|report|backup|restore|logo|change)/.test(
          cmd,
        ) &&
        !/(_list|_get|_search)$/.test(cmd)
      )
        throw {
          code: "demo",
          message: "This is a read-only preview. Install the desktop app to make changes.",
        };
      return [];
    },
    transformCallback: () => 0,
    convertFileSrc: (s: string) => s,
    metadata: {},
  };
}
