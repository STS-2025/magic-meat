import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CircleDollarSign, Clock3, CreditCard, Eye, RotateCw, Smartphone, Banknote, Search, X } from 'lucide-react';
import { fetchCreditHistory, recordCreditPayment, recordCustomerCreditPayment } from '../services/supabase.js';
import { useToast } from './ToastProvider.jsx';

const money = value => new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR'
}).format(Number(value || 0));

const dateTime = value => value
  ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
  : '—';

export default function CreditManagement({ profile, branches, branch }) {
  const toast = useToast();
  const isOwner = profile?.role === 'owner';
  const [bills, setBills] = useState([]);
  const [branchFilter, setBranchFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('open');
  const [section, setSection] = useState('bills');
  const [customerFilterKey, setCustomerFilterKey] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selectedBill, setSelectedBill] = useState(null);
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [customerPaymentAmount, setCustomerPaymentAmount] = useState('');
  const [customerPaymentMethod, setCustomerPaymentMethod] = useState('cash');
  const [customerPaymentNotes, setCustomerPaymentNotes] = useState('');
  const [customerSaving, setCustomerSaving] = useState(false);
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [expandedBillId, setExpandedBillId] = useState(null);

  const loadBills = useCallback(async () => {
    setLoading(true);
    const result = await fetchCreditHistory(isOwner ? {} : { branchId: branch?.id });
    setBills(result.data || []);
    setLoadError(result.error || '');
    setLoading(false);
  }, [isOwner, branch?.id]);

  useEffect(() => {
    loadBills();
  }, [loadBills]);

  const branchFilteredBills = useMemo(() => bills.filter(bill =>
    !isOwner || branchFilter === 'all' || bill.branch_id === branchFilter
  ), [bills, branchFilter, isOwner]);

  const customers = useMemo(() => {
    const byCustomer = new Map();
    for (const bill of branchFilteredBills) {
      const name = String(bill.customer_name || '').trim();
      if (!name || name === 'Walk-in Customer') continue;
      const phone = String(bill.customer_phone || '').trim();
      const phoneKey = phone.replace(/[^0-9]/g, '');
      const key = phoneKey
        ? `phone:${phoneKey}`
        : `name:${bill.branch_id || ''}:${name.toLocaleLowerCase()}`;
      const customer = byCustomer.get(key) || {
        id: key,
        customer_name: name,
        customer_phone: phone,
        branch_id: bill.branch_id,
        branch_name: bill.branch_name,
        branches: new Set(),
        branch_names: new Set(),
        total_amount: 0,
        paid_amount: 0,
        balance_due: 0,
        bill_count: 0,
        open_bill_count: 0,
        bills: []
      };
      customer.total_amount += Number(bill.total_amount || 0);
      customer.paid_amount += Number(bill.paid_amount || 0);
      customer.balance_due += Number(bill.balance_due || 0);
      customer.bill_count += 1;
      customer.open_bill_count += bill.balance_due > 0 ? 1 : 0;
      customer.branches.add(bill.branch_id);
      if (bill.branch_name) customer.branch_names.add(bill.branch_name);
      customer.bills.push(bill);
      if (!customer.customer_phone && phone) customer.customer_phone = phone;
      byCustomer.set(key, customer);
    }
    return Array.from(byCustomer.values())
      .map(customer => ({
        ...customer,
        branches: Array.from(customer.branches),
        branch_names: Array.from(customer.branch_names)
      }))
      .sort((a, b) => b.balance_due - a.balance_due || a.customer_name.localeCompare(b.customer_name));
  }, [branchFilteredBills]);

  const normalizedSearch = searchTerm.trim().toLocaleLowerCase();
  const visibleCustomers = useMemo(() => customers.filter(customer => {
    if (!normalizedSearch) return true;
    return [customer.customer_name, customer.customer_phone, ...customer.branch_names]
      .some(value => String(value || '').toLocaleLowerCase().includes(normalizedSearch));
  }), [customers, normalizedSearch]);

  const visibleBills = useMemo(() => branchFilteredBills.filter(bill => {
    if (normalizedSearch && ![
      bill.customer_name,
      bill.customer_phone,
      bill.invoice_code,
      bill.invoice_no,
      bill.branch_name
    ].some(value => String(value || '').toLocaleLowerCase().includes(normalizedSearch))) return false;
    if (customerFilterKey) {
      const phoneKey = String(bill.customer_phone || '').replace(/[^0-9]/g, '');
      const billCustomerKey = phoneKey
        ? `phone:${phoneKey}`
        : `name:${bill.branch_id || ''}:${String(bill.customer_name || '').trim().toLocaleLowerCase()}`;
      if (billCustomerKey !== customerFilterKey) return false;
    }
    if (statusFilter === 'open') return bill.balance_due > 0;
    if (statusFilter === 'paid') return bill.balance_due <= 0;
    return true;
  }), [branchFilteredBills, customerFilterKey, normalizedSearch, statusFilter]);

  const openBills = branchFilteredBills.filter(bill => bill.balance_due > 0);
  const outstanding = openBills.reduce((sum, bill) => sum + bill.balance_due, 0);
  const totalCollected = branchFilteredBills.reduce((sum, bill) => sum + bill.paid_amount, 0);

  function beginPayment(bill) {
    setSelectedBill(bill);
    setAmount(String(bill.balance_due.toFixed(2)));
    setPaymentMethod('cash');
    setNotes('');
  }

  function beginCustomerPayment(customer) {
    setSelectedCustomer(customer);
    setCustomerPaymentAmount(customer.balance_due.toFixed(2));
    setCustomerPaymentMethod('cash');
    setCustomerPaymentNotes('');
  }

  async function handlePayment(event) {
    event.preventDefault();
    if (!selectedBill) return;
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      toast('Enter a payment amount greater than zero.', 'error');
      return;
    }
    if (numericAmount > selectedBill.balance_due) {
      toast(`Payment cannot exceed the remaining balance of ${money(selectedBill.balance_due)}.`, 'error');
      return;
    }

    setSaving(true);
    const result = await recordCreditPayment({
      saleId: selectedBill.id,
      amount: numericAmount,
      paymentMethod,
      notes
    });
    setSaving(false);
    if (!result.success) {
      toast(`Could not record payment: ${result.error || 'Unknown error'}`, 'error');
      return;
    }

    setSelectedBill(null);
    await loadBills();
    toast(result.data?.balance_due > 0
      ? `Payment recorded. ${money(result.data.balance_due)} remains due.`
      : 'Credit bill is fully paid.');
  }

  async function handleCustomerPayment(event) {
    event.preventDefault();
    if (!selectedCustomer) return;
    const numericAmount = Number(customerPaymentAmount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      toast('Enter a payment amount greater than zero.', 'error');
      return;
    }
    if (numericAmount > selectedCustomer.balance_due) {
      toast(`Payment cannot exceed the customer's outstanding balance of ${money(selectedCustomer.balance_due)}.`, 'error');
      return;
    }

    setCustomerSaving(true);
    const result = await recordCustomerCreditPayment({
      customerName: selectedCustomer.customer_name,
      customerPhone: selectedCustomer.customer_phone,
      branchId: isOwner
        ? (branchFilter === 'all'
          ? (selectedCustomer.customer_phone ? null : selectedCustomer.branch_id)
          : branchFilter)
        : branch?.id,
      amount: numericAmount,
      paymentMethod: customerPaymentMethod,
      notes: customerPaymentNotes
    });
    setCustomerSaving(false);
    if (!result.success) {
      toast(`Could not record payment: ${result.error || 'Unknown error'}`, 'error');
      return;
    }

    setSelectedCustomer(null);
    await loadBills();
    toast(`Payment recorded across ${result.data?.allocations?.length || 0} oldest bill(s). ${money(result.data?.amount_remaining)} remains due.`);
  }

  return (
    <div className="admin-container credit-management-page">
      <div className="admin-header-row">
        <div>
          <h1 className="admin-page-title">Credit Management</h1>
          <p className="admin-subtitle">
            {isOwner ? 'Track and collect outstanding balances across branches.' : `Track credit bills for ${branch?.name || 'your branch'}.`}
          </p>
        </div>
        <div className="admin-actions-bar credit-actions-bar">
          {isOwner && (
            <div className="filter-group">
              <select
                aria-label="Filter credit bills by branch"
                value={branchFilter}
                onChange={event => setBranchFilter(event.target.value)}
              >
                <option value="all">All Branches</option>
                {branches?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </div>
          )}
          <button type="button" className="btn-secondary btn-sm" onClick={loadBills} disabled={loading}>
            <RotateCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {loadError && <p className="auth-alert error-alert">Could not load credit history: {loadError}</p>}

      <div className="credit-summary-grid">
        <div className="kpi-card">
          <div className="kpi-top"><span className="kpi-label">Open Credit Bills</span><Clock3 size={19} /></div>
          <div className="kpi-value">{openBills.length}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top"><span className="kpi-label">Total Outstanding</span><CircleDollarSign size={19} /></div>
          <div className="kpi-value">{money(outstanding)}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top"><span className="kpi-label">Collected on Credit Bills</span><Banknote size={19} /></div>
          <div className="kpi-value">{money(totalCollected)}</div>
        </div>
      </div>

      <div className="credit-browse-toolbar">
        <label className="credit-search">
          <Search size={17} aria-hidden="true" />
          <input
            type="search"
            value={searchTerm}
            onChange={event => setSearchTerm(event.target.value)}
            placeholder={section === 'customers' ? 'Search customers, phone, or branch' : 'Search customer, phone, invoice, or branch'}
            aria-label={section === 'customers' ? 'Search credit customers' : 'Search credit bills'}
          />
          {searchTerm && <button type="button" onClick={() => setSearchTerm('')} aria-label="Clear search"><X size={15} /></button>}
        </label>
        <div className="form-toggle-row credit-section-tabs" role="tablist" aria-label="Credit management section">
          <button type="button" role="tab" aria-selected={section === 'bills'} className={`toggle-tab ${section === 'bills' ? 'active' : ''}`} onClick={() => setSection('bills')}>
            Credit Bills
          </button>
          <button type="button" role="tab" aria-selected={section === 'customers'} className={`toggle-tab ${section === 'customers' ? 'active' : ''}`} onClick={() => setSection('customers')}>
            Customers ({customers.length})
          </button>
        </div>
      </div>

      {section === 'customers' ? (
        <div className="admin-panel credit-history-panel">
          <div className="credit-history-toolbar">
            <div>
              <h2 className="credit-customers-heading">Credit Customers</h2>
              <p className="credit-customers-subtitle">Customer details and their combined credit balance.</p>
            </div>
            <span className="record-count">{visibleCustomers.length} of {customers.length} customers</span>
          </div>
          {loading ? (
            <div className="empty-state"><p>Loading customer details…</p></div>
          ) : visibleCustomers.length === 0 ? (
            <div className="empty-state"><p>{normalizedSearch ? 'No customers match this search.' : 'No credit customers have been recorded yet.'}</p></div>
          ) : (
            <div className="custom-table-wrap">
              <table className="custom-table credit-history-table credit-customers-table">
                <thead>
                  <tr>
                    <th>Customer</th>
                    {isOwner && <th>Branch</th>}
                    <th>Credit Bills</th>
                    <th>Total</th>
                    <th>Paid</th>
                    <th>Amount Due</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleCustomers.map(customer => (
                    <tr key={customer.id}>
                      <td>
                        <strong>{customer.customer_name}</strong>
                        {customer.customer_phone && <small className="credit-customer-phone">{customer.customer_phone}</small>}
                      </td>
                      {isOwner && <td>{customer.branch_names.join(', ') || customer.branch_name}</td>}
                      <td>{customer.bill_count} <small className="credit-customer-phone">{customer.open_bill_count} open</small></td>
                      <td>{money(customer.total_amount)}</td>
                      <td>{money(customer.paid_amount)}</td>
                      <td className={customer.balance_due > 0 ? 'credit-amount-due' : ''}>{money(customer.balance_due)}</td>
                      <td>
                        <div className="credit-row-actions">
                          {customer.balance_due > 0 && (
                            <button type="button" className="btn-primary btn-sm" onClick={() => beginCustomerPayment(customer)}>
                              Pay amount
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-outline btn-sm"
                            onClick={() => {
                              setCustomerFilterKey(customer.id);
                              setStatusFilter('all');
                              setSection('bills');
                            }}
                          >
                            View bills
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
      <div className="admin-panel credit-history-panel">
        <div className="credit-history-toolbar">
          <div className="form-toggle-row credit-status-tabs" role="tablist" aria-label="Credit bill status">
            {[
              ['open', 'Open'],
              ['paid', 'Paid'],
              ['all', 'All History']
            ].map(([value, label]) => (
              <button
                type="button"
                role="tab"
                aria-selected={statusFilter === value}
                className={`toggle-tab ${statusFilter === value ? 'active' : ''}`}
                key={value}
                onClick={() => setStatusFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="credit-history-counts">
            {customerFilterKey && (
              <button type="button" className="btn-outline btn-sm" onClick={() => setCustomerFilterKey('')}>
                Clear customer filter
              </button>
            )}
            <span className="record-count">{visibleBills.length} bills</span>
          </div>
        </div>

        {loading ? (
          <div className="empty-state"><p>Loading credit history…</p></div>
        ) : visibleBills.length === 0 ? (
          <div className="empty-state"><p>{statusFilter === 'open' ? 'No outstanding credit bills.' : 'No credit bills found.'}</p></div>
        ) : (
          <div className="custom-table-wrap">
            <table className="custom-table credit-history-table">
              <thead>
                <tr>
                  <th>Bill</th>
                  <th>Date</th>
                  <th>Customer</th>
                  {isOwner && <th>Branch</th>}
                  <th>Total</th>
                  <th>Paid</th>
                  <th>Balance</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {visibleBills.map(bill => (
                  <React.Fragment key={bill.id}>
                    <tr>
                      <td className="font-mono">{bill.invoice_code || `MM-${bill.invoice_no}`}</td>
                      <td>{dateTime(bill.created_at)}</td>
                      <td>
                        <strong>{bill.customer_name || 'Customer'}</strong>
                        {bill.customer_phone && <small className="credit-customer-phone">{bill.customer_phone}</small>}
                      </td>
                      {isOwner && <td>{bill.branch_name}</td>}
                      <td>{money(bill.total_amount)}</td>
                      <td>{money(bill.paid_amount)}</td>
                      <td className={bill.balance_due > 0 ? 'credit-amount-due' : ''}>{money(bill.balance_due)}</td>
                      <td><span className={`badge-pill ${bill.balance_due > 0 ? 'pill-amber' : 'pill-green'}`}>{bill.balance_due > 0 ? 'Open' : 'Paid'}</span></td>
                      <td>
                        <div className="credit-row-actions">
                          {bill.balance_due > 0 && (
                            <button type="button" className="btn-primary btn-sm" onClick={() => beginPayment(bill)}>
                              Collect
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-outline btn-sm"
                            aria-label={`Show payment history for ${bill.invoice_code || bill.invoice_no}`}
                            onClick={() => setExpandedBillId(current => current === bill.id ? null : bill.id)}
                          >
                            <Eye size={14} /> History
                          </button>
                        </div>
                      </td>
                    </tr>
                    {expandedBillId === bill.id && (
                      <tr className="credit-payment-history-row">
                        <td colSpan={isOwner ? 9 : 8}>
                          <div className="credit-payment-history">
                            <strong>Paid at checkout: {money(bill.paid_at_sale)}</strong>
                            {bill.credit_payments?.length ? bill.credit_payments.map(payment => (
                              <div className="credit-payment-history-entry" key={payment.id}>
                                <span>{dateTime(payment.created_at)}</span>
                                <span>{payment.payment_method}</span>
                                {payment.notes && <span>{payment.notes}</span>}
                                <strong>{money(payment.amount)}</strong>
                              </div>
                            )) : <span>No later payments recorded.</span>}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}

      {selectedBill && (
        <div className="modal-backdrop credit-payment-backdrop" onMouseDown={event => {
          if (event.target === event.currentTarget && !saving) setSelectedBill(null);
        }}>
          <form className="modal-content credit-payment-dialog" onSubmit={handlePayment}>
            <div className="modal-header">
              <div>
                <h2>Collect Credit Payment</h2>
                <p>{selectedBill.customer_name} · {selectedBill.invoice_code}</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setSelectedBill(null)} disabled={saving} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="modal-body credit-payment-body">
              <div className="credit-payment-balance-line"><span>Balance due</span><strong>{money(selectedBill.balance_due)}</strong></div>
              <label htmlFor="credit-payment-amount">Amount received</label>
              <input
                id="credit-payment-amount"
                type="number"
                min="0.01"
                max={selectedBill.balance_due}
                step="0.01"
                required
                value={amount}
                onChange={event => setAmount(event.target.value)}
              />
              <label>Payment mode</label>
              <div className="credit-collection-methods">
                {[
                  ['cash', <Banknote size={15} />, 'Cash'],
                  ['upi', <Smartphone size={15} />, 'UPI'],
                  ['card', <CreditCard size={15} />, 'Card']
                ].map(([value, icon, label]) => (
                  <button
                    type="button"
                    key={value}
                    className={`pay-btn ${paymentMethod === value ? 'active' : ''}`}
                    onClick={() => setPaymentMethod(value)}
                  >
                    {icon} {label}
                  </button>
                ))}
              </div>
              <label htmlFor="credit-payment-notes">Note (optional)</label>
              <input
                id="credit-payment-notes"
                type="text"
                value={notes}
                onChange={event => setNotes(event.target.value)}
                placeholder="Payment reference or note"
              />
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setSelectedBill(null)} disabled={saving}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>
                {saving ? 'Saving...' : `Record ${money(amount)}`}
              </button>
            </div>
          </form>
        </div>
      )}

      {selectedCustomer && (
        <div className="modal-backdrop credit-payment-backdrop" onMouseDown={event => {
          if (event.target === event.currentTarget && !customerSaving) setSelectedCustomer(null);
        }}>
          <form className="modal-content credit-payment-dialog" onSubmit={handleCustomerPayment}>
            <div className="modal-header">
              <div>
                <h2>Record Customer Payment</h2>
                <p>{selectedCustomer.customer_name}{selectedCustomer.customer_phone ? ` · ${selectedCustomer.customer_phone}` : ''}</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setSelectedCustomer(null)} disabled={customerSaving} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="modal-body credit-payment-body">
              <div className="credit-payment-balance-line"><span>Total amount due</span><strong>{money(selectedCustomer.balance_due)}</strong></div>
              <p className="credit-allocation-hint">This payment will be applied to the oldest unpaid bill first.</p>
              <label htmlFor="customer-credit-payment-amount">Amount received</label>
              <input
                id="customer-credit-payment-amount"
                type="number"
                min="0.01"
                max={selectedCustomer.balance_due}
                step="0.01"
                required
                value={customerPaymentAmount}
                onChange={event => setCustomerPaymentAmount(event.target.value)}
              />
              <label>Payment mode</label>
              <div className="credit-collection-methods">
                {[
                  ['cash', <Banknote size={15} />, 'Cash'],
                  ['upi', <Smartphone size={15} />, 'UPI'],
                  ['card', <CreditCard size={15} />, 'Card']
                ].map(([value, icon, label]) => (
                  <button
                    type="button"
                    key={value}
                    className={`pay-btn ${customerPaymentMethod === value ? 'active' : ''}`}
                    onClick={() => setCustomerPaymentMethod(value)}
                  >
                    {icon} {label}
                  </button>
                ))}
              </div>
              <label htmlFor="customer-credit-payment-notes">Notes (optional)</label>
              <input
                id="customer-credit-payment-notes"
                type="text"
                value={customerPaymentNotes}
                onChange={event => setCustomerPaymentNotes(event.target.value)}
              />
              <button type="submit" className="btn-primary" disabled={customerSaving}>
                {customerSaving ? 'Saving payment…' : 'Save payment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
