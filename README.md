# 🥩 MAGIC MEAT CLOUD - Complete Multi-Branch Butchery POS & Cloud Management

A high-performance, production-ready Cloud Retail POS, Live Inventory, and Branch Management software specifically designed for butcher shops, fresh meat outlets, and multi-branch meat retail chains.

---

## 🌟 Key Features

### 1. High-Speed Counter Billing (POS)
- **Specialized Meat Cuts & Customization:** Medium Curry Cut, Large Biryani Cut, Boneless / Fillet, Minced / Keema, Soup Bones, Skinless, etc.
- **Quick Weight Presets:** One-click weighments for `+250g`, `+500g (Half KG)`, `+1.0 kg`, `+2.0 kg`, or custom gram inputs.
- **Dynamic Real-Time Pricing:** Calculates exact line totals based on live weight: `(Weight in grams / 1000) * Price per KG`.
- **Flexible Payment Modes:**
  - 💵 **Cash** (with cash tendered inputs and instant change calculation)
  - 📱 **UPI / QR Code** (PhonePe, Google Pay, Paytm)
  - 💳 **Card** (Debit / Credit)
- **80mm & 58mm Thermal Receipt Printing:**
  - Standard thermal receipt format with store header, FSSAI / GST format, invoice code, cashier info, customer details, line items with cuts, item totals, and barcode.
  - Dedicated `@media print` CSS for silent, crisp receipt printing on receipt printers.

### 2. Live Multi-Branch Cloud Inventory
- **Real-Time Cold-Storage Stock:** Live gram and kilogram tracking for each individual branch outlet.
- **Automatic Stock Deduction:** Atomic checkout automatically decrements inventory and logs movement audits in Supabase.
- **Inward Stock (+KG):** One-click farm / vendor receipt entry to refill cold-storage inventory.
- **Low Stock Alerts:** Automatic badge indicator when cold-storage stock falls below 5 kg.

### 3. Executive Owner Dashboard
- **Live Sales Analytics:** Today, Yesterday, Last 7 Days, This Month, and All Time overview.
- **Key Metrics:** Total Revenue, Bill Count, Total KG of Meat Sold, and Active Stores.
- **Branch Performance:** Revenue share percentage, bills per outlet, and branch comparison progress bars.
- **Daily Cash Drawer Closing:** Instant physical cash tally for end-of-day register balancing.
- **Searchable Sales Ledger:** Filter past bills, inspect itemized meat cuts, and reprint historical invoices.
- **CSV Export:** Download full transaction reports for accounting and audit.

### 4. Catalogue & Daily Market Rates
- **Daily Rate Adjustments:** Market prices for broiler chicken and goat mutton change frequently; owners can update the price per KG directly inline in seconds.
- **Product Management:** Add new meat cuts with English and Tamil names, SKU codes, and categories.

### 5. Multi-Branch Outlet Management
- Manage the Chennai, Trichy, and Tirunelveli retail branches.
- Add new branch outlets with store codes, addresses, and contact numbers.

### 6. Membership Plan Management
- Owner-only management of membership plans, pricing, status, product quantities, and branch availability.
- Branch users see plans assigned to their own branch, can view plan details, enroll customers with contact/address details, and manage their branch's membership list.
- Memberships complete after 3 deliveries or when the selected plan's duration expires, whichever comes first. Cancellation issues no refund.

---

## ⚡ Supabase Cloud Setup (1-Click)

The application is fully wired to Supabase:
- **Project URL:** `https://fxtmyfhmqwyvzsgzatjq.supabase.co`
- **Configuration:** Already configured in `.env`.

### To activate the live database schema:
1. Open the Supabase SQL Editor:
   👉 [https://supabase.com/dashboard/project/fxtmyfhmqwyvzsgzatjq/sql/new](https://supabase.com/dashboard/project/fxtmyfhmqwyvzsgzatjq/sql/new)
2. For a new database, run `supabase/schema.sql`. If the database is already in use, run `supabase/branch_access.sql` instead; it applies the access rules without resetting inventory.
3. Run `supabase/branch_product_prices.sql` after the main schema or branch access migration to create branch-specific prices and update checkout pricing.
4. Run `supabase/admin_login_email.sql` to let the login and password reset screens load the active Admin email from Supabase Auth.
5. Run `supabase/credit_management.sql` to create credit collection history and the secure payment-recording RPC.
6. Run `supabase/membership_plans.sql` after the main schema to create membership plans and customer/delivery tables, seed the five initial plans without duplicates, and install their RLS policies and RPCs.
7. Paste each required SQL file and click **RUN**. The app's **Supabase SQL Setup** button can copy the membership migration.

### Assign owner and branch staff

Create each user's account with Supabase Auth first. Then run SQL like the following in the SQL Editor, replacing the email addresses with the real accounts. Give the owner the `owner` role; assign each staff account its branch code (`BR001` for Chennai, `BR002` for Trichy). Staff can only read and bill for their assigned branch; only the owner can view all branches and manage products.

Products added by the owner are assigned to the branch selected in the catalogue page. Branch staff see shared seeded products plus products assigned to their own branch. Sales history is also branch-scoped; staff can open **Branch Sales History** to view and reprint only their branch's receipts.

```sql
-- Assign the owner account
insert into public.profiles (id, full_name, role, branch_id)
select id, coalesce(raw_user_meta_data->>'full_name', split_part(email, '@', 1)), 'owner', null
from auth.users
where email = 'owner@example.com'
on conflict (id) do update
set role = excluded.role, branch_id = null, is_active = true;

-- Assign a cashier to Chennai (use BR002 for Trichy)
insert into public.profiles (id, full_name, role, branch_id)
select u.id, coalesce(u.raw_user_meta_data->>'full_name', split_part(u.email, '@', 1)), 'cashier', b.id
from auth.users u
join public.branches b on b.code = 'BR001'
where u.email = 'tnagar@example.com'
on conflict (id) do update
set role = excluded.role, branch_id = excluded.branch_id, is_active = true;
```

### Password-only branch login and owner dashboard

The login screen asks the user to select Admin, Chennai, Trichy, or Tirunelveli and enter only that account's password. The actual passwords are stored and verified by Supabase Auth, not embedded in the React application. In Supabase Authentication, create these **confirmed** users and set the passwords provided by the owner:

| Login choice | Supabase Auth email | Access |
|---|---|---|
| Admin | `deltasklab@gmail.com` | All three branches and sales dashboard |
| Branch 1 · Chennai | `magicmeat.branchone@example.com` | Chennai only |
| Branch 2 · Trichy | `magicmeat.branchtwo@example.com` | Trichy only |
| Branch 3 · Tirunelveli | `magicmeat.branchthree@example.com` | Tirunelveli only |

After creating the users, run `supabase/login_accounts.sql` once in the SQL Editor to assign their roles and branches. Run `supabase/rename_branches.sql` once to rename existing branches to Chennai, Trichy, and Tirunelveli without deleting sales or stock. The Admin Dashboard shows sales across all branches; each branch login has only that branch's billing and sales history.

Do not use the former demo login buttons for real accounts. Real access requires the Supabase Auth users, profiles, and branch-access SQL migration above.

### Admin password reset

Only the Admin login shows **Forgot password?**, which opens a separate `/forgot-password` page. It accepts `deltasklab@gmail.com` and asks Supabase Auth to send a reset link to that address. Update the existing Admin user's email to `deltasklab@gmail.com` under Supabase Authentication > Users (keep the same user so its owner profile remains linked), and add the app's `/reset-password` URL to Supabase Authentication's allowed redirect URLs. Supabase's default mail service may only deliver to organization team addresses; if it blocks this test address, configure custom SMTP under Supabase Authentication > SMTP Settings. Gmail SMTP uses `smtp.gmail.com`, port `465` or `587`, the Gmail address as username, and a Google App Password as the password.

---

## 🚀 Running Locally

```bash
# 1. Install dependencies (if not already done)
npm install

# 2. Start local development server
npm run dev

# 3. Production build
npm run build
```

Open your browser at `http://localhost:5173`.

---

## 👥 Instant Test Accounts

On the login page, you can either sign in with your Supabase credentials or use the **1-Click Instant Test Buttons**:
- 👑 **Owner Admin (Ashif):** Full control over all branches, daily prices, stock inwards, and executive sales reports.
- 💼 **Chennai Cashier Counter:** Fast billing counter for Branch 1.
- 💼 **Trichy Cashier Counter:** Fast billing counter for Branch 2.
#   m a g i c m e a t  
 #   m a g i c m e a t  
 #   m a g i c m e a t  
 
