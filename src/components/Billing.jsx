import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Search,
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  CreditCard,
  Smartphone,
  Banknote,
  Clock,
  Printer,
  AlertCircle,
  Scissors,
  User,
  Phone,
  Layers,
  Sparkles,
  CircleDollarSign
} from 'lucide-react';
import { createCustomer, fetchProducts, fetchBranchStock, fetchCreditCustomers, fetchCustomers, processSale } from '../services/supabase.js';
import { CUTTING_STYLES } from '../services/mockData.js';
import ReceiptModal from './ReceiptModal.jsx';
import { useToast } from './ToastProvider.jsx';
import { isValidPhoneNumber, normalizePhoneInput, PHONE_NUMBER_ERROR } from '../utils/phone.js';

let billingDraftCache = null;

async function loadBillingCustomers(branchId) {
  const [creditResult, directoryResult] = await Promise.all([
    fetchCreditCustomers({ branchId }),
    fetchCustomers({ branchId })
  ]);
  const customers = new Map();
  const phoneKey = value => String(value || '').replace(/\D/g, '');

  for (const customer of directoryResult.data || []) {
    const digits = phoneKey(customer.phone);
    const key = digits ? `phone:${digits}` : `name:${String(customer.name || '').trim().toLowerCase()}`;
    customers.set(key, {
      id: customer.id,
      customer_name: customer.name,
      customer_phone: customer.phone,
      balance_due: 0
    });
  }

  for (const customer of creditResult.data || []) {
    const digits = phoneKey(customer.customer_phone);
    const key = digits ? `phone:${digits}` : `name:${String(customer.customer_name || '').trim().toLowerCase()}`;
    const existing = customers.get(key);
    if (!existing && Number(customer.balance_due || 0) <= 0) continue;
    customers.set(key, {
      ...existing,
      ...customer,
      customer_name: existing?.customer_name || customer.customer_name,
      customer_phone: existing?.customer_phone || customer.customer_phone
    });
  }

  return [...customers.values()].sort((a, b) => a.customer_name.localeCompare(b.customer_name));
}

async function ensureBillingCustomer(name, phone, branchId) {
  const result = await fetchCustomers({ branchId });
  if (result.error) return { success: false, error: result.error };
  const phoneKey = value => String(value || '').replace(/\D/g, '');
  const normalizedPhone = phoneKey(phone);
  const exists = (result.data || []).some(customer => phoneKey(customer.phone) === normalizedPhone);
  if (exists) return { success: true };
  return createCustomer({ name, phone, branchId });
}

export function resetBillingDraftCache() {
  billingDraftCache = null;
}

function getSavedBillingDraft() {
  return billingDraftCache || {};
}

export default function Billing({ profile, activeBranch, branches, onSelectBranch }) {
  const toast = useToast();
  const [savedDraft] = useState(getSavedBillingDraft);
  const [products, setProducts] = useState([]);
  const [stockMap, setStockMap] = useState({});
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [cart, setCart] = useState(savedDraft.cart || []);
  const [gramInputs, setGramInputs] = useState({});
  const [customWeightProduct, setCustomWeightProduct] = useState(null);
  const [customWeightKg, setCustomWeightKg] = useState('');
  const customWeightInputRef = useRef(null);
  const [customerName, setCustomerName] = useState(savedDraft.customerName || '');
  const [customerPhone, setCustomerPhone] = useState(normalizePhoneInput(savedDraft.customerPhone || ''));
  const [creditCustomers, setCreditCustomers] = useState([]);
  const [showCustomerSuggestions, setShowCustomerSuggestions] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState(savedDraft.paymentMethod || 'cash');
  const [tenderedAmount, setTenderedAmount] = useState(savedDraft.tenderedAmount || '');
  const [loading, setLoading] = useState(false);
  const [lastSale, setLastSale] = useState(null);
  const [showReceipt, setShowReceipt] = useState(false);

  const categories = ['All', 'Chicken', 'Mutton', 'Fish & Seafood', 'Eggs & Marinades', 'Specialty'];

  const money = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(n || 0));

  const currentBranchId = activeBranch?.id || profile?.branch_id || (branches && branches[0]?.id);
  const currentBranch = branches?.find(b => b.id === currentBranchId) || activeBranch || branches?.[0];

  useEffect(() => {
    loadData();
  }, [currentBranchId]);

  useEffect(() => {
    let active = true;
    if (!currentBranchId) {
      setCreditCustomers([]);
      return () => { active = false; };
    }
    loadBillingCustomers(currentBranchId).then(result => {
      if (active) setCreditCustomers(result);
    });
    return () => { active = false; };
  }, [currentBranchId]);

  useEffect(() => {
    billingDraftCache = { cart, customerName, customerPhone, paymentMethod, tenderedAmount };
  }, [cart, customerName, customerPhone, paymentMethod, tenderedAmount]);

  async function loadData() {
    setLoading(true);
    const [pRes, sRes] = await Promise.all([
      fetchProducts(currentBranchId),
      currentBranchId ? fetchBranchStock(currentBranchId) : { data: {} }
    ]);
    setProducts(pRes.data || []);
    setStockMap(sRes.data || {});
    setLoading(false);
  }

  // Filtered products by category and search
  const filteredProducts = useMemo(() => {
    return products.filter(p => {
      if (!p.is_active) return false;
      const matchesCategory = selectedCategory === 'All' || p.category === selectedCategory;
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.tamil_name && p.tamil_name.toLowerCase().includes(q)) ||
        (p.sku && p.sku.toLowerCase().includes(q));
      return matchesCategory && matchesSearch;
    });
  }, [products, selectedCategory, searchQuery]);

  const matchingCreditCustomers = useMemo(() => {
    const query = customerName.trim().toLocaleLowerCase();
    if (!query || !showCustomerSuggestions) return [];
    return creditCustomers
      .filter(customer => customer.customer_name.toLocaleLowerCase().includes(query) || String(customer.customer_phone || '').includes(query))
      .slice(0, 6);
  }, [creditCustomers, customerName, showCustomerSuggestions]);

  function selectCreditCustomer(customer) {
    setCustomerName(customer.customer_name);
    setCustomerPhone(normalizePhoneInput(customer.customer_phone || ''));
    setShowCustomerSuggestions(false);
  }

  // Cart operations
  function addToCart(product, grams = 500) {
    setCart(prev => {
      const existing = prev.find(item => item.id === product.id);
      if (existing) {
        return prev.map(item =>
          item.id === product.id ? { ...item, grams: item.grams + grams } : item
        );
      }
      return [
        ...prev,
        {
          ...product,
          grams: grams,
          cuttingStyle: 'Curry Cut (Medium)'
        }
      ];
    });
  }

  function openCustomWeight(product) {
    setCustomWeightProduct(product);
    setCustomWeightKg('');
  }

  function addCustomWeight() {
    const kg = Number(customWeightKg);
    if (!Number.isFinite(kg) || kg <= 0) return;
    customWeightInputRef.current?.blur();
    addToCart(customWeightProduct, Math.round(kg * 1000));
    setCustomWeightProduct(null);
    setCustomWeightKg('');
  }

  function updateItemGrams(productId, grams) {
    const g = Math.max(1, Number(grams) || 1);
    setCart(prev =>
      prev.map(item => (item.id === productId ? { ...item, grams: g } : item))
    );
  }

  function handleGramInputChange(productId, value) {
    setGramInputs(prev => ({ ...prev, [productId]: value }));
    if (/^\d*\.?\d+$/.test(value) && Number(value) > 0) {
      updateItemGrams(productId, Math.round(Number(value) * 1000));
    }
  }

  function finishGramInput(productId) {
    setGramInputs(prev => {
      const next = { ...prev };
      delete next[productId];
      return next;
    });
  }

  function adjustGrams(productId, delta) {
    setCart(prev =>
      prev
        .map(item => {
          if (item.id === productId) {
            const next = item.grams + delta;
            return next > 0 ? { ...item, grams: next } : null;
          }
          return item;
        })
        .filter(Boolean)
    );
  }

  function updateCuttingStyle(productId, style) {
    setCart(prev =>
      prev.map(item => (item.id === productId ? { ...item, cuttingStyle: style } : item))
    );
  }

  function removeFromCart(productId) {
    setCart(prev => prev.filter(item => item.id !== productId));
  }

  function clearCart() {
    setCart([]);
    setCustomerName('');
    setCustomerPhone('');
    setTenderedAmount('');
    setPaymentMethod('cash');
  }

  // Cart totals
  const totalWeightGrams = cart.reduce((acc, item) => acc + item.grams, 0);
  const totalAmount = cart.reduce(
    (acc, item) => acc + (item.grams / 1000) * Number(item.price_per_kg),
    0
  );

  const tenderedParsed = tenderedAmount.trim() === '' ? totalAmount : Number(tenderedAmount);
  const tenderedNum = Number.isFinite(tenderedParsed) ? Math.max(0, tenderedParsed) : 0;
  const changeAmount = Math.max(0, tenderedNum - totalAmount);
  const amountReceivedAtCounter = paymentMethod === 'credit'
    ? 0
    : paymentMethod === 'cash'
      ? tenderedNum
      : totalAmount;
  const balanceDueAtCheckout = Math.max(0, totalAmount - Math.min(totalAmount, amountReceivedAtCounter));
  const isCreditBill = balanceDueAtCheckout > 0;

  function choosePaymentMethod(method) {
    setPaymentMethod(method);
    if (method === 'credit') setTenderedAmount('0');
    else if (method === 'cash') setTenderedAmount('');
  }

  // Checkout execution
  async function handleCheckout() {
    if (cart.length === 0) return;
    if (isCreditBill && !customerName.trim()) {
      toast('Enter the customer name to save this credit bill.', 'error');
      return;
    }
    if (isCreditBill && !/\d/.test(customerPhone)) {
      toast('Enter the customer phone number to save this credit bill.', 'error');
      return;
    }
    if (!isValidPhoneNumber(customerPhone, { required: isCreditBill })) {
      toast(PHONE_NUMBER_ERROR, 'error');
      return;
    }

    setLoading(true);
    try {
      const checkoutPaymentMethod = isCreditBill ? 'credit' : paymentMethod;
      const res = await processSale({
        branchId: currentBranchId,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        paymentMethod: checkoutPaymentMethod,
        tenderedAmount: amountReceivedAtCounter,
        items: cart,
        cashierName: profile?.full_name || 'Staff Cashier'
      });

      if (res.success) {
        const customerSaveResult = checkoutPaymentMethod === 'credit'
          ? await ensureBillingCustomer(customerName.trim(), customerPhone.trim(), currentBranchId)
          : { success: true };
        const saleRecord = res.sale || {
          invoice_no: res.invoiceNo,
          invoice_code: res.invoiceCode,
          branch_id: currentBranchId,
          branch_name: currentBranch?.name,
          cashier_name: profile?.full_name || 'Staff Cashier',
          customer_name: customerName,
          customer_phone: customerPhone,
          payment_method: checkoutPaymentMethod,
          subtotal: totalAmount,
          total_amount: totalAmount,
          tendered_amount: amountReceivedAtCounter,
          change_amount: paymentMethod === 'cash' && !isCreditBill ? changeAmount : 0,
          balance_due: balanceDueAtCheckout,
          created_at: new Date().toISOString(),
          items: cart.map(it => ({
            product_name: it.name,
            qty_grams: it.grams,
            price_per_kg: it.price_per_kg,
            cutting_style: it.cuttingStyle,
            line_total: (it.grams / 1000) * it.price_per_kg
          }))
        };

        setLastSale(saleRecord);
        setShowReceipt(true);
        clearCart();
        loadBillingCustomers(currentBranchId).then(setCreditCustomers);
        loadData(); // reload stock
        toast(`Bill #${res.invoiceCode || res.invoiceNo} successfully generated!`);
        if (!customerSaveResult.success) {
          toast(`The bill was saved, but the customer could not be added to the directory: ${customerSaveResult.error || 'Unknown error'}`, 'error');
        }
      } else {
        toast('Could not complete sale: ' + (res.error || 'Unknown error'), 'error');
      }
    } catch (err) {
      toast('Checkout error: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="pos-container">
      {/* Top Banner & Branch Switcher (Owner can switch branch billing) */}
      <div className="pos-sub-header">
        <div className="branch-meta">
          <span className="pos-dot"></span>
          <div>
            <strong>{currentBranch?.name || 'Branch Billing'}</strong>
            <span className="branch-code-badge">{currentBranch?.code}</span>
          </div>
        </div>

        {profile?.role === 'owner' && branches && branches.length > 1 && (
          <div className="owner-branch-switch">
            <span>Switch Counter:</span>
            <select
              value={currentBranchId}
              onChange={e => {
                const b = branches.find(x => x.id === e.target.value);
                if (b && onSelectBranch) onSelectBranch(b);
              }}
            >
              {branches.map(b => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="pos-quick-stats">
          <span>Fresh Meat POS Counter</span>
        </div>
      </div>

      {/* Main Split Layout: Left Catalogue, Right Cart Drawer */}
      <div className="pos-grid">
        {/* LEFT COLUMN: Product Catalogue & Quick Weigh */}
        <div className="pos-catalogue-pane">
          {/* Search & Category Pills */}
          <div className="catalogue-controls">
            <div className="search-bar-wrap">
              <Search size={18} className="search-icon" />
              <input
                type="text"
                placeholder="Search Chicken, Mutton, Fish, SKU, நாட்டுக்கோழி..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button className="clear-search" onClick={() => setSearchQuery('')}>×</button>
              )}
            </div>

            <div className="category-scroll-pills">
              {categories.map(cat => (
                <button
                  key={cat}
                  className={`cat-pill ${selectedCategory === cat ? 'active' : ''}`}
                  onClick={() => setSelectedCategory(cat)}
                >
                  {cat === 'All' && '🥩 All Items'}
                  {cat === 'Chicken' && '🐔 Chicken'}
                  {cat === 'Mutton' && '🐐 Mutton'}
                  {cat === 'Fish & Seafood' && '🐟 Seafood'}
                  {cat === 'Eggs & Marinades' && '🥚 Eggs & Masala'}
                  {cat === 'Specialty' && '✨ Special Cuts'}
                </button>
              ))}
            </div>
          </div>

          {/* Product Grid */}
          <div className="products-grid">
            {filteredProducts.map(p => {
              const currentStockGrams = stockMap[p.id] || 0;
              const stockKg = (currentStockGrams / 1000).toFixed(1);
              const isLowStock = currentStockGrams < 5000;

              return (
                <div key={p.id} className="pos-product-card">
                  <div className="card-top">
                    <span className="card-cat-badge">{p.category}</span>
                    <span className={`stock-badge ${isLowStock ? 'stock-low' : 'stock-ok'}`}>
                      {stockKg} kg left
                    </span>
                  </div>

                  <h3 className="product-title">{p.name}</h3>
                  {p.tamil_name && <span className="product-tamil">{p.tamil_name}</span>}

                  <div className="product-pricing">
                    <span className="rate-num">{money(p.price_per_kg)}</span>
                    <span className="rate-unit">/ {p.unit || 'kg'}</span>
                  </div>

                  {/* Meat Shop Quick Weight Add Buttons */}
                  <div className="weight-presets">
                    <button
                      className="weight-btn"
                      title="Add 250 grams"
                      onClick={() => addToCart(p, 250)}
                    >
                      +250g
                    </button>
                    <button
                      className="weight-btn"
                      title="Add 500 grams (Half KG)"
                      onClick={() => addToCart(p, 500)}
                    >
                      +500g
                    </button>
                    <button
                      className="weight-btn"
                      title="Add 1000 grams (1 KG)"
                      onClick={() => addToCart(p, 1000)}
                    >
                      +1 kg
                    </button>
                    <button
                      className="weight-btn"
                      title="Add 2000 grams (2 KG)"
                      onClick={() => addToCart(p, 2000)}
                    >
                      +2 kg
                    </button>
                    <button
                      className="weight-btn weight-custom-btn"
                      title="Add a custom quantity in kilograms"
                      aria-label={`Add custom quantity of ${p.name}`}
                      onClick={() => openCustomWeight(p)}
                    >
                      <Plus size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {filteredProducts.length === 0 && (
            <div className="empty-state">
              <p>No products found matching "{searchQuery}".</p>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Active Cart / Billing Panel */}
        <div className="pos-cart-pane">
          <div className="cart-header">
            <div className="cart-title">
              <ShoppingCart size={20} />
              <span>Current Order</span>
              <span className="cart-count-badge">{cart.length}</span>
            </div>
            {cart.length > 0 && (
              <button className="clear-cart-btn" onClick={clearCart}>
                <Trash2 size={14} /> Clear
              </button>
            )}
          </div>

          {/* Customer Info (Optional) */}
          <div className="customer-inputs-grid">
            <div className="input-group">
              <User size={14} className="input-icon" />
              <input
                type="text"
                placeholder={isCreditBill ? 'Customer Name (Required for credit)' : 'Customer Name (Optional)'}
                required={isCreditBill}
                value={customerName}
                autoComplete="off"
                role="combobox"
                aria-expanded={matchingCreditCustomers.length > 0}
                aria-controls="credit-customer-suggestions"
                onFocus={() => setShowCustomerSuggestions(true)}
                onBlur={() => setTimeout(() => setShowCustomerSuggestions(false), 120)}
                onKeyDown={event => {
                  if (event.key === 'Escape') setShowCustomerSuggestions(false);
                }}
                onChange={e => {
                  setCustomerName(e.target.value);
                  setShowCustomerSuggestions(true);
                }}
              />
              {matchingCreditCustomers.length > 0 && (
                <div className="credit-customer-suggestions" id="credit-customer-suggestions" role="listbox">
                  {matchingCreditCustomers.map(customer => (
                    <button
                      type="button"
                      className="credit-customer-suggestion"
                      key={customer.id}
                      role="option"
                      aria-selected="false"
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => selectCreditCustomer(customer)}
                    >
                      <span>
                        <strong>{customer.customer_name}</strong>
                        {customer.customer_phone && <small>{customer.customer_phone}</small>}
                      </span>
                      <span className="credit-customer-suggestion-due">Due {money(customer.balance_due)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="input-group">
              <Phone size={14} className="input-icon" />
              <input
                type="tel"
                inputMode="numeric"
                pattern="[0-9]{10}"
                maxLength={10}
                placeholder={isCreditBill ? 'Phone (Required for credit)' : 'Phone (Optional)'}
                required={isCreditBill}
                value={customerPhone}
                onChange={e => setCustomerPhone(normalizePhoneInput(e.target.value))}
              />
            </div>
          </div>

          {/* Cart Items List */}
          <div className="cart-items-scroll">
            {cart.length === 0 ? (
              <div className="cart-empty-state">
                <ShoppingCart size={40} className="empty-cart-icon" />
                <p>Counter Cart is Empty</p>
                <small>Click a weight button on the left to add.</small>
              </div>
            ) : (
              cart.map(item => {
                const lineTotal = (item.grams / 1000) * item.price_per_kg;

                return (
                  <div key={item.id} className="cart-item-card">
                    <div className="item-row-top">
                      <div>
                        <strong className="item-name">{item.name}</strong>
                        <span className="item-unit-rate">₹{item.price_per_kg}/kg</span>
                      </div>
                      <div className="item-total-col">
                        <strong>{money(lineTotal)}</strong>
                        <button
                          className="item-delete-btn"
                          onClick={() => removeFromCart(item.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Weight Controls & Cutting Style */}
                    <div className="item-row-bottom">
                      <div className="weight-adjust-group">
                        <button
                          className="step-btn"
                          onClick={() => adjustGrams(item.id, -250)}
                          title="Minus 250g"
                        >
                          <Minus size={12} />
                        </button>
                        <div className="gram-input-wrap">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={gramInputs[item.id] ?? (item.grams / 1000).toFixed(3).replace(/\.?0+$/, '')}
                            onFocus={e => {
                              setGramInputs(prev => ({ ...prev, [item.id]: (item.grams / 1000).toFixed(3).replace(/\.?0+$/, '') }));
                              e.currentTarget.select();
                            }}
                            onChange={e => handleGramInputChange(item.id, e.target.value)}
                            onBlur={() => finishGramInput(item.id)}
                          />
                          <span className="g-unit">kg</span>
                        </div>
                        <button
                          className="step-btn"
                          onClick={() => adjustGrams(item.id, 250)}
                          title="Plus 250g"
                        >
                          <Plus size={12} />
                        </button>
                      </div>

                      {/* Meat Cutting Style Dropdown */}
                      <div className="cut-style-wrap">
                        <Scissors size={12} className="cut-icon" />
                        <select
                          value={item.cuttingStyle}
                          onChange={e => updateCuttingStyle(item.id, e.target.value)}
                        >
                          {CUTTING_STYLES.map(style => (
                            <option key={style} value={style}>
                              {style}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Cart Summary & Payment */}
          {cart.length > 0 && (
            <div className="cart-checkout-footer">
              {/* Payment Method Selector */}
              <div className="payment-method-selector">
                <span className="pay-label">Payment Mode:</span>
                <div className="payment-buttons">
                  <button
                    className={`pay-btn ${paymentMethod === 'cash' ? 'active' : ''}`}
                    onClick={() => choosePaymentMethod('cash')}
                  >
                    <Banknote size={16} /> Cash
                  </button>
                  <button
                    className={`pay-btn ${paymentMethod === 'upi' ? 'active' : ''}`}
                    onClick={() => choosePaymentMethod('upi')}
                  >
                    <Smartphone size={16} /> UPI / QR
                  </button>
                  <button
                    className={`pay-btn ${paymentMethod === 'card' ? 'active' : ''}`}
                    onClick={() => choosePaymentMethod('card')}
                  >
                    <CreditCard size={16} /> Card
                  </button>
                  <button
                    className={`pay-btn ${paymentMethod === 'credit' ? 'active' : ''}`}
                    onClick={() => choosePaymentMethod('credit')}
                  >
                    <CircleDollarSign size={16} /> Credit
                  </button>
                </div>
              </div>

              {/* Cash Tendered & Change Helper */}
              {paymentMethod === 'cash' && (
                <div className="cash-tender-box">
                  <div className="tender-row">
                    <span>Cash Received:</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder={totalAmount.toFixed(0)}
                      value={tenderedAmount}
                      onFocus={e => e.currentTarget.select()}
                      onChange={e => setTenderedAmount(e.target.value)}
                    />
                  </div>
                  <div className="quick-cash-notes">
                    {[100, 200, 500, 1000, 2000].map(val => (
                      <button
                        key={val}
                        className="note-btn"
                        onClick={() => setTenderedAmount(String(val))}
                      >
                        ₹{val}
                      </button>
                    ))}
                    <button
                      className="note-btn exact-btn"
                      onClick={() => setTenderedAmount(String(Math.round(totalAmount)))}
                    >
                      Exact
                    </button>
                  </div>
                  {tenderedNum > totalAmount && (
                    <div className="change-return-row">
                      <span>Change to Return:</span>
                      <strong className="change-amount">{money(changeAmount)}</strong>
                    </div>
                  )}
                  {tenderedNum < totalAmount && (
                    <div className="credit-balance-preview">
                      Balance due: <strong>{money(totalAmount - tenderedNum)}</strong>
                    </div>
                  )}
                </div>
              )}

              {paymentMethod === 'credit' && (
                <div className="credit-balance-preview">
                  <CircleDollarSign size={16} /> Full amount due: <strong>{money(totalAmount)}</strong>
                </div>
              )}

              {/* UPI QR Assistant */}
              {paymentMethod === 'upi' && (
                <div className="upi-qr-helper">
                  <div className="upi-badge">
                    <Smartphone size={16} /> Instant UPI Payment: {money(totalAmount)}
                  </div>
                  <small>Ask customer to scan shop GPay / PhonePe QR code</small>
                </div>
              )}

              {/* Grand Total Row */}
              <div className="bill-summary-card">
                <div className="summary-line">
                  <span>Total Weight:</span>
                  <span>{(totalWeightGrams / 1000).toFixed(2)} kg</span>
                </div>
                <div className="summary-line grand-total-line">
                  <span>Grand Total:</span>
                  <span className="grand-amount">{money(totalAmount)}</span>
                </div>
              </div>

              {/* Big Checkout Action */}
              <button
                className="checkout-action-btn"
                onClick={handleCheckout}
                disabled={loading || cart.length === 0}
              >
                <Printer size={20} />
                <span>
                  {loading
                    ? 'Processing Sale...'
                    : `Complete & Print Bill (${money(totalAmount)})`}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Printable Receipt Modal */}
      <ReceiptModal
        isOpen={showReceipt}
        onClose={() => setShowReceipt(false)}
        sale={lastSale}
        branch={currentBranch}
      />
      {customWeightProduct && (
        <div className="custom-weight-overlay" onMouseDown={e => {
          if (e.target === e.currentTarget) setCustomWeightProduct(null);
        }}>
          <form className="custom-weight-dialog" onSubmit={e => {
            e.preventDefault();
            addCustomWeight();
          }}>
            <h2>Add quantity</h2>
            <p>{customWeightProduct.name}</p>
            <label htmlFor="custom-weight-kg">Quantity (kg)</label>
            <input
              ref={customWeightInputRef}
              id="custom-weight-kg"
              type="number"
              min="0.001"
              step="0.001"
              inputMode="decimal"
              autoFocus
              required
              value={customWeightKg}
              onChange={e => setCustomWeightKg(e.target.value)}
              placeholder="e.g. 1.25"
            />
            <div className="custom-weight-actions">
              <button type="button" onClick={() => setCustomWeightProduct(null)}>Cancel</button>
              <button type="submit" disabled={!Number.isFinite(Number(customWeightKg)) || Number(customWeightKg) <= 0}>Add</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
