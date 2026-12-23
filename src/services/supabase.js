import { createClient } from '@supabase/supabase-js';
import {
  INITIAL_BRANCHES,
  INITIAL_PRODUCTS,
  INITIAL_INVENTORY,
  INITIAL_SALES
} from './mockData.js';
import { isValidPhoneNumber, normalizePhoneInput, PHONE_NUMBER_ERROR } from '../utils/phone.js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const isConfigured = Boolean(
  supabaseUrl &&
  supabaseAnonKey &&
  !supabaseUrl.includes('YOUR_PROJECT')
);

export const supabase = isConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true
      }
    })
  : null;

// Local storage keys for resilient offline / demo mode
const LS_BRANCHES = 'magicmeat_branches';
const LS_PRODUCTS = 'magicmeat_products';
const LS_BRANCH_PRODUCT_PRICES = 'magicmeat_branch_product_prices';
const LS_INVENTORY = 'magicmeat_inventory';
const LS_SALES = 'magicmeat_sales';
const LS_CREDIT_PAYMENTS = 'magicmeat_credit_payments';
const LS_STOCK_MOVEMENTS = 'magicmeat_stock_movements';
const LS_CUSTOMERS = 'magicmeat_customers';

function normalizeBranchNames(branches) {
  return branches.map(branch => ({ ...branch }));
}

function getLocal(key, defaultVal) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : defaultVal;
  } catch (e) {
    return defaultVal;
  }
}

function setLocal(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
    return true;
  } catch (e) {
    console.warn('Storage quota exceeded', e);
    return false;
  }
}

function canUseLocalData(health) {
  return !isConfigured || health.status === 'schema_needed';
}

function localFallbackAllowed(health) {
  return canUseLocalData(health);
}

function cloudWriteFailure(health, error) {
  return {
    success: false,
    error: error || health.message || 'Could not save to Supabase.',
    source: 'supabase'
  };
}

// Ensure demo data is seeded in local store
if (!localStorage.getItem(LS_BRANCHES)) {
  setLocal(LS_BRANCHES, INITIAL_BRANCHES);
}
if (!localStorage.getItem(LS_PRODUCTS)) {
  setLocal(LS_PRODUCTS, INITIAL_PRODUCTS);
}
if (!localStorage.getItem(LS_INVENTORY)) {
  setLocal(LS_INVENTORY, INITIAL_INVENTORY);
}
if (!localStorage.getItem(LS_SALES)) {
  setLocal(LS_SALES, INITIAL_SALES);
}

// Health check state cache
let cachedHealth = null;
let lastHealthCheckTime = 0;

export async function checkSupabaseHealth(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedHealth && now - lastHealthCheckTime < 15000) {
    return cachedHealth;
  }

  if (!isConfigured || !supabase) {
    cachedHealth = {
      isConfigured: false,
      tablesExist: false,
      status: 'unconfigured',
      message: 'Supabase URL or Anon Key is missing from .env'
    };
    lastHealthCheckTime = now;
    return cachedHealth;
  }

  try {
    // Check if the branches table exists and can be queried
    const { data, error } = await supabase
      .from('branches')
      .select('id')
      .limit(1);

    if (error) {
      if (
        error.code === 'PGRST205' ||
        error.code === '42P01' ||
        error.message?.includes('schema cache') ||
        error.message?.includes('does not exist')
      ) {
        cachedHealth = {
          isConfigured: true,
          tablesExist: false,
          status: 'schema_needed',
          message: 'Supabase project connected, but database schema has not been run yet.'
        };
      } else {
        cachedHealth = {
          isConfigured: true,
          tablesExist: false,
          status: 'error',
          message: error.message
        };
      }
    } else {
      cachedHealth = {
        isConfigured: true,
        tablesExist: true,
        status: 'live',
        message: 'Connected to live Supabase database with all tables active!'
      };
    }
  } catch (err) {
    cachedHealth = {
      isConfigured: true,
      tablesExist: false,
      status: 'offline',
      message: err.message || 'Network error reaching Supabase.'
    };
  }

  lastHealthCheckTime = now;
  return cachedHealth;
}

// ---------------------------------------------------------------------
// Unified Data API (Automated fallback to local store if tables missing)
// ---------------------------------------------------------------------

export async function fetchBranches() {
  const health = await checkSupabaseHealth();
  if (health.tablesExist && supabase) {
    const { data, error } = await supabase
      .from('branches')
      .select('*')
      .order('code');
    if (!error && data && data.length > 0) {
      const branches = normalizeBranchNames(data);
      setLocal(LS_BRANCHES, branches);
      return { data: branches, source: 'supabase' };
    }
    if (!error) return { data: [], source: 'supabase' };
    if (!canUseLocalData(health)) return { data: [], source: 'supabase', error: error.message };
  }
  if (!canUseLocalData(health)) return { data: [], source: 'supabase', error: health.message };
  const branches = normalizeBranchNames(getLocal(LS_BRANCHES, INITIAL_BRANCHES));
  setLocal(LS_BRANCHES, branches);
  return { data: branches, source: 'local' };
}

export async function fetchLoginBranches() {
  if (isConfigured && supabase) {
    try {
      const { data, error } = await supabase.rpc('get_branch_login_branches');
      if (!error && Array.isArray(data)) {
        return { data: normalizeBranchNames(data), source: 'supabase' };
      }
    } catch (error) {
      console.warn('Could not load login branches from Supabase:', error);
    }
  }

  return fetchBranches();
}

export async function fetchAdminLoginEmails() {
  if (!isConfigured || !supabase) {
    return { emails: [], error: 'Supabase is not configured.' };
  }

  try {
    const { data, error } = await supabase.rpc('get_admin_login_emails');
    if (error) return { emails: [], error: error.message };
    const emails = (Array.isArray(data) ? data : [])
      .map(email => typeof email === 'string' ? email.trim() : '')
      .filter(Boolean);
    return { emails, error: '' };
  } catch (error) {
    return {
      emails: [],
      error: error instanceof Error ? error.message : 'Could not load the Admin email.'
    };
  }
}

export async function fetchProducts(branchId) {
  const health = await checkSupabaseHealth();
  if (health.tablesExist && supabase) {
    let query = supabase
      .from('products')
      .select('*')
      .order('name');
    if (branchId) {
      query = query.or(`branch_id.is.null,branch_id.eq.${branchId}`);
    }
    const { data, error } = await query;
    if (!error && data) {
      let products = data;
      if (branchId) {
        const { data: branchPrices, error: priceError } = await supabase
          .from('branch_product_prices')
          .select('product_id, price_per_kg')
          .eq('branch_id', branchId);
        if (priceError) {
          return { data, source: 'supabase', error: priceError.message };
        }
        const pricesByProduct = new Map((branchPrices || []).map(row => [row.product_id, Number(row.price_per_kg)]));
        products = data.map(product => pricesByProduct.has(product.id)
          ? { ...product, price_per_kg: pricesByProduct.get(product.id) }
          : product);
      }
      if (!branchId) setLocal(LS_PRODUCTS, data);
      return { data: products, source: 'supabase' };
    }
    if (!canUseLocalData(health)) return { data: [], source: 'supabase', error: error.message };
  }
  if (!canUseLocalData(health)) return { data: [], source: 'supabase', error: health.message };
  const products = getLocal(LS_PRODUCTS, INITIAL_PRODUCTS);
  const branchPrices = getLocal(LS_BRANCH_PRODUCT_PRICES, {});
  const branchOverrides = branchId ? branchPrices[branchId] || {} : {};
  return {
    data: (branchId ? products.filter(product => !product.branch_id || product.branch_id === branchId) : products)
      .map(product => branchOverrides[product.id] === undefined
        ? product
        : { ...product, price_per_kg: Number(branchOverrides[product.id]) }),
    source: 'local'
  };
}

export async function fetchBranchStock(branchId) {
  const health = await checkSupabaseHealth();
  if (health.tablesExist && supabase) {
    const { data, error } = await supabase
      .from('branch_inventory')
      .select('product_id, stock_grams')
      .eq('branch_id', branchId);
    if (!error && data) {
      const stockMap = {};
      data.forEach(row => {
        stockMap[row.product_id] = row.stock_grams;
      });
      return { data: stockMap, source: 'supabase' };
    }
    if (error && !canUseLocalData(health)) {
      return { data: {}, source: 'supabase', error: error.message };
    }
  }
  if (!canUseLocalData(health)) return { data: {}, source: 'supabase', error: health.message };
  const allInv = getLocal(LS_INVENTORY, INITIAL_INVENTORY);
  return { data: allInv[branchId] || {}, source: 'local' };
}

export async function fetchAllSales({ branchId } = {}) {
  const health = await checkSupabaseHealth();
  if (health.tablesExist && supabase) {
    let query = supabase
      .from('sales')
      .select(`
        *,
        branches (name, code),
        sale_items (*)
      `)
      .order('created_at', { ascending: false });
    if (branchId) query = query.eq('branch_id', branchId);
    const { data, error } = await query;
    if (!error) {
      const formatted = (data || []).map(s => ({
        ...s,
        branch_name: s.branches?.code || s.branches?.name || 'Branch',
        invoice_code: `MM-${new Date(s.created_at).toISOString().slice(0, 10).replace(/-/g, '')}-${String(s.invoice_no).padStart(4, '0')}`,
        items: s.sale_items || []
      }));
      if (!branchId) setLocal(LS_SALES, formatted);
      return { data: formatted, source: 'supabase' };
    }
    return { data: [], source: 'supabase', error: error.message };
  }
  if (!canUseLocalData(health)) {
    return { data: [], source: 'supabase', error: health.message };
  }
  const sales = getLocal(LS_SALES, INITIAL_SALES);
  return {
    data: branchId ? sales.filter(sale => sale.branch_id === branchId) : sales,
    source: 'local'
  };
}

function formatCreditBill(sale) {
  const totalAmount = Number(sale.total_amount || 0);
  const paidAtSale = Math.min(totalAmount, Math.max(0, Number(sale.tendered_amount || 0)));
  const payments = sale.credit_payments || [];
  const paidLater = payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const isCreditBill = sale.payment_method === 'credit';
  return {
    ...sale,
    branch_name: sale.branches?.name || sale.branches?.code || sale.branch_name || 'Branch',
    invoice_code: sale.invoice_code || `MM-${new Date(sale.created_at).toISOString().slice(0, 10).replace(/-/g, '')}-${String(sale.invoice_no).padStart(4, '0')}`,
    items: sale.sale_items || sale.items || [],
    credit_payments: payments,
    is_credit_bill: isCreditBill,
    paid_at_sale: paidAtSale,
    paid_later: paidLater,
    paid_amount: Math.min(totalAmount, paidAtSale + paidLater),
    balance_due: Math.max(0, totalAmount - paidAtSale - paidLater)
  };
}

export async function fetchCreditHistory({ branchId } = {}) {
  const health = await checkSupabaseHealth();
  if (health.tablesExist && supabase) {
    let query = supabase
      .from('sales')
      .select('*, branches(name, code), sale_items(*), credit_payments(*)')
      .order('created_at', { ascending: false });
    if (branchId) query = query.eq('branch_id', branchId);
    const { data, error } = await query;
    if (!error) {
      return {
        data: (data || []).map(formatCreditBill).filter(sale => sale.is_credit_bill),
        source: 'supabase'
      };
    }
    if (!canUseLocalData(health)) return { data: [], source: 'supabase', error: error.message };
  }
  if (!canUseLocalData(health)) return { data: [], source: 'supabase', error: health.message };

  const sales = getLocal(LS_SALES, INITIAL_SALES);
  const payments = getLocal(LS_CREDIT_PAYMENTS, []);
  const history = sales
    .filter(sale => !branchId || sale.branch_id === branchId)
    .map(sale => formatCreditBill({
      ...sale,
      credit_payments: payments.filter(payment => payment.sale_id === sale.id)
    }))
    .filter(sale => sale.is_credit_bill);
  return { data: history, source: 'local' };
}

export async function fetchCreditCustomers({ branchId } = {}) {
  const result = await fetchCreditHistory({ branchId });
  if (result.error) return { data: [], source: result.source, error: result.error };

  const customers = new Map();
  for (const bill of result.data || []) {
    const name = String(bill.customer_name || '').trim();
    if (!name || name === 'Walk-in Customer') continue;
    const phone = String(bill.customer_phone || '').trim();
    const phoneKey = phone.replace(/[^0-9]/g, '');
    const key = phoneKey
      ? `phone:${phoneKey}`
      : `name:${bill.branch_id || ''}:${name.toLocaleLowerCase()}`;
    const customer = customers.get(key) || {
      id: key,
      customer_name: name,
      customer_phone: phone,
      branch_id: bill.branch_id,
      branch_name: bill.branch_name,
      branches: new Set(),
      total_amount: 0,
      paid_amount: 0,
      balance_due: 0,
      bill_count: 0,
      open_bill_count: 0,
      latest_at: bill.created_at,
      bills: []
    };
    customer.total_amount += Number(bill.total_amount || 0);
    customer.paid_amount += Number(bill.paid_amount || 0);
    customer.balance_due += Number(bill.balance_due || 0);
    customer.bill_count += 1;
    customer.open_bill_count += bill.balance_due > 0 ? 1 : 0;
    customer.branches.add(bill.branch_id);
    customer.bills.push(bill);
    if (new Date(bill.created_at) > new Date(customer.latest_at)) customer.latest_at = bill.created_at;
    if (!customer.customer_phone && phone) customer.customer_phone = phone;
    customers.set(key, customer);
  }

  return {
    data: Array.from(customers.values())
      .map(customer => ({ ...customer, branches: Array.from(customer.branches) }))
      .sort((a, b) => b.balance_due - a.balance_due || a.customer_name.localeCompare(b.customer_name)),
    source: result.source
  };
}

export async function fetchCustomers({ branchId, includeArchived = false } = {}) {
  if (!isConfigured || !supabase) {
    const customers = getLocal(LS_CUSTOMERS, []).filter(customer =>
      (!branchId || customer.branch_id === branchId) && (includeArchived || !customer.is_archived)
    );
    return {
      data: customers.slice().sort((a, b) => a.name.localeCompare(b.name)),
      source: 'local'
    };
  }

  let query = supabase
    .from('customers')
    .select('id, name, phone, address, branch_id, is_archived, created_at');
  if (branchId) query = query.eq('branch_id', branchId);
  if (!includeArchived) query = query.eq('is_archived', false);
  const { data, error } = await query.order('name', { ascending: true });
  if (error) {
    return { data: [], source: 'supabase', error: error.message };
  }
  return { data: data || [], source: 'supabase' };
}

export async function createCustomer({ name, phone, address = '', branchId }) {
  const rawPhone = String(phone || '').trim();
  if (!rawPhone) return { success: false, error: 'Enter the customer phone number.' };
  if (!isValidPhoneNumber(rawPhone)) return { success: false, error: PHONE_NUMBER_ERROR };
  const customer = {
    name: String(name || '').trim(),
    phone: normalizePhoneInput(rawPhone),
    address: String(address || '').trim() || null,
    branch_id: branchId || null,
    is_archived: false
  };
  if (!customer.name) return { success: false, error: 'Enter the customer name.' };
  if (!customer.branch_id) return { success: false, error: 'Choose a branch for this customer.' };

  if (!isConfigured || !supabase) {
    const customers = getLocal(LS_CUSTOMERS, []);
    const saved = { ...customer, id: `customer-${Date.now()}`, created_at: new Date().toISOString() };
    if (!setLocal(LS_CUSTOMERS, [...customers, saved])) {
      return { success: false, error: 'Could not save customer in this browser.' };
    }
    return { success: true, data: saved, source: 'local' };
  }

  const { data, error } = await supabase
    .from('customers')
    .insert(customer)
    .select('id, name, phone, address, branch_id, is_archived, created_at')
    .single();
  if (error) return { success: false, error: error.message, source: 'supabase' };
  return { success: true, data, source: 'supabase' };
}

export async function updateCustomer({ id, name, phone, address = '', branchId }) {
  const rawPhone = String(phone || '').trim();
  if (!rawPhone) return { success: false, error: 'Enter the customer phone number.' };
  if (!isValidPhoneNumber(rawPhone)) return { success: false, error: PHONE_NUMBER_ERROR };
  const customer = {
    name: String(name || '').trim(),
    phone: normalizePhoneInput(rawPhone),
    address: String(address || '').trim() || null,
    branch_id: branchId || null,
    is_archived: false
  };
  if (!id) return { success: false, error: 'Customer record was not found.' };
  if (!customer.name) return { success: false, error: 'Enter the customer name.' };
  if (!customer.branch_id) return { success: false, error: 'Choose a branch for this customer.' };

  if (!isConfigured || !supabase) {
    const customers = getLocal(LS_CUSTOMERS, []);
    if (!customers.some(item => item.id === id)) return { success: false, error: 'Customer record was not found.' };
    const updated = customers.map(item => item.id === id ? { ...item, ...customer } : item);
    if (!setLocal(LS_CUSTOMERS, updated)) return { success: false, error: 'Could not update customer in this browser.' };
    return { success: true, data: updated.find(item => item.id === id), source: 'local' };
  }

  const { data, error } = await supabase
    .from('customers')
    .update(customer)
    .eq('id', id)
    .select('id, name, phone, address, branch_id, is_archived, created_at')
    .single();
  if (error) return { success: false, error: error.message, source: 'supabase' };
  return { success: true, data, source: 'supabase' };
}

export async function deleteCustomer({ customer, branchIds = [] } = {}) {
  if (!customer) return { success: false, error: 'Customer record was not found.' };
  const uniqueBranchIds = [...new Set(branchIds.filter(Boolean))];
  if (!customer.is_registered && uniqueBranchIds.length === 0) {
    return { success: false, error: 'Choose a branch before hiding this customer.' };
  }

  if (!isConfigured || !supabase) {
    const customers = getLocal(LS_CUSTOMERS, []);
    const archived = customer.is_registered
      ? customers.map(item => item.id === customer.id ? { ...item, is_archived: true } : item)
      : [...customers, ...uniqueBranchIds.map((branch_id, index) => ({
          id: `archived-customer-${Date.now()}-${index}`,
          name: customer.customer_name,
          phone: customer.customer_phone || null,
          address: null,
          branch_id,
          is_archived: true,
          created_at: new Date().toISOString()
        }))];
    if (!setLocal(LS_CUSTOMERS, archived)) return { success: false, error: 'Could not hide customer from this browser.' };
    return { success: true, source: 'local' };
  }

  if (customer.is_registered) {
    const { error } = await supabase.from('customers').update({ is_archived: true }).eq('id', customer.id);
    if (error) return { success: false, error: error.message, source: 'supabase' };
    return { success: true, source: 'supabase' };
  }

  const records = uniqueBranchIds.map(branch_id => ({
    name: customer.customer_name,
    phone: customer.customer_phone || null,
    branch_id,
    is_archived: true
  }));
  const { error } = await supabase.from('customers').insert(records);
  if (error) return { success: false, error: error.message, source: 'supabase' };
  return { success: true, source: 'supabase' };
}

export async function recordCreditPayment({ saleId, amount, paymentMethod, notes = '', paymentDate }) {
  const numericAmount = Number(amount);
  if (!saleId || !Number.isFinite(numericAmount) || numericAmount <= 0) {
    return { success: false, error: 'Enter a payment amount greater than zero.' };
  }
  if (!['cash', 'upi', 'card'].includes(paymentMethod)) {
    return { success: false, error: 'Choose cash, UPI, or card for this payment.' };
  }
  const localNow = new Date();
  const today = new Date(localNow.getTime() - localNow.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate || '') || Number.isNaN(new Date(`${paymentDate}T00:00:00`).getTime()) || paymentDate > today) {
    return { success: false, error: 'Choose a valid payment date that is not in the future.' };
  }

  const health = await checkSupabaseHealth();
  if (health.tablesExist && supabase) {
    const { data, error } = await supabase.rpc('record_credit_payment', {
      p_sale_id: saleId,
      p_amount: numericAmount,
      p_payment_method: paymentMethod,
      p_notes: notes.trim() || null,
      p_payment_date: paymentDate
    });
    if (error) return { success: false, error: error.message };
    if (!data?.success) return { success: false, error: data?.error || 'Could not record this credit payment.' };
    return { success: true, data, source: 'supabase' };
  }

  if (!localFallbackAllowed(health)) return cloudWriteFailure(health);
  const sales = getLocal(LS_SALES, INITIAL_SALES);
  const sale = sales.find(record => record.id === saleId);
  if (!sale) return { success: false, error: 'Credit bill was not found.' };
  const payments = getLocal(LS_CREDIT_PAYMENTS, []);
  const current = formatCreditBill({
    ...sale,
    credit_payments: payments.filter(payment => payment.sale_id === saleId)
  });
  if (numericAmount > current.balance_due) {
    return { success: false, error: `Payment cannot exceed the remaining balance of ${current.balance_due}.` };
  }

  const payment = {
    id: `local-credit-${Date.now()}`,
    sale_id: saleId,
    branch_id: sale.branch_id,
    amount: Math.round(numericAmount * 100) / 100,
    payment_method: paymentMethod,
    notes: notes.trim(),
    payment_date: paymentDate,
    created_at: new Date().toISOString()
  };
  if (!setLocal(LS_CREDIT_PAYMENTS, [payment, ...payments])) {
    return { success: false, error: 'Could not save this payment in this browser.' };
  }
  return {
    success: true,
    data: { balance_due: Math.max(0, current.balance_due - payment.amount) },
    source: 'local'
  };
}

export async function recordCustomerCreditPayment({
  customerName,
  customerPhone,
  branchId = null,
  amount,
  paymentMethod,
  notes = ''
}) {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    return { success: false, error: 'Enter a payment amount greater than zero.' };
  }
  if (!['cash', 'upi', 'card'].includes(paymentMethod)) {
    return { success: false, error: 'Choose cash, UPI, or card for this payment.' };
  }

  const health = await checkSupabaseHealth();
  if (health.tablesExist && supabase) {
    const { data, error } = await supabase.rpc('record_customer_credit_payment', {
      p_customer_name: String(customerName || '').trim(),
      p_customer_phone: String(customerPhone || '').trim() || null,
      p_branch_id: branchId,
      p_amount: numericAmount,
      p_payment_method: paymentMethod,
      p_notes: String(notes || '').trim() || null
    });
    if (error) return { success: false, error: error.message };
    if (!data?.success) return { success: false, error: data?.error || 'Could not record this customer payment.' };
    return { success: true, data, source: 'supabase' };
  }

  if (!localFallbackAllowed(health)) return cloudWriteFailure(health);
  const phoneKey = String(customerPhone || '').replace(/[^0-9]/g, '');
  const sales = getLocal(LS_SALES, INITIAL_SALES)
    .filter(sale => sale.payment_method === 'credit' && (!branchId || sale.branch_id === branchId))
    .filter(sale => phoneKey
      ? String(sale.customer_phone || '').replace(/[^0-9]/g, '') === phoneKey
      : String(sale.customer_name || '').trim().toLocaleLowerCase() === String(customerName || '').trim().toLocaleLowerCase())
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  const payments = getLocal(LS_CREDIT_PAYMENTS, []);
  const allocations = [];
  let amountLeft = Math.round(numericAmount * 100) / 100;
  const customerDue = sales.reduce((sum, sale) => sum + formatCreditBill({
    ...sale,
    credit_payments: payments.filter(payment => payment.sale_id === sale.id)
  }).balance_due, 0);
  if (amountLeft > customerDue) {
    return { success: false, error: `Payment cannot exceed the customer's outstanding balance of ${customerDue.toFixed(2)}.` };
  }

  for (const sale of sales) {
    if (amountLeft <= 0) break;
    const balanceDue = formatCreditBill({
      ...sale,
      credit_payments: payments.filter(payment => payment.sale_id === sale.id)
    }).balance_due;
    const amountForSale = Math.min(balanceDue, amountLeft);
    if (amountForSale <= 0) continue;
    allocations.push({
      id: `local-credit-${Date.now()}-${allocations.length}`,
      sale_id: sale.id,
      branch_id: sale.branch_id,
      amount: Math.round(amountForSale * 100) / 100,
      payment_method: paymentMethod,
      notes: String(notes || '').trim(),
      created_at: new Date().toISOString()
    });
    amountLeft -= amountForSale;
  }
  if (!setLocal(LS_CREDIT_PAYMENTS, [...allocations, ...payments])) {
    return { success: false, error: 'Could not save this payment in this browser.' };
  }
  return {
    success: true,
    data: { amount_paid: Math.round(numericAmount * 100) / 100, amount_remaining: Math.max(0, customerDue - numericAmount), allocations },
    source: 'local'
  };
}

export async function fetchStockMovements({ branchId } = {}) {
  const health = await checkSupabaseHealth();
  if (health.tablesExist && supabase) {
    let query = supabase
      .from('stock_movements')
      .select('*, branches(name, code), products(name, category, sku)')
      .order('created_at', { ascending: false });
    if (branchId) query = query.eq('branch_id', branchId);
    const { data, error } = await query;
    if (!error) {
      const formatted = (data || []).map(movement => ({
        ...movement,
        branch_name: movement.branches?.name || movement.branches?.code || 'Branch',
        product_name: movement.products?.name || 'Product',
        product_sku: movement.products?.sku || '',
        category: movement.products?.category || ''
      }));
      return { data: formatted, source: 'supabase' };
    }
    if (!canUseLocalData(health)) return { data: [], source: 'supabase', error: error.message };
  }
  if (!canUseLocalData(health)) return { data: [], source: 'supabase', error: health.message };
  const movements = getLocal(LS_STOCK_MOVEMENTS, []);
  return {
    data: branchId ? movements.filter(m => m.branch_id === branchId) : movements,
    source: 'local'
  };
}

export async function processSale({
  branchId,
  customerName,
  customerPhone,
  paymentMethod,
  tenderedAmount,
  items,
  cashierName = 'Cashier'
}) {
  if (!isValidPhoneNumber(customerPhone, { required: false })) {
    return { success: false, error: PHONE_NUMBER_ERROR };
  }
  customerPhone = normalizePhoneInput(customerPhone);
  const health = await checkSupabaseHealth();

  if (health.tablesExist && supabase) {
    try {
      // 1. Attempt using create_sale RPC
      const rpcPayload = {
        p_customer_name: customerName || null,
        p_customer_phone: customerPhone || null,
        p_payment_method: paymentMethod,
        p_tendered_amount: Number(tenderedAmount || 0),
        p_items: items.map(it => ({
          product_id: it.id,
          qty_grams: it.grams,
          cutting_style: it.cuttingStyle || 'Curry Cut'
        })),
        p_branch_id: branchId
      };

      const { data, error } = await supabase.rpc('create_sale', rpcPayload);

      if (!error && data) {
        // Return structured receipt object
        return {
          success: true,
          invoiceCode: data.invoice_code || `MM-${data.invoice_no}`,
          invoiceNo: data.invoice_no,
          totalAmount: data.total_amount,
          source: 'supabase',
          data
        };
      } else if (error) {
        return { success: false, error: error.message, source: 'supabase' };
      }
    } catch (rpcErr) {
      return {
        success: false,
        error: rpcErr instanceof Error ? rpcErr.message : 'Supabase checkout failed.',
        source: 'supabase'
      };
    }
  }

  if (!localFallbackAllowed(health)) {
    return cloudWriteFailure(health, 'Could not save sale to Supabase. No sale was saved.');
  }

  // Local / Resilient fallback billing
  const allSales = getLocal(LS_SALES, INITIAL_SALES);
  const nextInvoiceNo = allSales.length > 0
    ? Math.max(...allSales.map(s => Number(s.invoice_no) || 1000)) + 1
    : 1001;

  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const invoiceCode = `MM-${dateStr}-${String(nextInvoiceNo).padStart(4, '0')}`;

  const branches = getLocal(LS_BRANCHES, INITIAL_BRANCHES);
  const curBranch = branches.find(b => b.id === branchId) || branches[0];

  const totalAmount = items.reduce(
    (acc, it) => acc + (it.grams / 1000) * Number(it.price_per_kg),
    0
  );
  const tenderedValue = Number(tenderedAmount);
  const tendered = Number.isFinite(tenderedValue) ? Math.max(0, tenderedValue) : totalAmount;
  const change = Math.max(0, tendered - totalAmount);

  const newSale = {
    id: 's-' + Date.now(),
    invoice_no: nextInvoiceNo,
    invoice_code: invoiceCode,
    branch_id: branchId || curBranch.id,
    branch_name: curBranch.name,
    cashier_name: cashierName,
    customer_name: customerName || 'Walk-in Customer',
    customer_phone: customerPhone || '',
    payment_method: paymentMethod,
    subtotal: totalAmount,
    total_amount: totalAmount,
    tendered_amount: tendered,
    change_amount: change,
    balance_due: Math.max(0, totalAmount - Math.min(totalAmount, tendered)),
    status: 'completed',
    created_at: new Date().toISOString(),
    items: items.map(it => ({
      product_name: it.name,
      qty_grams: it.grams,
      price_per_kg: it.price_per_kg,
      cutting_style: it.cuttingStyle || 'Curry Cut',
      line_total: (it.grams / 1000) * it.price_per_kg
    }))
  };

  // Deduct local inventory
  const allInv = getLocal(LS_INVENTORY, INITIAL_INVENTORY);
  const bInv = allInv[branchId] || {};
  items.forEach(it => {
    bInv[it.id] = Math.max(0, (bInv[it.id] || 0) - it.grams);
  });
  allInv[branchId] = bInv;
  if (!setLocal(LS_INVENTORY, allInv)) {
    return { success: false, error: 'Could not save inventory in this browser.', source: 'local' };
  }

  // Save sale
  const updatedSales = [newSale, ...allSales];
  if (!setLocal(LS_SALES, updatedSales)) {
    return { success: false, error: 'Could not save sale in this browser.', source: 'local' };
  }

  const saleMovements = newSale.items.map((item, index) => ({
    id: `local-sale-${newSale.id}-${index}`,
    branch_id: newSale.branch_id,
    branch_name: curBranch.name,
    product_id: items[index].id,
    product_name: item.product_name,
    movement_type: 'sale',
    qty_grams: -Number(item.qty_grams || 0),
    reference_id: newSale.id,
    notes: `Sale ${invoiceCode}`,
    created_at: newSale.created_at
  }));
  setLocal(LS_STOCK_MOVEMENTS, [...saleMovements, ...getLocal(LS_STOCK_MOVEMENTS, [])]);

  return {
    success: true,
    invoiceCode,
    invoiceNo: nextInvoiceNo,
    totalAmount,
    source: 'local',
    sale: newSale
  };
}

export async function addStockRecord({ branchId, productId, qtyGrams, notes = 'Stock Inward' }) {
  const health = await checkSupabaseHealth();
  if (health.tablesExist && supabase) {
    const { data, error } = await supabase.rpc('add_branch_stock', {
      p_branch_id: branchId,
      p_product_id: productId,
      p_qty_grams: qtyGrams,
      p_notes: notes
    });
    if (error) return cloudWriteFailure(health, error.message);
    if (data?.success !== true) return cloudWriteFailure(health, 'Supabase did not confirm the stock update.');
    return { success: true, source: 'supabase' };
  }

  if (!localFallbackAllowed(health)) {
    return cloudWriteFailure(health);
  }

  // Local update
  const allInv = getLocal(LS_INVENTORY, INITIAL_INVENTORY);
  if (!allInv[branchId]) allInv[branchId] = {};
  allInv[branchId][productId] = (allInv[branchId][productId] || 0) + Number(qtyGrams);
  if (!setLocal(LS_INVENTORY, allInv)) {
    return { success: false, error: 'Could not save stock in this browser.', source: 'local' };
  }
  const branch = getLocal(LS_BRANCHES, INITIAL_BRANCHES).find(item => item.id === branchId);
  const product = getLocal(LS_PRODUCTS, INITIAL_PRODUCTS).find(item => item.id === productId);
  const movement = {
    id: `local-inward-${Date.now()}`,
    branch_id: branchId,
    branch_name: branch?.name || 'Branch',
    product_id: productId,
    product_name: product?.name || 'Product',
    product_sku: product?.sku || '',
    category: product?.category || '',
    movement_type: 'inward',
    qty_grams: Number(qtyGrams),
    notes,
    created_at: new Date().toISOString()
  };
  setLocal(LS_STOCK_MOVEMENTS, [movement, ...getLocal(LS_STOCK_MOVEMENTS, [])]);
  return { success: true, source: 'local' };
}

export async function createProductRecord(product) {
  const health = await checkSupabaseHealth();
  if (health.tablesExist && supabase) {
    const { data, error } = await supabase
      .from('products')
      .insert([product])
      .select()
      .single();
    if (!error && data) return { success: true, data, source: 'supabase' };
    return cloudWriteFailure(health, error?.message || 'Supabase did not confirm the product was saved.');
  }

  if (!localFallbackAllowed(health)) {
    return cloudWriteFailure(health);
  }

  const products = getLocal(LS_PRODUCTS, INITIAL_PRODUCTS);
  const newProd = {
    ...product,
    id: 'p-' + Date.now(),
    sku: product.sku || 'SKU-' + (products.length + 1)
  };
  if (!setLocal(LS_PRODUCTS, [...products, newProd])) {
    return { success: false, error: 'Could not save product in this browser.', source: 'local' };
  }
  return { success: true, data: newProd, source: 'local' };
}

export async function updateProductPriceRecord(productId, newPrice, branchId) {
  if (!branchId) return { success: false, error: 'Select a branch before updating its product price.' };
  const health = await checkSupabaseHealth();
  if (health.tablesExist && supabase) {
    const { data, error } = await supabase
      .from('branch_product_prices')
      .upsert({
        branch_id: branchId,
        product_id: productId,
        price_per_kg: Number(newPrice),
        updated_at: new Date().toISOString()
      }, { onConflict: 'branch_id,product_id' });
    if (!error) return { success: true, source: 'supabase' };
    return cloudWriteFailure(health, error.message);
  }

  if (!localFallbackAllowed(health)) {
    return cloudWriteFailure(health);
  }

  const branchPrices = getLocal(LS_BRANCH_PRODUCT_PRICES, {});
  const updated = {
    ...branchPrices,
    [branchId]: { ...(branchPrices[branchId] || {}), [productId]: Number(newPrice) }
  };
  if (!setLocal(LS_BRANCH_PRODUCT_PRICES, updated)) {
    return { success: false, error: 'Could not save price in this browser.', source: 'local' };
  }
  return { success: true, source: 'local' };
}

export async function createBranchRecord(branch) {
  if (!isValidPhoneNumber(branch.phone, { required: false })) {
    return { success: false, error: PHONE_NUMBER_ERROR };
  }
  branch = { ...branch, phone: normalizePhoneInput(branch.phone) };
  const health = await checkSupabaseHealth();
  if (health.tablesExist && supabase) {
    const { data, error } = await supabase
      .from('branches')
      .insert([branch])
      .select()
      .single();
    if (!error && data) return { success: true, data, source: 'supabase' };
    return cloudWriteFailure(health, error?.message || 'Supabase did not confirm the branch was saved.');
  }

  if (!localFallbackAllowed(health)) {
    return cloudWriteFailure(health);
  }

  const branches = getLocal(LS_BRANCHES, INITIAL_BRANCHES);
  const newBranch = {
    ...branch,
    id: 'b-' + Date.now(),
    code: branch.code || 'BR00' + (branches.length + 1)
  };
  if (!setLocal(LS_BRANCHES, [...branches, newBranch])) {
    return { success: false, error: 'Could not save branch in this browser.', source: 'local' };
  }
  return { success: true, data: newBranch, source: 'local' };
}

export async function updateBranchRecord(branchId, updates) {
  if (!isValidPhoneNumber(updates.phone, { required: false })) {
    return { success: false, error: PHONE_NUMBER_ERROR };
  }
  updates = { ...updates, phone: normalizePhoneInput(updates.phone) };
  const health = await checkSupabaseHealth();
  if (health.tablesExist && supabase) {
    const { data, error } = await supabase
      .from('branches')
      .update(updates)
      .eq('id', branchId)
      .select()
      .single();
    if (!error && data) return { success: true, data, source: 'supabase' };
    return cloudWriteFailure(health, error?.message || 'Supabase did not confirm the branch was updated.');
  }

  if (!localFallbackAllowed(health)) {
    return cloudWriteFailure(health);
  }

  const branches = getLocal(LS_BRANCHES, INITIAL_BRANCHES);
  const updated = branches.map(branch =>
    branch.id === branchId ? { ...branch, ...updates } : branch
  );
  if (!setLocal(LS_BRANCHES, updated)) {
    return { success: false, error: 'Could not save branch in this browser.', source: 'local' };
  }
  return {
    success: true,
    data: updated.find(branch => branch.id === branchId),
    source: 'local'
  };
}

// Branch credentials are managed by a Supabase Edge Function so the service
// role key and Auth Admin API never reach the browser.
export async function saveBranchLogin({ branchId, password, fullName }) {
  if (!isConfigured || !supabase) {
    return { success: false, error: 'Connect Supabase to create branch manager logins.' };
  }

  try {
    const { data, error } = await supabase.functions.invoke('manage-branch-login', {
      body: { branchId, password, fullName }
    });
    if (error) {
      let message = error.message || 'Could not save branch login.';
      try {
        const response = error.context;
        if (response instanceof Response) {
          const details = await response.clone().json();
          message = details?.error || message;
        }
      } catch {
        // Keep the SDK error message when the function response has no JSON body.
      }
      return { success: false, error: message };
    }
    if (!data?.success) return { success: false, error: data?.error || 'Could not save branch login.' };
    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Could not save branch login.'
    };
  }
}

export async function fetchMembershipBranches() {
  if (!isConfigured || !supabase) {
    const branches = getLocal(LS_BRANCHES, INITIAL_BRANCHES);
    return { data: branches || [], error: '' };
  }

  try {
    const { data, error } = await supabase
      .from('branches')
      .select('id, name, code, is_active')
      .order('code');
    if (error) {
      const branches = getLocal(LS_BRANCHES, INITIAL_BRANCHES);
      return { data: branches || [], error: error.message };
    }
    return { data: data || [], error: '' };
  } catch (error) {
    const branches = getLocal(LS_BRANCHES, INITIAL_BRANCHES);
    return {
      data: branches || [],
      error: error instanceof Error ? error.message : 'Could not load branches.'
    };
  }
}

export async function fetchMembershipPlans() {
  if (!isConfigured || !supabase) {
    return { data: [], error: 'Supabase must be configured to manage membership plans.' };
  }

  try {
    const { data, error } = await supabase
      .from('membership_plans')
      .select('*, membership_plan_branches(branch_id, branches(id, name))')
      .order('duration_weeks')
      .order('plan_name');
    return { data: data || [], error: error?.message || '' };
  } catch (error) {
    return {
      data: [],
      error: error instanceof Error ? error.message : 'Could not load membership plans.'
    };
  }
}

export async function saveMembershipPlan(plan) {
  if (!isConfigured || !supabase) {
    return { success: false, error: 'Supabase must be configured to manage membership plans.' };
  }

  const category = plan.category || 'Chicken';

  try {
    // 1. Try calling save_membership_plan with p_category
    let result = await supabase.rpc('save_membership_plan', {
      p_plan_id: plan.id || null,
      p_plan_name: plan.plan_name,
      p_duration_weeks: Number(plan.duration_weeks),
      p_original_price: Number(plan.original_price),
      p_offer_price: Number(plan.offer_price),
      p_product_name: plan.product_name,
      p_product_quantity: plan.product_quantity,
      p_description: plan.description || null,
      p_is_active: Boolean(plan.is_active),
      p_branch_ids: plan.branch_ids,
      p_category: category
    });

    // 2. If the deployed database doesn't have p_category parameter yet, retry without p_category
    if (result.error && (
      result.error.message?.includes('p_category') ||
      result.error.message?.includes('schema cache') ||
      result.error.message?.includes('save_membership_plan')
    )) {
      result = await supabase.rpc('save_membership_plan', {
        p_plan_id: plan.id || null,
        p_plan_name: plan.plan_name,
        p_duration_weeks: Number(plan.duration_weeks),
        p_original_price: Number(plan.original_price),
        p_offer_price: Number(plan.offer_price),
        p_product_name: plan.product_name,
        p_product_quantity: plan.product_quantity,
        p_description: plan.description || null,
        p_is_active: Boolean(plan.is_active),
        p_branch_ids: plan.branch_ids
      });
    }

    if (result.error) return { success: false, error: result.error.message };

    const planId = result.data || plan.id;
    if (planId) {
      try {
        await supabase.from('membership_plans').update({ category }).eq('id', planId);
      } catch (_) {}
    }

    return { success: true, data: planId };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Could not save this membership plan.'
    };
  }
}

export async function deleteMembershipPlan(planId) {
  if (!isConfigured || !supabase) {
    return { success: false, error: 'Supabase must be configured to manage membership plans.' };
  }

  try {
    const { data, error } = await supabase.rpc('delete_membership_plan', {
      p_plan_id: planId
    });

    if (error) return { success: false, error: error.message };
    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Could not delete this membership plan.'
    };
  }
}

export async function fetchMembershipEnrollments(branchId) {
  if (!isConfigured || !supabase) {
    return { data: [], error: 'Supabase must be configured to manage membership customers.' };
  }

  try {
    let query = supabase
      .from('membership_enrollments')
      .select(`
        *,
        branches(name, code),
        membership_plans(plan_name, category, duration_weeks, product_name, product_quantity, offer_price)
      `)
      .order('created_at', { ascending: false });

    if (branchId && branchId !== 'all') {
      query = query.eq('branch_id', branchId);
    }

    const { data, error } = await query;
    return { data: data || [], error: error?.message || '' };
  } catch (error) {
    return {
      data: [],
      error: error instanceof Error ? error.message : 'Could not load membership customers.'
    };
  }
}

export async function createMembershipEnrollment({ customerName, customerPhone, customerAddress, planId, branchId }) {
  if (!isValidPhoneNumber(customerPhone, { required: false })) {
    return { success: false, error: PHONE_NUMBER_ERROR };
  }
  customerPhone = normalizePhoneInput(customerPhone);
  if (!isConfigured || !supabase) {
    return { success: false, error: 'Supabase must be configured to add membership customers.' };
  }

  try {
    const { data, error } = await supabase.rpc('create_membership_enrollment', {
      p_customer_name: customerName,
      p_customer_phone: customerPhone || null,
      p_customer_address: customerAddress,
      p_plan_id: planId,
      p_branch_id: branchId
    });
    if (error) return { success: false, error: error.message };
    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Could not create this membership enrollment.'
    };
  }
}

export async function updateMembershipEnrollment(enrollmentId, updates) {
  if (!isConfigured || !supabase) {
    return { success: false, error: 'Supabase must be configured to manage membership customers.' };
  }

  try {
    const { data, error } = await supabase
      .from('membership_enrollments')
      .update(updates)
      .eq('id', enrollmentId)
      .select()
      .single();
    if (!error && data) return { success: true, data, source: 'supabase' };
    return cloudWriteFailure(health, error?.message || 'Supabase did not confirm the enrollment was updated.');
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Could not update this membership enrollment.'
    };
  }
}

export async function cancelMembershipEnrollment(enrollmentId) {
  if (!isConfigured || !supabase) {
    return { success: false, error: 'Supabase must be configured to manage membership customers.' };
  }

  try {
    const { data, error } = await supabase.rpc('cancel_membership_enrollment', {
      p_enrollment_id: enrollmentId
    });

    if (error) return { success: false, error: error.message };
    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Could not cancel this membership enrollment.'
    };
  }
}

export async function recordMembershipDelivery(enrollmentId) {
  if (!isConfigured || !supabase) {
    return { success: false, error: 'Supabase must be configured to record membership deliveries.' };
  }

  try {
    const { data, error } = await supabase.rpc('record_membership_delivery', {
      p_membership_id: enrollmentId
    });

    if (error) return { success: false, error: error.message };
    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Could not record this membership delivery.'
    };
  }
}
