import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Banknote, CreditCard, EllipsisVertical, MapPin, Pencil, Phone, Plus, Search, Smartphone, Trash2, Users, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { createCustomer, deleteCustomer, fetchCreditCustomers, fetchCustomers, recordCustomerCreditPayment, updateCustomer } from '../services/supabase.js';
import { isValidPhoneNumber, normalizePhoneInput, PHONE_NUMBER_ERROR } from '../utils/phone.js';
import { useToast } from './ToastProvider.jsx';

const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value || 0));
const EMPTY_FORM = { name: '', phone: '', address: '' };

export default function Customers({ profile, branches, branch }) {
  const toast = useToast();
  const isOwner = profile?.role === 'owner';
  const [registered, setRegistered] = useState([]);
  const [creditCustomers, setCreditCustomers] = useState([]);
  const [branchFilter, setBranchFilter] = useState(isOwner ? 'all' : branch?.id || 'all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [form, setForm] = useState({ ...EMPTY_FORM, branch_id: '' });
  const [saving, setSaving] = useState(false);
  const [collectingCustomer, setCollectingCustomer] = useState(null);
  const [collectionAmount, setCollectionAmount] = useState('');
  const [collectionMethod, setCollectionMethod] = useState('cash');
  const [collectionNotes, setCollectionNotes] = useState('');
  const [collectionSaving, setCollectionSaving] = useState(false);
  const [openCustomerMenu, setOpenCustomerMenu] = useState(null);

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    const [directory, credit] = await Promise.all([
      fetchCustomers(isOwner ? { includeArchived: true } : { branchId: branch?.id, includeArchived: true }),
      fetchCreditCustomers(isOwner ? {} : { branchId: branch?.id })
    ]);
    setRegistered(directory.data || []);
    setCreditCustomers(credit.data || []);
    setLoadError(directory.error || credit.error || '');
    setLoading(false);
  }, [isOwner, branch?.id]);

  useEffect(() => { loadCustomers(); }, [loadCustomers]);
  useEffect(() => { if (!isOwner && branch?.id) setBranchFilter(branch.id); }, [isOwner, branch?.id]);

  const customers = useMemo(() => {
    const byPhone = new Map();
    const phoneKey = value => String(value || '').replace(/\D/g, '');
    for (const customer of registered) {
      if (isOwner && branchFilter !== 'all' && customer.branch_id !== branchFilter) continue;
      if (customer.is_archived) continue;
      const digits = phoneKey(customer.phone);
      const key = digits ? `phone:${digits}` : `name:${customer.name.toLowerCase()}`;
      const customerBranch = branches?.find(item => item.id === customer.branch_id);
      byPhone.set(key, {
        ...customer,
        customer_name: customer.name,
        customer_phone: customer.phone,
        is_registered: true,
        total_amount: 0,
        paid_amount: 0,
        balance_due: 0,
        bill_count: 0,
        branch_names: customerBranch ? [customerBranch.name] : []
      });
    }
    for (const customer of creditCustomers) {
      if (isOwner && branchFilter !== 'all' && !customer.branches?.includes(branchFilter)) continue;
      const digits = phoneKey(customer.customer_phone);
      const key = digits ? `phone:${digits}` : `name:${customer.customer_name.toLowerCase()}`;
      const existing = byPhone.get(key);
      const wasArchived = registered.some(item => {
        if (!item.is_archived) return false;
        if (isOwner && branchFilter !== 'all' && item.branch_id !== branchFilter) return false;
        const archivedDigits = phoneKey(item.phone);
        return digits ? archivedDigits === digits : !archivedDigits && item.name.toLowerCase() === customer.customer_name.toLowerCase();
      });
      if (!existing && wasArchived) continue;
      byPhone.set(key, {
        ...existing,
        ...customer,
        id: existing?.id || customer.id,
        branch_id: existing?.branch_id || customer.branch_id,
        is_registered: existing?.is_registered || false,
        customer_name: existing?.customer_name || customer.customer_name,
        customer_phone: existing?.customer_phone || customer.customer_phone,
        address: existing?.address || '',
        total_amount: customer.total_amount,
        paid_amount: customer.paid_amount,
        balance_due: customer.balance_due,
        bill_count: customer.bill_count,
        branch_names: existing?.is_registered
          ? [branches?.find(item => item.id === existing.branch_id)?.name].filter(Boolean)
          : (customer.branches || [])
            .map(branchId => branches?.find(item => item.id === branchId)?.name)
            .filter(Boolean)
      });
    }
    return [...byPhone.values()].sort((a, b) => a.customer_name.localeCompare(b.customer_name));
  }, [registered, creditCustomers, branchFilter, isOwner, branches]);

  const visibleCustomers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return customers.filter(customer => !query || [
      customer.customer_name,
      customer.customer_phone,
      customer.address,
      ...(customer.branch_names || [])
    ].some(value => String(value || '').toLowerCase().includes(query)));
  }, [customers, search]);

  async function handleSubmit(event) {
    event.preventDefault();
    if (saving) return;
    if (!isValidPhoneNumber(form.phone)) {
      toast(PHONE_NUMBER_ERROR, 'error');
      return;
    }
    setSaving(true);
    try {
      const saveDetails = {
        ...form,
        branchId: isOwner ? form.branch_id : branch?.id
      };
      const result = editingCustomer?.is_registered
        ? await updateCustomer({ ...saveDetails, id: editingCustomer.id })
        : await createCustomer(saveDetails);

      if (!result.success) {
        toast(result.error || 'Could not save customer details.', 'error');
        return;
      }

      const wasEditing = Boolean(editingCustomer);
      setForm({ ...EMPTY_FORM, branch_id: '' });
      setEditingCustomer(null);
      setShowForm(false);
      toast(wasEditing ? 'Customer details saved successfully.' : 'Customer details added successfully.');
      await loadCustomers();
    } catch (error) {
      toast(error?.message || 'Could not save customer details. Please try again.', 'error');
    } finally {
      setSaving(false);
    }
  }

  function openAddCustomer() {
    setForm({ ...EMPTY_FORM, branch_id: isOwner ? '' : branch?.id || '' });
    setShowForm(true);
  }

  function openEditCustomer(customer) {
    setEditingCustomer(customer);
    setForm({
      name: customer.customer_name || '',
      phone: normalizePhoneInput(customer.customer_phone || ''),
      address: customer.address || '',
      branch_id: customer.branch_id || branch?.id || ''
    });
    setShowForm(true);
  }

  async function handleDeleteCustomer(customer) {
    if (!window.confirm(`Delete ${customer.customer_name} from the customer directory? Credit bill history will be retained.`)) return;
    const branchIds = isOwner && branchFilter === 'all'
      ? (customer.branches?.length ? customer.branches : [customer.branch_id])
      : [isOwner ? branchFilter : branch?.id];
    const result = await deleteCustomer({ customer, branchIds });
    if (!result.success) {
      toast(result.error || 'Could not delete customer.', 'error');
      return;
    }
    toast('Customer deleted from the directory.');
    await loadCustomers();
  }

  function openCollection(customer) {
    setCollectingCustomer(customer);
    setCollectionAmount(Number(customer.balance_due || 0).toFixed(2));
    setCollectionMethod('cash');
    setCollectionNotes('');
  }

  async function handleCollection(event) {
    event.preventDefault();
    if (!collectingCustomer || collectionSaving) return;
    const amount = Number(collectionAmount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > Number(collectingCustomer.balance_due || 0)) {
      toast(`Enter an amount greater than zero and no more than ${money(collectingCustomer.balance_due)}.`, 'error');
      return;
    }

    setCollectionSaving(true);
    const result = await recordCustomerCreditPayment({
      customerName: collectingCustomer.customer_name,
      customerPhone: collectingCustomer.customer_phone,
      branchId: isOwner
        ? (branchFilter === 'all'
          ? (collectingCustomer.customer_phone ? null : collectingCustomer.branch_id)
          : branchFilter)
        : branch?.id,
      amount,
      paymentMethod: collectionMethod,
      notes: collectionNotes
    });
    setCollectionSaving(false);
    if (!result.success) {
      toast(`Could not record payment: ${result.error || 'Unknown error'}`, 'error');
      return;
    }

    setCollectingCustomer(null);
    await loadCustomers();
    toast(`Payment recorded across ${result.data?.allocations?.length || 0} oldest bill(s).`);
  }

  function closeForm() {
    if (saving) return;
    setShowForm(false);
    setEditingCustomer(null);
    setForm({ ...EMPTY_FORM, branch_id: '' });
  }

  return (
    <div className="admin-container customers-page">
      <div className="admin-header-row">
        <div>
          <h1 className="admin-page-title">Customers</h1>
          <p className="admin-subtitle">Customer directory and credit balances</p>
        </div>
        <div className="admin-actions-bar">
          <button type="button" className="btn-primary" onClick={openAddCustomer}>
            <Plus size={16} /> Add Customer
          </button>
        </div>
      </div>

      <div className="credit-browse-toolbar customers-page-toolbar">
        <label className="credit-search">
          <Search size={17} aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Search name, phone, or address"
            aria-label="Search customers"
          />
          {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search"><X size={15} /></button>}
        </label>
        {isOwner && (
          <div className="filter-group">
            <select value={branchFilter} onChange={event => setBranchFilter(event.target.value)} aria-label="Filter customers by branch">
              <option value="all">All Branches</option>
              {branches?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </div>
        )}
        <span className="record-count">{visibleCustomers.length} customers</span>
      </div>

      {loadError && <p className="auth-alert error-alert">Could not load all customer data: {loadError}</p>}
      {loading ? (
        <div className="customers-empty-state">Loading customers...</div>
      ) : visibleCustomers.length === 0 ? (
        <div className="customers-empty-state">
          <Users size={26} />
          <p>{search ? 'No customers match this search.' : 'No customers yet. Add your first customer.'}</p>
        </div>
      ) : (
        <div className="admin-panel credit-history-panel">
          <div className="custom-table-wrap">
            <table className="custom-table credit-history-table credit-customers-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Address</th>
                  {isOwner && <th>Branch</th>}
                  <th>Credit Bills</th>
                  <th>Amount Due</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {visibleCustomers.map(customer => (
                  <tr key={customer.id}>
                    <td data-label="Customer" className='Customer-Name-Col'>
                      <div className="customer-name-cell">
                        <strong>{customer.customer_name}</strong>
                        <small className="credit-customer-phone"><Phone size={12} /> {customer.customer_phone}</small>
                      </div>
                    </td>
                    <td data-label="Address">
                      {customer.address
                        ? <span className="customer-address-cell"><MapPin size={13} /> {customer.address}</span>
                        : <span className="customer-muted">-</span>}
                    </td>
                    {isOwner && <td data-label="Branch">{customer.branch_names?.join(', ') || '-'}</td>}
                    <td data-label="Credit bills">{customer.bill_count || 0}</td>
                    <td data-label="Amount due" className={customer.balance_due > 0 ? 'credit-amount-due' : ''}>{money(customer.balance_due)}</td>
                    <td data-label="Actions" className="customer-mobile-actions-cell">
                      <div className="credit-row-actions">
                        {customer.balance_due > 0 && <button type="button" className="btn-primary btn-sm" onClick={() => openCollection(customer)} aria-label={`Collect payment from ${customer.customer_name}`}><Banknote size={13} /> Collect</button>}
                        {customer.bill_count > 0 && <Link className="btn-outline btn-sm" to={`/credit?search=${encodeURIComponent(customer.customer_phone || customer.customer_name)}`}>View bills</Link>}
                        <div className="customer-options-wrap">
                          <button
                            type="button"
                            className="customer-options-button"
                            aria-label={`More options for ${customer.customer_name}`}
                            aria-haspopup="menu"
                            aria-expanded={openCustomerMenu === customer.id}
                            onClick={() => setOpenCustomerMenu(current => current === customer.id ? null : customer.id)}
                          >
                            <EllipsisVertical size={18} />
                          </button>
                          {openCustomerMenu === customer.id && (
                            <div className="customer-options-menu" role="menu">
                              <button type="button" role="menuitem" onClick={() => { setOpenCustomerMenu(null); openEditCustomer(customer); }}><Pencil size={14} /> Edit</button>
                              <button type="button" role="menuitem" className="customer-delete-button" onClick={() => { setOpenCustomerMenu(null); handleDeleteCustomer(customer); }}><Trash2 size={14} /> Delete</button>
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showForm && (
        <div className="modal-backdrop" onMouseDown={event => {
          if (event.target === event.currentTarget) closeForm();
        }}>
          <div className="modal-content customers-modal" role="dialog" aria-modal="true" aria-labelledby="new-customer-title">
            <div className="modal-header">
              <div>
                <h2 id="new-customer-title">{editingCustomer ? 'Edit Customer' : 'Add Customer'}</h2>
                <p className="admin-subtitle">{editingCustomer ? 'Update customer details.' : 'Save customer details for future bills.'}</p>
              </div>
              <button type="button" className="icon-btn" aria-label="Close" onClick={closeForm} disabled={saving}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="modal-body customers-form-fields">
                {isOwner && (
                  <div className="form-group">
                    <label htmlFor="customer-branch">Branch *</label>
                    <select id="customer-branch" required value={form.branch_id} onChange={event => setForm({ ...form, branch_id: event.target.value })}>
                      <option value="">Select a branch</option>
                      {branches?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </div>
                )}
                <div className="form-group">
                  <label htmlFor="customer-name">Name *</label>
                  <input id="customer-name" autoFocus required maxLength={120} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="Customer name" />
                </div>
                <div className="form-group">
                  <label htmlFor="customer-phone">Phone Number *</label>
                  <input id="customer-phone" required type="tel" inputMode="numeric" pattern="[0-9]{10}" minLength={10} maxLength={10} value={form.phone} onChange={event => setForm({ ...form, phone: normalizePhoneInput(event.target.value) })} placeholder="10-digit phone number" />
                </div>
                <div className="form-group">
                  <label htmlFor="customer-address">Address <span className="customer-muted">(optional)</span></label>
                  <textarea id="customer-address" rows={3} maxLength={500} value={form.address} onChange={event => setForm({ ...form, address: event.target.value })} placeholder="Customer address" />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn-secondary" onClick={closeForm} disabled={saving}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving...' : editingCustomer ? 'Save Changes' : 'Add Customer'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {collectingCustomer && (
        <div className="modal-backdrop credit-payment-backdrop" onMouseDown={event => {
          if (event.target === event.currentTarget && !collectionSaving) setCollectingCustomer(null);
        }}>
          <form className="modal-content credit-payment-dialog" onSubmit={handleCollection}>
            <div className="modal-header">
              <div>
                <h2>Collect Customer Payment</h2>
                <p>{collectingCustomer.customer_name}{collectingCustomer.customer_phone ? ` · ${collectingCustomer.customer_phone}` : ''}</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setCollectingCustomer(null)} disabled={collectionSaving} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="modal-body credit-payment-body">
              <div className="credit-payment-balance-line"><span>Total amount due</span><strong>{money(collectingCustomer.balance_due)}</strong></div>
              <p className="credit-allocation-hint">Payment will be deducted from the oldest unpaid bill first.</p>
              <label htmlFor="customer-page-collection-amount">Amount received</label>
              <input
                id="customer-page-collection-amount"
                type="number"
                min="0.01"
                max={collectingCustomer.balance_due}
                step="0.01"
                required
                value={collectionAmount}
                onChange={event => setCollectionAmount(event.target.value)}
              />
              <label>Payment mode</label>
              <div className="credit-collection-methods">
                {[
                  ['cash', <Banknote size={15} />, 'Cash'],
                  ['upi', <Smartphone size={15} />, 'UPI'],
                  ['card', <CreditCard size={15} />, 'Card']
                ].map(([value, icon, label]) => (
                  <button type="button" key={value} className={`pay-btn ${collectionMethod === value ? 'active' : ''}`} onClick={() => setCollectionMethod(value)}>
                    {icon} {label}
                  </button>
                ))}
              </div>
              <label htmlFor="customer-page-collection-notes">Notes (optional)</label>
              <input id="customer-page-collection-notes" type="text" value={collectionNotes} onChange={event => setCollectionNotes(event.target.value)} />
              <button type="submit" className="btn-primary" disabled={collectionSaving}>
                {collectionSaving ? 'Saving payment…' : 'Save payment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
